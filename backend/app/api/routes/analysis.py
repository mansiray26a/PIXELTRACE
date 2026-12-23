from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.database.db import get_db
from app.core.security import Actor, require_admin, require_authenticated
from app.forensic.clustering import cluster_pairwise_matches
from app.forensic.perceptual_engine import generate_phash
from app.forensic.sha256_engine import calculate_sha256
from app.models.models import (
    AnalysisEvidenceHistory,
    AnalysisHistoryRecord,
    AnalysisPairHistory,
    AnalysisSession,
    AuditLog,
    EvidenceFile,
    GeneratedReport,
    ImageHashRecord,
    SimilarityResult,
)
from app.services.comparison import compare_evidence_pairs
from app.services.evidence_lifecycle import synchronize_evidence_storage
from app.schemas.schemas import AnalysisRequest
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/analysis", tags=["Analysis"])
IMAGE_FORMATS = {"JPEG", "PNG", "WEBP", "BMP", "TIFF"}


class DeleteSelectedAnalysesRequest(BaseModel):
    analysis_ids: list[int] = Field(min_length=1)
    confirm_deletion: bool = False


class ConfirmAnalysisDeletionRequest(BaseModel):
    confirm_deletion: bool = False


class DeleteSelectedSimilarityResultsRequest(BaseModel):
    result_ids: list[int] = Field(min_length=1, max_length=500)
    confirm_deletion: bool = False


class DeleteSimilarityResultsRequest(BaseModel):
    classification: Literal["exact_duplicate", "potential_near_duplicate"] | None = None
    confirm_deletion: bool = False


class DeleteSingleSimilarityResultRequest(BaseModel):
    confirm_deletion: bool = False


class DeleteClustersRequest(BaseModel):
    clusters: list[list[int]] = Field(min_length=1, max_length=200)
    confirm_deletion: bool = False


class BulkReviewResultsRequest(BaseModel):
    result_ids: list[int] = Field(min_length=1, max_length=500)
    decision: Literal["confirmed_duplicate", "not_duplicate"]
    notes: str = Field(min_length=5, max_length=4000)

    @field_validator("notes")
    @classmethod
    def bulk_notes_must_contain_text(cls, value: str) -> str:
        normalized = value.strip()
        if len(normalized) < 5:
            raise ValueError("Review notes must contain at least five non-whitespace characters")
        return normalized


class ReviewResultRequest(BaseModel):
    decision: Literal["confirmed_duplicate", "not_duplicate"]
    notes: str = Field(min_length=5, max_length=4000)

    @field_validator("notes")
    @classmethod
    def notes_must_contain_text(cls, value: str) -> str:
        normalized = value.strip()
        if len(normalized) < 5:
            raise ValueError("Review notes must contain at least five non-whitespace characters")
        return normalized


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
    db.query(GeneratedReport).filter(
        GeneratedReport.analysis_id.in_(ids)
    ).update({GeneratedReport.analysis_id: None}, synchronize_session=False)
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


def _delete_similarity_results(
    db: Session,
    analysis_id: int,
    actor: Actor,
    result_ids: list[int] | None = None,
    classification: str | None = None,
) -> dict:
    session = db.get(AnalysisSession, analysis_id)
    if session is None:
        raise HTTPException(404, "Analysis session not found")
    if session.status == "running":
        raise HTTPException(409, "Results from a running analysis cannot be deleted")

    query = db.query(SimilarityResult).filter(SimilarityResult.analysis_id == analysis_id)
    if result_ids is not None:
        unique_ids = set(result_ids)
        if len(unique_ids) != len(result_ids):
            raise HTTPException(400, "result_ids cannot contain duplicates")
        query = query.filter(SimilarityResult.id.in_(unique_ids))
    if classification:
        query = query.filter(SimilarityResult.classification == classification)

    results = query.all()
    if result_ids is not None and len(results) != len(result_ids):
        raise HTTPException(404, "One or more selected analysis results were not found")
    if not results:
        return {
            "deleted_results": 0,
            "exact_duplicate_count": session.exact_duplicate_count,
            "near_duplicate_count": session.near_duplicate_count,
            "evidence_files_deleted": 0,
            "historical_pair_records_preserved": True,
        }

    deleted_ids = [result.id for result in results]
    for result in results:
        db.delete(result)
    db.flush()
    session.exact_duplicate_count = (
        db.query(func.count(SimilarityResult.id))
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.classification == "exact_duplicate",
        )
        .scalar()
        or 0
    )
    session.near_duplicate_count = (
        db.query(func.count(SimilarityResult.id))
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.classification == "potential_near_duplicate",
        )
        .scalar()
        or 0
    )
    scope = f"classification={classification}" if classification else "all classifications"
    db.add(AuditLog(
        action="analysis_results_deleted",
        details=(
            f"Deleted analysis results {deleted_ids} from analysis {analysis_id} ({scope}); "
            "original evidence and retained lifetime pair history were preserved; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {
        "deleted_results": len(results),
        "exact_duplicate_count": session.exact_duplicate_count,
        "near_duplicate_count": session.near_duplicate_count,
        "evidence_files_deleted": 0,
        "historical_pair_records_preserved": True,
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
            "total_evidence_files": session.total_images,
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
    evidence_query = db.query(EvidenceFile).options(selectinload(EvidenceFile.hash_record))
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

    integrity_failures = []
    for item in evidence:
        path = Path(item.stored_path)
        try:
            resolved_path = path.resolve()
            resolved_path.relative_to(settings.upload_path.resolve())
            actual_hash = calculate_sha256(resolved_path)
        except (OSError, RuntimeError, ValueError):
            actual_hash = None
        if actual_hash != item.sha256:
            item.storage_status = "inconsistent"
            db.add(AuditLog(
                action="evidence_storage_hash_mismatch",
                details=(
                    f"Evidence {item.id} failed path or SHA-256 verification before analysis; "
                    "the retained evidence record was not modified"
                ),
            ))
            integrity_failures.append(item.id)
    if integrity_failures:
        db.commit()
        raise HTTPException(
            409,
            f"Selected evidence failed integrity verification: {integrity_failures}",
        )

    phashes = {}
    try:
        for item in evidence:
            if item.format not in IMAGE_FORMATS:
                continue
            hash_record = item.hash_record
            if (
                hash_record
                and hash_record.hash_size == payload.hash_size
                and hash_record.phash
            ):
                phashes[item.id] = hash_record.phash
                continue
            phash = generate_phash(item.stored_path, payload.hash_size)
            phashes[item.id] = phash
            if hash_record:
                hash_record.phash = phash
                hash_record.hash_size = payload.hash_size
            else:
                db.add(ImageHashRecord(
                    evidence_id=item.id,
                    phash=phash,
                    hash_size=payload.hash_size,
                ))
    except (
        OSError,
        ValueError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise HTTPException(500, "Could not read stored evidence during analysis") from exc

    session = AnalysisSession(
        status="running",
        hash_size=payload.hash_size,
        near_duplicate_threshold=payload.near_duplicate_threshold,
        algorithm=f"SHA-256 + pHash ({payload.hash_size}x{payload.hash_size}; non-images exact-only)",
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
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit analysis-deletion confirmation is required")
    return _delete_analysis_sessions(
        db, payload.analysis_ids, "analysis_sessions_deleted", actor
    )


@router.delete("/previous")
def delete_previous_analysis_sessions(
    payload: ConfirmAnalysisDeletionRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit analysis-deletion confirmation is required")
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
    payload: ConfirmAnalysisDeletionRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit analysis-deletion confirmation is required")
    ids = [session_id for (session_id,) in db.query(AnalysisSession.id).all()]
    return _delete_analysis_sessions(db, ids, "all_analysis_sessions_cleared", actor)


@router.delete("/{analysis_id}")
def delete_analysis_session(
    analysis_id: int,
    payload: ConfirmAnalysisDeletionRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit analysis-deletion confirmation is required")
    return _delete_analysis_sessions(
        db, [analysis_id], "analysis_session_deleted", actor
    )


@router.delete("/{analysis_id}/results/selected")
def delete_selected_similarity_results(
    analysis_id: int,
    payload: DeleteSelectedSimilarityResultsRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit result-deletion confirmation is required")
    return _delete_similarity_results(
        db,
        analysis_id,
        actor,
        result_ids=payload.result_ids,
    )


@router.delete("/{analysis_id}/results")
def delete_similarity_results(
    analysis_id: int,
    payload: DeleteSimilarityResultsRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit result-deletion confirmation is required")
    return _delete_similarity_results(
        db,
        analysis_id,
        actor,
        classification=payload.classification,
    )


@router.delete("/{analysis_id}/results/{result_id}")
def delete_single_similarity_result(
    analysis_id: int,
    result_id: int,
    payload: DeleteSingleSimilarityResultRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit result-deletion confirmation is required")
    return _delete_similarity_results(
        db,
        analysis_id,
        actor,
        result_ids=[result_id],
    )


@router.delete("/{analysis_id}/clusters/selected")
def delete_selected_clusters(
    analysis_id: int,
    payload: DeleteClustersRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit cluster-deletion confirmation is required")
    session = db.get(AnalysisSession, analysis_id)
    if session is None:
        raise HTTPException(404, "Analysis session not found")
    if session.status == "running":
        raise HTTPException(409, "Clusters from a running analysis cannot be deleted")

    cluster_member_sets = [set(members) for members in payload.clusters if len(set(members)) >= 2]
    if not cluster_member_sets:
        raise HTTPException(400, "Select at least one valid cluster containing two or more evidence files")

    rows = (
        db.query(SimilarityResult)
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            or_(
                SimilarityResult.review_decision.is_(None),
                SimilarityResult.review_decision != "not_duplicate",
            ),
        )
        .all()
    )
    rows_to_delete = [
        row for row in rows
        if any(
            row.evidence_a_id in members and row.evidence_b_id in members
            for members in cluster_member_sets
        )
    ]
    if not rows_to_delete:
        raise HTTPException(404, "No matching cluster relationships were found")

    deleted_ids = [row.id for row in rows_to_delete]
    for row in rows_to_delete:
        db.delete(row)
    db.flush()
    session.exact_duplicate_count = (
        db.query(func.count(SimilarityResult.id))
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.classification == "exact_duplicate",
        )
        .scalar()
        or 0
    )
    session.near_duplicate_count = (
        db.query(func.count(SimilarityResult.id))
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.classification == "potential_near_duplicate",
        )
        .scalar()
        or 0
    )
    db.add(AuditLog(
        action="analysis_clusters_deleted",
        details=(
            f"Deleted {len(cluster_member_sets)} cluster(s) ({len(deleted_ids)} pair relationship(s)) "
            f"from analysis {analysis_id}; original evidence files and SHA-256 records were preserved; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {
        "deleted_clusters": len(cluster_member_sets),
        "deleted_results": len(deleted_ids),
        "exact_duplicate_count": session.exact_duplicate_count,
        "near_duplicate_count": session.near_duplicate_count,
        "evidence_files_deleted": 0,
    }


@router.delete("/{analysis_id}/clusters")
def delete_all_clusters(
    analysis_id: int,
    payload: ConfirmAnalysisDeletionRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit cluster-deletion confirmation is required")
    session = db.get(AnalysisSession, analysis_id)
    if session is None:
        raise HTTPException(404, "Analysis session not found")
    if session.status == "running":
        raise HTTPException(409, "Clusters from a running analysis cannot be deleted")

    rows = (
        db.query(SimilarityResult)
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            or_(
                SimilarityResult.review_decision.is_(None),
                SimilarityResult.review_decision != "not_duplicate",
            ),
        )
        .all()
    )
    analyzed_evidence_ids = [
        evidence_id
        for (evidence_id,) in db.query(AnalysisEvidenceHistory.evidence_id)
        .filter(AnalysisEvidenceHistory.analysis_id == analysis_id)
        .all()
    ] or sorted({
        evidence_id
        for row in rows
        for evidence_id in (row.evidence_a_id, row.evidence_b_id)
    })
    clusters = cluster_pairwise_matches(
        analyzed_evidence_ids,
        ((row.evidence_a_id, row.evidence_b_id) for row in rows),
    )
    cluster_member_sets = [set(cluster) for cluster in clusters]
    rows_to_delete = [
        row for row in rows
        if any(
            row.evidence_a_id in members and row.evidence_b_id in members
            for members in cluster_member_sets
        )
    ]
    deleted_ids = [row.id for row in rows_to_delete]
    for row in rows_to_delete:
        db.delete(row)
    db.flush()
    session.exact_duplicate_count = (
        db.query(func.count(SimilarityResult.id))
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.classification == "exact_duplicate",
        )
        .scalar()
        or 0
    )
    session.near_duplicate_count = (
        db.query(func.count(SimilarityResult.id))
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.classification == "potential_near_duplicate",
        )
        .scalar()
        or 0
    )
    db.add(AuditLog(
        action="all_analysis_clusters_deleted",
        details=(
            f"Deleted all {len(clusters)} cluster(s) ({len(deleted_ids)} pair relationship(s)) "
            f"from analysis {analysis_id}; original evidence files and SHA-256 records were preserved; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {
        "deleted_clusters": len(clusters),
        "deleted_results": len(deleted_ids),
        "exact_duplicate_count": session.exact_duplicate_count,
        "near_duplicate_count": session.near_duplicate_count,
        "evidence_files_deleted": 0,
    }


@router.get("/{analysis_id}")
def get_analysis(analysis_id: int, db: Session = Depends(get_db)):
    session = db.get(AnalysisSession, analysis_id)
    if not session:
        raise HTTPException(404, "Analysis session not found")
    rows = db.query(SimilarityResult).filter(SimilarityResult.analysis_id == analysis_id).all()
    analyzed_evidence_ids = [
        evidence_id
        for (evidence_id,) in db.query(AnalysisEvidenceHistory.evidence_id)
        .filter(AnalysisEvidenceHistory.analysis_id == analysis_id)
        .all()
    ]
    if not analyzed_evidence_ids:
        analyzed_evidence_ids = sorted({
            evidence_id
            for row in rows
            for evidence_id in (row.evidence_a_id, row.evidence_b_id)
        })
    clusters = cluster_pairwise_matches(
        analyzed_evidence_ids,
        (
            (row.evidence_a_id, row.evidence_b_id)
            for row in rows
            if row.review_decision != "not_duplicate"
        ),
    )
    return {
        "id": session.id,
        "status": session.status,
        "total_evidence_files": session.total_images,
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
                "reviewed": row.reviewed,
                "review_decision": row.review_decision,
                "review_notes": row.review_notes,
                "reviewed_by": row.reviewed_by,
                "reviewed_at": as_utc(row.reviewed_at),
            } for row in rows
        ],
    }


@router.patch("/{analysis_id}/results/{result_id}/review")
def review_similarity_result(
    analysis_id: int,
    result_id: int,
    payload: ReviewResultRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_authenticated),
):
    result = (
        db.query(SimilarityResult)
        .filter(
            SimilarityResult.id == result_id,
            SimilarityResult.analysis_id == analysis_id,
        )
        .first()
    )
    if not result:
        raise HTTPException(404, "Analysis comparison result was not found")
    result.reviewed = True
    result.review_decision = payload.decision
    result.review_notes = payload.notes.strip()
    result.reviewed_by = actor.username
    result.reviewed_at = datetime.now(timezone.utc)
    db.add(AuditLog(
        action="duplicate_review_completed",
        details=(
            f"Investigator {actor.username} recorded {payload.decision} for "
            f"evidence pair {result.evidence_a_id}/{result.evidence_b_id} "
            f"in analysis {analysis_id}: {result.review_notes}"
        ),
    ))
    db.commit()
    db.refresh(result)
    return {
        "id": result.id,
        "analysis_id": result.analysis_id,
        "evidence_a_id": result.evidence_a_id,
        "evidence_b_id": result.evidence_b_id,
        "reviewed": result.reviewed,
        "review_decision": result.review_decision,
        "review_notes": result.review_notes,
        "reviewed_by": result.reviewed_by,
        "reviewed_at": as_utc(result.reviewed_at),
    }


@router.patch("/{analysis_id}/results/review/bulk")
def bulk_review_similarity_results(
    analysis_id: int,
    payload: BulkReviewResultsRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_authenticated),
):
    unique_ids = set(payload.result_ids)
    if len(unique_ids) != len(payload.result_ids):
        raise HTTPException(400, "result_ids cannot contain duplicates")
    results = (
        db.query(SimilarityResult)
        .filter(
            SimilarityResult.analysis_id == analysis_id,
            SimilarityResult.id.in_(unique_ids),
        )
        .all()
    )
    if len(results) != len(unique_ids):
        raise HTTPException(404, "One or more selected analysis results were not found")
    reviewed_at = datetime.now(timezone.utc)
    normalized_notes = payload.notes.strip()
    for result in results:
        result.reviewed = True
        result.review_decision = payload.decision
        result.review_notes = normalized_notes
        result.reviewed_by = actor.username
        result.reviewed_at = reviewed_at
    db.add(AuditLog(
        action="duplicate_bulk_review_completed",
        details=(
            f"Investigator {actor.username} recorded {payload.decision} for "
            f"{len(results)} result(s) {sorted(unique_ids)} in analysis {analysis_id}: {normalized_notes}"
        ),
    ))
    db.commit()
    return {
        "updated": len(results),
        "decision": payload.decision,
        "reviewed_by": actor.username,
        "reviewed_at": as_utc(reviewed_at),
        "results": [
            {
                "id": item.id,
                "analysis_id": item.analysis_id,
                "reviewed": item.reviewed,
                "review_decision": item.review_decision,
                "review_notes": item.review_notes,
                "reviewed_by": item.reviewed_by,
                "reviewed_at": as_utc(item.reviewed_at),
            }
            for item in results
        ],
    }
