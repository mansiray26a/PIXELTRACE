from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.core.security import Actor, require_admin
from app.models.models import AnalysisSession, AuditLog, EvidenceFile, HistoryEntry, SimilarityResult
from app.services.evidence_lifecycle import synchronize_evidence_storage
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/history", tags=["History"])


class DeleteSelectedRequest(BaseModel):
    entry_ids: list[int] = Field(min_length=1, max_length=500)
    confirm_deletion: bool = False


class ClearHistoryRequest(BaseModel):
    confirm_deletion: bool = False
    search: str = Field(default="", max_length=255)


class DeleteOneHistoryRequest(BaseModel):
    confirm_deletion: bool = False


def _entry_history(entry: HistoryEntry, db: Session) -> dict:
    evidence = entry.evidence
    analyses = (
        db.query(AnalysisSession)
        .filter(AnalysisSession.created_at >= entry.created_at)
        .order_by(AnalysisSession.created_at.desc())
        .all()
    )
    analysis_history = []
    for analysis in analyses:
        comparisons = (
            db.query(SimilarityResult)
            .filter(
                SimilarityResult.analysis_id == analysis.id,
                or_(
                    SimilarityResult.evidence_a_id == evidence.id,
                    SimilarityResult.evidence_b_id == evidence.id,
                ),
            )
            .order_by(SimilarityResult.id)
            .all()
        )
        matches = []
        for comparison in comparisons:
            peer_id = (
                comparison.evidence_b_id
                if comparison.evidence_a_id == evidence.id
                else comparison.evidence_a_id
            )
            peer = db.get(EvidenceFile, peer_id)
            if not peer:
                raise HTTPException(500, "A referenced comparison evidence record is missing")
            matches.append({
                "evidence_id": peer.id,
                "filename": peer.original_name,
                "classification": comparison.classification,
                "hamming_distance": comparison.hamming_distance,
                "similarity_percent": comparison.similarity_percent,
            })
        analysis_history.append({
            "analysis_id": analysis.id,
            "status": analysis.status,
            "created_at": as_utc(analysis.created_at),
            "completed_at": as_utc(analysis.completed_at),
            "matches": matches,
        })

    return {
        "entry_id": entry.id,
        "evidence_id": evidence.id,
        "filename": evidence.original_name,
        "uploaded_at": as_utc(entry.created_at),
        "sha256": evidence.sha256,
        "sha256_status": "recorded" if evidence.sha256 else "missing",
        "analysis_status": analysis_history[0]["status"] if analysis_history else "not_analyzed",
        "analysis_history": analysis_history,
        "similarity_results": analysis_history[0]["matches"] if analysis_history else [],
    }


@router.get("")
def list_history(
    search: str = Query(default="", max_length=255),
    db: Session = Depends(get_db),
):
    synchronize_evidence_storage(db)
    all_total = (
        db.query(HistoryEntry)
        .join(EvidenceFile, EvidenceFile.id == HistoryEntry.evidence_id)
        .filter(
            HistoryEntry.deleted_at.is_(None),
            EvidenceFile.storage_status == "active",
        )
        .count()
    )
    query = (
        db.query(HistoryEntry)
        .join(EvidenceFile, EvidenceFile.id == HistoryEntry.evidence_id)
        .filter(
            HistoryEntry.deleted_at.is_(None),
            EvidenceFile.storage_status == "active",
        )
        .order_by(HistoryEntry.created_at.desc(), HistoryEntry.id.desc())
    )
    search = search.strip()
    if search:
        query = query.filter(EvidenceFile.original_name.ilike(f"%{search}%"))
    entries = query.all()
    return {
        "total": len(entries),
        "all_total": all_total,
        "items": [_entry_history(entry, db) for entry in entries],
    }


@router.delete("/selected")
def delete_selected_history(
    payload: DeleteSelectedRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit history-removal confirmation is required")
    synchronize_evidence_storage(db)
    entry_ids = set(payload.entry_ids)
    entries = (
        db.query(HistoryEntry)
        .join(EvidenceFile, EvidenceFile.id == HistoryEntry.evidence_id)
        .filter(HistoryEntry.id.in_(entry_ids), HistoryEntry.deleted_at.is_(None))
        .filter(EvidenceFile.storage_status == "active")
        .all()
    )
    if len(entries) != len(entry_ids):
        raise HTTPException(404, "One or more selected history records were not found")

    deleted_at = datetime.now(timezone.utc)
    for entry in entries:
        entry.deleted_at = deleted_at
    db.add(AuditLog(
        action="history_entries_deleted",
        details=(
            f"Deleted history entries {sorted(entry_ids)}; original evidence files were retained; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {"deleted": len(entries), "evidence_files_deleted": 0}


@router.delete("")
def clear_history(
    payload: ClearHistoryRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit history-removal confirmation is required")
    synchronize_evidence_storage(db)
    query = (
        db.query(HistoryEntry)
        .join(EvidenceFile, EvidenceFile.id == HistoryEntry.evidence_id)
        .filter(
            HistoryEntry.deleted_at.is_(None),
            EvidenceFile.storage_status == "active",
        )
    )
    normalized_search = payload.search.strip()
    if normalized_search:
        query = query.filter(EvidenceFile.original_name.ilike(f"%{normalized_search}%"))
    entries = query.all()
    deleted_at = datetime.now(timezone.utc)
    for entry in entries:
        entry.deleted_at = deleted_at
    scope = f" matching {normalized_search!r}" if normalized_search else ""
    db.add(AuditLog(
        action="history_filtered_cleared" if normalized_search else "history_cleared",
        details=(
            f"Cleared {len(entries)} history entries{scope}; "
            "original evidence files were retained; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {"deleted": len(entries), "evidence_files_deleted": 0}


@router.delete("/{entry_id}")
def delete_single_history_entry(
    entry_id: int,
    payload: DeleteOneHistoryRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit history-removal confirmation is required")
    synchronize_evidence_storage(db)
    entry = (
        db.query(HistoryEntry)
        .join(EvidenceFile, EvidenceFile.id == HistoryEntry.evidence_id)
        .filter(HistoryEntry.id == entry_id, HistoryEntry.deleted_at.is_(None))
        .filter(EvidenceFile.storage_status == "active")
        .first()
    )
    if entry is None:
        raise HTTPException(404, "History record was not found")

    entry.deleted_at = datetime.now(timezone.utc)
    db.add(AuditLog(
        action="history_entry_deleted",
        details=(
            f"Deleted history entry {entry_id}; original evidence files were retained; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {"deleted": 1, "evidence_files_deleted": 0}
