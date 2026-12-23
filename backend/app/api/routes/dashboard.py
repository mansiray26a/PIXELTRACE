from datetime import date, datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.core.security import Actor, require_admin
from app.forensic.clustering import cluster_pairwise_matches
from app.models.models import (
    AnalysisEvidenceHistory,
    AnalysisHistoryRecord,
    AnalysisPairHistory,
    AnalysisSession,
    AuditActivityArchive,
    AuditLog,
    EvidenceFile,
    EvidenceLifecycleEvent,
    GeneratedReport,
    SimilarityResult,
)
from app.services.audit_activity import archive_activity
from app.services.evidence_lifecycle import synchronize_evidence_storage
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])
ACTIVITY_LIMIT = 8
DISPLAY_TIME_ZONE = ZoneInfo("Asia/Kolkata")


class ArchiveSelectedActivityRequest(BaseModel):
    audit_ids: list[int] = Field(min_length=1, max_length=ACTIVITY_LIMIT)


def visible_activity_query(db: Session):
    archived_ids = db.query(AuditActivityArchive.audit_log_id)
    return (
        db.query(AuditLog)
        .filter(~AuditLog.id.in_(archived_ids))
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
    )


@router.get("/statistics")
def dashboard_statistics(
    analysis_scope: Literal["latest", "all"] = Query(default="latest"),
    analysis_id: int | None = Query(default=None, gt=0),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    if start_date and end_date and start_date > end_date:
        raise HTTPException(400, "start_date cannot be after end_date")

    start_at = (
        datetime.combine(start_date, time.min, tzinfo=DISPLAY_TIME_ZONE).astimezone(timezone.utc)
        if start_date
        else None
    )
    end_at = (
        datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=DISPLAY_TIME_ZONE).astimezone(timezone.utc)
        if end_date
        else None
    )
    synchronize_evidence_storage(db)

    active_evidence = (
        db.query(EvidenceFile)
        .filter(EvidenceFile.storage_status == "active")
        .all()
    )
    active_ids = {item.id for item in active_evidence}
    total_uploaded = len(active_evidence)
    unique_contents = len({item.sha256 for item in active_evidence if item.sha256})

    analysis_query = db.query(AnalysisSession).filter(AnalysisSession.status == "completed")
    if start_at:
        analysis_query = analysis_query.filter(AnalysisSession.created_at >= start_at)
    if end_at:
        analysis_query = analysis_query.filter(AnalysisSession.created_at < end_at)
    sessions = analysis_query.order_by(
        AnalysisSession.created_at.desc(),
        AnalysisSession.id.desc(),
    ).all()
    selected_sessions = sessions[:1] if analysis_scope == "latest" else sessions
    analysis_ids = [session.id for session in selected_sessions]
    exact_pairs = set()
    near_pairs = set()
    pending_review_pairs = set()
    cluster_pairs = set()
    if analysis_ids:
        results = (
            db.query(SimilarityResult)
            .filter(SimilarityResult.analysis_id.in_(analysis_ids))
            .all()
        )
        for result in results:
            if result.evidence_a_id not in active_ids or result.evidence_b_id not in active_ids:
                continue
            pair = tuple(sorted((result.evidence_a_id, result.evidence_b_id)))
            if result.classification == "exact_duplicate":
                exact_pairs.add(pair)
            elif result.classification == "potential_near_duplicate":
                near_pairs.add(pair)
            if result.review_decision != "not_duplicate":
                cluster_pairs.add(pair)
            if not result.reviewed:
                pending_review_pairs.add(pair)
    near_pairs.difference_update(exact_pairs)
    current_pair_clusters = cluster_pairwise_matches(
        active_ids,
        cluster_pairs,
    )

    confirmed_duplicate_pairs = {
        tuple(sorted((result.evidence_a_id, result.evidence_b_id)))
        for result in db.query(SimilarityResult)
        .filter(SimilarityResult.review_decision == "confirmed_duplicate")
        .all()
        if result.evidence_a_id in active_ids and result.evidence_b_id in active_ids
    }
    confirmed_duplicate_groups = cluster_pairwise_matches(
        active_ids,
        confirmed_duplicate_pairs,
    )

    uploaded_event_count = db.query(EvidenceLifecycleEvent).filter(
        EvidenceLifecycleEvent.event_type == "uploaded"
    ).count()
    uploaded_audit_count = db.query(AuditLog).filter(AuditLog.action == "file_uploaded").count()
    total_files_ever_uploaded = max(uploaded_event_count, uploaded_audit_count)
    deleted_event_count = db.query(EvidenceLifecycleEvent).filter(
        EvidenceLifecycleEvent.event_type == "permanently_deleted"
    ).count()
    deleted_audit_count = db.query(AuditLog).filter(
        AuditLog.action == "evidence_permanently_deleted"
    ).count()
    total_files_permanently_deleted = max(deleted_event_count, deleted_audit_count)
    analyses_audit_count = db.query(AuditLog).filter(
        AuditLog.action == "analysis_completed"
    ).count()
    analyses_history_count = db.query(AnalysisHistoryRecord).count()
    total_analyses_performed = max(analyses_audit_count, analyses_history_count)

    historical_exact_pairs = set()
    historical_near_pairs = set()
    for pair_record in db.query(AnalysisPairHistory).all():
        pair = tuple(sorted((pair_record.evidence_a_id, pair_record.evidence_b_id)))
        if pair_record.classification == "exact_duplicate":
            historical_exact_pairs.add(pair)
        elif pair_record.classification == "potential_near_duplicate":
            historical_near_pairs.add(pair)
    historical_near_pairs.difference_update(historical_exact_pairs)

    total_unique_evidence_processed = db.query(
        func.count(func.distinct(AnalysisEvidenceHistory.evidence_id))
    ).scalar() or 0
    incomplete_run_count = db.query(AnalysisHistoryRecord).filter(
        AnalysisHistoryRecord.evidence_set_complete.is_(False)
    ).count()
    unrecorded_legacy_runs = max(0, total_analyses_performed - analyses_history_count)
    pair_history_complete = unrecorded_legacy_runs == 0
    evidence_history_complete = pair_history_complete and incomplete_run_count == 0
    latest_analysis_id = sessions[0].id if sessions else None
    latest_analysis = (
        db.get(AnalysisSession, analysis_id)
        if analysis_id is not None
        else db.query(AnalysisSession)
        .order_by(AnalysisSession.created_at.desc(), AnalysisSession.id.desc())
        .first()
    )
    if analysis_id is not None and latest_analysis is None:
        raise HTTPException(404, "Selected analysis session was not found")
    if latest_analysis:
        analysis_history = db.get(AnalysisHistoryRecord, latest_analysis.id)
        analyzed_evidence_ids = [
            evidence_id
            for (evidence_id,) in db.query(AnalysisEvidenceHistory.evidence_id)
            .filter(AnalysisEvidenceHistory.analysis_id == latest_analysis.id)
            .all()
        ]
        analyzed_evidence = (
            db.query(EvidenceFile)
            .filter(EvidenceFile.id.in_(analyzed_evidence_ids))
            .all()
            if analyzed_evidence_ids
            else []
        )
        current_analysis = {
            "analysis_id": latest_analysis.id,
            "evidence_files_included": latest_analysis.total_images,
            "images_included": latest_analysis.total_images,
            "exact_duplicate_pairs": latest_analysis.exact_duplicate_count,
            "potential_near_duplicate_pairs": latest_analysis.near_duplicate_count,
            "unique_images_analysed": len({item.sha256 for item in analyzed_evidence if item.sha256}),
            "unique_evidence_contents_analysed": len(
                {item.sha256 for item in analyzed_evidence if item.sha256}
            ),
            "unique_images_complete": bool(
                analysis_history
                and analysis_history.evidence_set_complete
                and len(analyzed_evidence) == latest_analysis.total_images
            ),
            "analysis_datetime": as_utc(latest_analysis.completed_at or latest_analysis.created_at),
            "status": latest_analysis.status,
        }
    else:
        current_analysis = {
            "analysis_id": None,
            "evidence_files_included": 0,
            "images_included": 0,
            "exact_duplicate_pairs": 0,
            "potential_near_duplicate_pairs": 0,
            "unique_images_analysed": 0,
            "unique_evidence_contents_analysed": 0,
            "unique_images_complete": True,
            "analysis_datetime": None,
            "status": "not_started",
        }

    return {
        "analysis_scope": analysis_scope,
        "start_date": start_date,
        "end_date": end_date,
        "updated_at": as_utc(datetime.now(timezone.utc)),
        "current_workspace": {
            "current_uploaded_files": total_uploaded,
            "current_unique_evidence_contents": unique_contents,
            "current_unique_image_contents": unique_contents,
            "current_exact_duplicate_pairs": len(exact_pairs),
            "current_potential_near_duplicate_pairs": len(near_pairs),
            "pending_investigator_reviews": len(pending_review_pairs),
            "current_evidence_clusters": len(current_pair_clusters),
            "confirmed_duplicate_groups": len(confirmed_duplicate_groups),
            "analysis_runs_count": len(selected_sessions),
            "latest_analysis_id": latest_analysis_id,
        },
        "current_analysis": current_analysis,
        "overall": {
            "total_files_ever_uploaded": total_files_ever_uploaded,
            "total_analyses_performed": total_analyses_performed,
            "total_exact_duplicate_pairs_detected": len(historical_exact_pairs),
            "total_potential_near_duplicate_pairs_detected": len(historical_near_pairs),
            "total_files_permanently_deleted": total_files_permanently_deleted,
            "total_unique_evidence_records_processed": total_unique_evidence_processed,
            "pair_history_complete": pair_history_complete,
            "evidence_history_complete": evidence_history_complete,
            "unrecorded_legacy_analyses": unrecorded_legacy_runs,
            "incomplete_legacy_evidence_runs": incomplete_run_count,
        },
        # Retain the previous response keys for existing API clients.
        "total_uploaded": total_uploaded,
        "exact_duplicate_pairs": len(exact_pairs),
        "potential_near_duplicate_pairs": len(near_pairs),
        "unique_image_contents": unique_contents,
        "analysis_runs_count": len(selected_sessions),
        "latest_analysis_id": latest_analysis_id,
    }


@router.get("")
def dashboard_summary(db: Session = Depends(get_db)):
    synchronize_evidence_storage(db)
    latest = db.query(AnalysisSession).order_by(AnalysisSession.created_at.desc()).first()
    activity = visible_activity_query(db).limit(ACTIVITY_LIMIT).all()
    active_evidence = (
        db.query(EvidenceFile)
        .filter(EvidenceFile.storage_status == "active")
        .all()
    )
    recent_evidence = (
        db.query(EvidenceFile)
        .filter(EvidenceFile.storage_status == "active")
        .order_by(EvidenceFile.created_at.desc(), EvidenceFile.id.desc())
        .limit(5)
        .all()
    )
    return {
        "total_files": len(active_evidence),
        "unique_images": len({item.sha256 for item in active_evidence if item.sha256}),
        "exact_duplicate_count": latest.exact_duplicate_count if latest else 0,
        "near_duplicate_count": latest.near_duplicate_count if latest else 0,
        "latest_analysis_id": latest.id if latest else None,
        "latest_analysis_at": as_utc(latest.completed_at) if latest else None,
        "recent_evidence": [
            {
                "id": item.id,
                "original_name": item.original_name,
                "format": item.format,
                "file_size": item.file_size,
                "sha256": item.sha256,
                "created_at": as_utc(item.created_at),
            }
            for item in recent_evidence
        ],
        "activity": [
            {
                "id": item.id,
                "action": item.action,
                "details": item.details,
                "created_at": as_utc(item.created_at),
            }
            for item in activity
        ],
    }


@router.get("/audit")
def audit_history(
    search: str = Query(default="", max_length=255),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _admin: Actor = Depends(require_admin),
):
    query = db.query(AuditLog)
    normalized_search = search.strip()
    if normalized_search:
        term = f"%{normalized_search}%"
        query = query.filter(or_(
            AuditLog.action.ilike(term),
            AuditLog.details.ilike(term),
        ))

    total = query.count()
    entries = (
        query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    archived_ids = {
        audit_id
        for (audit_id,) in db.query(AuditActivityArchive.audit_log_id)
        .filter(AuditActivityArchive.audit_log_id.in_([entry.id for entry in entries]))
        .all()
    } if entries else set()
    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "items": [
            {
                "id": entry.id,
                "action": entry.action,
                "details": entry.details,
                "created_at": as_utc(entry.created_at),
                "archived_from_dashboard_feed": entry.id in archived_ids,
            }
            for entry in entries
        ],
        "audit_records_deletable": False,
    }


@router.post("/activity/archive-selected")
def archive_selected_activity(
    payload: ArchiveSelectedActivityRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    selected_ids = set(payload.audit_ids)
    visible_ids = {
        entry.id for entry in visible_activity_query(db).limit(ACTIVITY_LIMIT).all()
    }
    if not selected_ids.issubset(visible_ids):
        raise HTTPException(404, "One or more selected activity entries are no longer visible")
    entries = db.query(AuditLog).filter(AuditLog.id.in_(selected_ids)).all()
    record = archive_activity(
        db, entries, "archive_selected_activity", actor.username
    )
    return {
        "archived": record.target_count,
        "administrative_record_id": record.id,
        "audit_records_preserved": True,
    }


@router.post("/activity/archive-visible")
def archive_visible_activity(
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    entries = visible_activity_query(db).all()
    record = archive_activity(db, entries, "clear_visible_activity", actor.username)
    return {
        "archived": record.target_count,
        "administrative_record_id": record.id,
        "audit_records_preserved": True,
    }


@router.get("/analytics")
def consolidated_analytics(db: Session = Depends(get_db)):
    """Single consolidated analytics endpoint serving the four required sections from live DB data."""
    synchronize_evidence_storage(db)

    active_evidence = (
        db.query(EvidenceFile)
        .filter(EvidenceFile.storage_status == "active")
        .all()
    )
    active_ids = {item.id for item in active_evidence}
    total_evidence = len(active_evidence)
    unique_evidence = len({item.sha256 for item in active_evidence if item.sha256})

    completed_sessions = (
        db.query(AnalysisSession)
        .filter(AnalysisSession.status == "completed")
        .order_by(AnalysisSession.created_at.asc(), AnalysisSession.id.asc())
        .all()
    )
    latest_session = completed_sessions[-1] if completed_sessions else None

    exact_pairs = set()
    near_pairs = set()
    pending_reviews = 0
    confirmed_findings = 0
    dismissed_findings = 0
    cluster_pairs = set()
    confirmed_pairs = set()
    latest_results_count = 0

    if latest_session:
        latest_results = (
            db.query(SimilarityResult)
            .filter(SimilarityResult.analysis_id == latest_session.id)
            .all()
        )
        for result in latest_results:
            if result.evidence_a_id not in active_ids or result.evidence_b_id not in active_ids:
                continue
            latest_results_count += 1
            pair = tuple(sorted((result.evidence_a_id, result.evidence_b_id)))
            if result.classification == "exact_duplicate":
                exact_pairs.add(pair)
            elif result.classification == "potential_near_duplicate":
                near_pairs.add(pair)

            if not result.reviewed:
                pending_reviews += 1
            elif result.review_decision == "confirmed_duplicate":
                confirmed_findings += 1
                confirmed_pairs.add(pair)
            elif result.review_decision == "not_duplicate":
                dismissed_findings += 1

            if result.review_decision != "not_duplicate":
                cluster_pairs.add(pair)

    near_pairs.difference_update(exact_pairs)
    evidence_clusters = cluster_pairwise_matches(active_ids, cluster_pairs)
    confirmed_groups = cluster_pairwise_matches(active_ids, confirmed_pairs)

    # Distinct evidence IDs that participate in any exact or near match in latest analysis
    matched_evidence_ids = {
        eid for pair in (exact_pairs | near_pairs) for eid in pair
    }
    unmatched_evidence_count = max(0, total_evidence - len(matched_evidence_ids))

    uploaded_event_count = db.query(EvidenceLifecycleEvent).filter(
        EvidenceLifecycleEvent.event_type == "uploaded"
    ).count()
    uploaded_audit_count = db.query(AuditLog).filter(AuditLog.action == "file_uploaded").count()
    deleted_event_count = db.query(EvidenceLifecycleEvent).filter(
        EvidenceLifecycleEvent.event_type == "permanently_deleted"
    ).count()
    deleted_audit_count = db.query(AuditLog).filter(
        AuditLog.action == "evidence_permanently_deleted"
    ).count()
    analyses_audit_count = db.query(AuditLog).filter(
        AuditLog.action == "analysis_completed"
    ).count()
    analyses_history_count = db.query(AnalysisHistoryRecord).count()
    total_reports = db.query(GeneratedReport).count()

    # Determine which active files have NOT been included in the latest completed analysis
    analyzed_ids_in_latest: set[int] = set()
    if latest_session:
        analyzed_ids_in_latest = {
            eid for (eid,) in db.query(AnalysisEvidenceHistory.evidence_id)
            .filter(AnalysisEvidenceHistory.analysis_id == latest_session.id)
            .all()
        }
    unanalyzed_files = [
        item for item in active_evidence
        if item.id not in analyzed_ids_in_latest
    ]
    # Sort newest first to identify the latest upload batch (within 2 minutes of newest file)
    sorted_active = sorted(
        active_evidence,
        key=lambda item: (as_utc(item.created_at) or datetime.min.replace(tzinfo=timezone.utc), item.id),
        reverse=True,
    )
    latest_upload_batch: list[EvidenceFile] = []
    if sorted_active:
        newest_time = as_utc(sorted_active[0].created_at)
        for item in sorted_active:
            item_time = as_utc(item.created_at)
            if newest_time and item_time and (newest_time - item_time).total_seconds() <= 120:
                latest_upload_batch.append(item)
            else:
                break

    # Lifetime unique pairs across all retained analysis pair history
    lifetime_exact_pairs = set()
    lifetime_near_pairs = set()
    for pair_record in db.query(AnalysisPairHistory).all():
        pair = tuple(sorted((pair_record.evidence_a_id, pair_record.evidence_b_id)))
        if pair_record.classification == "exact_duplicate":
            lifetime_exact_pairs.add(pair)
        elif pair_record.classification == "potential_near_duplicate":
            lifetime_near_pairs.add(pair)
    lifetime_near_pairs.difference_update(lifetime_exact_pairs)

    total_unique_evidence_processed = db.query(
        func.count(func.distinct(AnalysisEvidenceHistory.evidence_id))
    ).scalar() or 0

    analysis_out_of_sync = (
        (total_evidence > 0 and latest_session is None)
        or len(unanalyzed_files) > 0
        or (latest_session is not None and len(analyzed_ids_in_latest & active_ids) != total_evidence)
    )

    analysis_trends = [
        {
            "analysis_id": session.id,
            "label": f"#{session.id}",
            "date": as_utc(session.completed_at or session.created_at),
            "total_files": session.total_images,
            "exact_duplicates": session.exact_duplicate_count,
            "near_duplicates": session.near_duplicate_count,
            "total_findings": session.exact_duplicate_count + session.near_duplicate_count,
            "algorithm": session.algorithm,
            "status": session.status,
        }
        for session in completed_sessions[-20:]
    ]

    return {
        "updated_at": as_utc(datetime.now(timezone.utc)),
        "latest_analysis_id": latest_session.id if latest_session else None,
        "freshness": {
            "active_files_count": total_evidence,
            "latest_analysis_id": latest_session.id if latest_session else None,
            "latest_analysis_files_count": latest_session.total_images if latest_session else 0,
            "latest_analysis_at": as_utc(latest_session.completed_at or latest_session.created_at) if latest_session else None,
            "unanalyzed_files_count": len(unanalyzed_files),
            "analysis_out_of_sync": analysis_out_of_sync,
            "latest_upload_batch_count": len(latest_upload_batch),
            "latest_upload_batch": [
                {
                    "id": item.id,
                    "original_name": item.original_name,
                    "format": item.format,
                    "file_size": item.file_size,
                    "created_at": as_utc(item.created_at),
                }
                for item in latest_upload_batch
            ],
        },
        "evidence_statistics": {
            "total_evidence": total_evidence,
            "unique_evidence": unique_evidence,
            "exact_duplicate_findings": len(exact_pairs),
            "potential_near_duplicate_pairs": len(near_pairs),
            "total_files_ever_uploaded": max(uploaded_event_count, uploaded_audit_count),
            "total_files_permanently_deleted": max(deleted_event_count, deleted_audit_count),
            "total_analyses_performed": max(analyses_audit_count, analyses_history_count),
        },
        "overall_statistics": {
            "total_files_ever_uploaded": max(uploaded_event_count, uploaded_audit_count),
            "total_files_permanently_deleted": max(deleted_event_count, deleted_audit_count),
            "total_analyses_performed": max(analyses_audit_count, analyses_history_count),
            "total_unique_evidence_records_processed": total_unique_evidence_processed,
            "lifetime_exact_duplicate_pairs": len(lifetime_exact_pairs),
            "lifetime_near_duplicate_pairs": len(lifetime_near_pairs),
            "total_reports": total_reports,
        },
        "detection_distribution": [
            {"key": "exact", "name": "Exact Duplicates", "value": len(exact_pairs)},
            {"key": "near", "name": "Near Duplicates", "value": len(near_pairs)},
            {"key": "unique", "name": "Unique Evidence", "value": unique_evidence},
            {"key": "unmatched", "name": "Unmatched Files", "value": unmatched_evidence_count},
        ],
        "analysis_trends": analysis_trends,
        "investigation_metrics": {
            "pending_reviews": pending_reviews,
            "confirmed_findings": confirmed_findings,
            "dismissed_findings": dismissed_findings,
            "total_findings": latest_results_count,
            "evidence_clusters": len(evidence_clusters),
            "confirmed_groups": len(confirmed_groups),
            "total_reports": total_reports,
        },
    }
