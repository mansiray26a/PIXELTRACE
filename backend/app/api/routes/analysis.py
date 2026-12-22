from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.core.security import Actor, require_admin
from app.forensic.clustering import cluster_pairwise_matches
from app.forensic.perceptual_engine import generate_phash
from app.models.models import (
    AnalysisEvidenceHistory,
    AnalysisHistoryRecord,
    AnalysisPairHistory,
    AnalysisSession,
    AuditLog,
    EvidenceFile,
    SimilarityResult,
)
from app.services.comparison import compare_evidence_pairs
from app.services.evidence_lifecycle import synchronize_evidence_storage
from app.schemas.schemas import AnalysisRequest
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/analysis", tags=["Analysis"])


class DeleteSelectedAnalysesRequest(BaseModel):
    analysis_ids: list[int] = Field(min_length=1)


def _delete_analysis_sessions(
    db: Session,
    analysis_ids: list[int],
    action: str,
    actor: Actor,
) -> dict:
    ids = sorted(set(analysis_ids))
    sessions = db.query(AnalysisSession).filter(AnalysisSession.id.in_(ids)).all()
    if len(sessions) != len(ids):
        raise HTTPException(404, "One or more analysis sessions were not found")
    if any(session.status == "running" for session in sessions):
        raise HTTPException(409, "A running analysis session cannot be deleted")

    deleted_results = (
        db.query(SimilarityResult)
        .filter(SimilarityResult.analysis_id.in_(ids))
        .count()
    )
    db.query(SimilarityResult).filter(
        SimilarityResult.analysis_id.in_(ids)
    ).delete(synchronize_session=False)
    db.query(AnalysisSession).filter(
        AnalysisSession.id.in_(ids)
    ).delete(synchronize_session=False)
    db.add(AuditLog(
        action=action,
        details=(
            f"Deleted analysis sessions {ids} and {deleted_results} result(s); "
            "original evidence, SHA-256 records, and existing audit logs were retained; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {
        "deleted_sessions": len(ids),
        "deleted_results": deleted_results,
        "evidence_files_deleted": 0,
    }


@router.get("")
def list_analysis_sessions(db: Session = Depends(get_db)):
    sessions = (
        db.query(AnalysisSession)
        .order_by(AnalysisSession.created_at.desc(), AnalysisSession.id.desc())
        .all()
    )
    averages = dict(
        db.query(
            SimilarityResult.analysis_id,
            func.avg(SimilarityResult.similarity_percent),
        )
        .group_by(SimilarityResult.analysis_id)
        .all()
    )
    return [
        {
            "id": session.id,
            "status": session.status,
            "total_images": session.total_images,
            "exact_duplicate_count": session.exact_duplicate_count,
            "near_duplicate_count": session.near_duplicate_count,
            "average_similarity_percent": (
                round(float(averages[session.id]), 2)
                if averages.get(session.id) is not None
                else None
            ),
            "created_at": as_utc(session.created_at),
            "completed_at": as_utc(session.completed_at),
        }
        for session in sessions
    ]


@router.post("/run")
def run_analysis(payload: AnalysisRequest, db: Session = Depends(get_db)):
    if payload.hash_size < 2 or payload.hash_size > 32:
        raise HTTPException(400, "hash_size must be between 2 and 32")
    if payload.near_duplicate_threshold < 0:
        raise HTTPException(400, "near_duplicate_threshold cannot be negative")
    if payload.near_duplicate_threshold > payload.hash_size * payload.hash_size:
        raise HTTPException(400, "near_duplicate_threshold cannot exceed the pHash bit length")

    synchronize_evidence_storage(db)
    evidence_query = db.query(EvidenceFile)
    if payload.evidence_ids is not None:
        selected_ids = set(payload.evidence_ids)
        if len(selected_ids) != len(payload.evidence_ids):
            raise HTTPException(400, "evidence_ids cannot contain duplicates")
        selected_evidence = evidence_query.filter(
            EvidenceFile.id.in_(selected_ids)
        ).order_by(EvidenceFile.id).all()
        if len(selected_evidence) != len(selected_ids):
            raise HTTPException(404, "One or more selected evidence files were not found")
        if any(item.storage_status != "active" for item in selected_evidence):
            raise HTTPException(409, "Selected evidence includes an unavailable payload")
        evidence = selected_evidence
    else:
        evidence = (
            evidence_query
            .filter(EvidenceFile.storage_status == "active")
            .order_by(EvidenceFile.id)
            .all()
        )

    phashes = {}
    try:
        for item in evidence:
            phashes[item.id] = generate_phash(item.stored_path, payload.hash_size)
    except (OSError, ValueError) as exc:
        raise HTTPException(500, "Could not read stored evidence during analysis") from exc

    session = AnalysisSession(
        status="running",
        hash_size=payload.hash_size,
        near_duplicate_threshold=payload.near_duplicate_threshold,
        algorithm=f"SHA-256 + pHash ({payload.hash_size}x{payload.hash_size})",
        total_images=len(evidence),
    )
    db.add(session)
    db.flush()

    comparisons = compare_evidence_pairs(
        evidence, phashes, payload.hash_size, payload.near_duplicate_threshold,
    )
    results = []
    for comparison in comparisons:
        if comparison.classification == "no_match":
            continue
        result = SimilarityResult(
            analysis_id=session.id,
            evidence_a_id=comparison.evidence_a_id,
            evidence_b_id=comparison.evidence_b_id,
            classification=comparison.classification,
            hamming_distance=comparison.hamming_distance,
            similarity_percent=comparison.similarity_percent,
        )
        db.add(result)
        results.append(result)

    exact_count = sum(1 for item in results if item.classification == "exact_duplicate")
    near_count = sum(1 for item in results if item.classification == "potential_near_duplicate")
    session.status = "completed"
    session.exact_duplicate_count = exact_count
    session.near_duplicate_count = near_count
    session.completed_at = datetime.now(timezone.utc)
    db.add(AuditLog(
        action="analysis_completed",
        details=f"Analysis {session.id}: {exact_count} exact pairs, {near_count} potential near-duplicate pairs",
    ))
    db.add(AnalysisHistoryRecord(
        analysis_id=session.id,
        total_images=len(evidence),
        evidence_set_complete=True,
        completed_at=session.completed_at,
    ))
    db.flush()
    db.add_all(
        AnalysisEvidenceHistory(analysis_id=session.id, evidence_id=item.id)
        for item in evidence
    )
    db.add_all(
        AnalysisPairHistory(
            analysis_id=session.id,
            evidence_a_id=min(item.evidence_a_id, item.evidence_b_id),
            evidence_b_id=max(item.evidence_a_id, item.evidence_b_id),
            classification=item.classification,
        )
        for item in results
    )
    db.commit()
    db.refresh(session)
    return get_analysis(session.id, db)


@router.delete("/selected")
def delete_selected_analysis_sessions(
    payload: DeleteSelectedAnalysesRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    return _delete_analysis_sessions(
        db, payload.analysis_ids, "analysis_sessions_deleted", actor
    )


@router.delete("/previous")
def delete_previous_analysis_sessions(
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    latest = (
        db.query(AnalysisSession)
        .order_by(AnalysisSession.created_at.desc(), AnalysisSession.id.desc())
        .first()
    )
    previous = db.query(AnalysisSession.id)
    if latest:
        previous = previous.filter(AnalysisSession.id != latest.id)
    return _delete_analysis_sessions(
        db,
        [session_id for (session_id,) in previous.all()],
        "previous_analysis_sessions_cleared",
        actor,
    )


@router.delete("")
def delete_all_analysis_sessions(
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    ids = [session_id for (session_id,) in db.query(AnalysisSession.id).all()]
    return _delete_analysis_sessions(db, ids, "all_analysis_sessions_cleared", actor)


@router.delete("/{analysis_id}")
def delete_analysis_session(
    analysis_id: int,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    return _delete_analysis_sessions(
        db, [analysis_id], "analysis_session_deleted", actor
    )


@router.get("/{analysis_id}")
def get_analysis(analysis_id: int, db: Session = Depends(get_db)):
    session = db.get(AnalysisSession, analysis_id)
    if not session:
        raise HTTPException(404, "Analysis session not found")
    rows = db.query(SimilarityResult).filter(SimilarityResult.analysis_id == analysis_id).all()
    clusters = cluster_pairwise_matches(
        (item[0] for item in db.query(EvidenceFile.id).all()),
        ((row.evidence_a_id, row.evidence_b_id) for row in rows),
    )
    return {
        "id": session.id,
        "status": session.status,
        "total_images": session.total_images,
        "hash_size": session.hash_size,
        "near_duplicate_threshold": session.near_duplicate_threshold,
        "algorithm": session.algorithm,
        "exact_duplicate_count": session.exact_duplicate_count,
        "near_duplicate_count": session.near_duplicate_count,
        "created_at": as_utc(session.created_at),
        "completed_at": as_utc(session.completed_at),
        "clusters": clusters,
        "results": [
            {
                "id": row.id,
                "evidence_a_id": row.evidence_a_id,
                "evidence_b_id": row.evidence_b_id,
                "classification": row.classification,
                "hamming_distance": row.hamming_distance,
                "similarity_percent": row.similarity_percent,
            } for row in rows
        ],
    }
