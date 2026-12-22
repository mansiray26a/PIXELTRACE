from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.config import settings
from app.forensic.sha256_engine import calculate_sha256
from app.models.models import (
    AnalysisEvidenceHistory,
    AnalysisHistoryRecord,
    AnalysisPairHistory,
    AnalysisSession,
    AuditLog,
    EvidenceFile,
    EvidenceLifecycleEvent,
    SimilarityResult,
)


def _event(
    db: Session,
    *,
    event_key: str,
    event_type: str,
    evidence: EvidenceFile,
) -> None:
    if db.query(EvidenceLifecycleEvent.id).filter(
        EvidenceLifecycleEvent.event_key == event_key
    ).first():
        return
    db.add(EvidenceLifecycleEvent(
        event_key=event_key,
        event_type=event_type,
        evidence_id=evidence.id,
        original_name=evidence.original_name,
        sha256=evidence.sha256,
    ))


def _audit(db: Session, action: str, details: str) -> None:
    db.add(AuditLog(action=action, details=details))


def _stored_path(evidence: EvidenceFile) -> Path:
    return Path(evidence.stored_path)


def _path_is_in_upload_dir(path: Path) -> bool:
    try:
        path.resolve().relative_to(settings.upload_path.resolve())
        return True
    except ValueError:
        return False


def synchronize_evidence_storage(db: Session) -> None:
    changed = False
    now = datetime.now(timezone.utc)
    evidence_items = db.query(EvidenceFile).all()

    for evidence in evidence_items:
        path = _stored_path(evidence)
        path_is_safe = _path_is_in_upload_dir(path)
        exists = path_is_safe and path.is_file()

        if evidence.storage_status == "deletion_pending":
            if exists:
                evidence.storage_status = "active"
                _audit(
                    db,
                    "evidence_deletion_interrupted",
                    f"Permanent deletion of evidence {evidence.id} did not complete; payload and hash record were retained",
                )
            else:
                evidence.storage_status = "deleted"
                evidence.deleted_at = evidence.deleted_at or now
                _event(
                    db,
                    event_key=f"permanently_deleted:{evidence.id}",
                    event_type="permanently_deleted",
                    evidence=evidence,
                )
                _audit(
                    db,
                    "evidence_permanently_deleted",
                    f"Evidence {evidence.id} payload deletion was reconciled; SHA-256 evidence record was retained",
                )
            changed = True
            continue

        if evidence.storage_status == "active" and not exists:
            evidence.storage_status = "missing" if path_is_safe else "inconsistent"
            _audit(
                db,
                "evidence_storage_missing" if path_is_safe else "evidence_storage_inconsistent",
                f"Evidence {evidence.id} payload is unavailable ({evidence.storage_status}); metadata and hashes were retained",
            )
            changed = True
            continue

        if evidence.storage_status in {"missing", "inconsistent"} and exists:
            try:
                current_hash = calculate_sha256(path)
            except OSError:
                continue
            if current_hash == evidence.sha256:
                evidence.storage_status = "active"
                _audit(
                    db,
                    "evidence_storage_restored",
                    f"Evidence {evidence.id} payload was found and its SHA-256 verified against the retained record",
                )
            else:
                evidence.storage_status = "inconsistent"
                _audit(
                    db,
                    "evidence_storage_hash_mismatch",
                    f"Evidence {evidence.id} payload was found but did not match its retained SHA-256 record",
                )
            changed = True
            continue

        if evidence.storage_status == "deleted" and path_is_safe and path.exists():
            evidence.storage_status = "inconsistent"
            _audit(
                db,
                "deleted_evidence_payload_reappeared",
                f"Payload path for permanently deleted evidence {evidence.id} reappeared; it remains excluded from the active workspace",
            )
            changed = True

    if changed:
        db.commit()


def record_upload(db: Session, evidence: EvidenceFile) -> None:
    _event(
        db,
        event_key=f"uploaded:{evidence.id}",
        event_type="uploaded",
        evidence=evidence,
    )


def record_permanent_deletion(db: Session, evidence: EvidenceFile) -> None:
    _event(
        db,
        event_key=f"permanently_deleted:{evidence.id}",
        event_type="permanently_deleted",
        evidence=evidence,
    )


def backfill_evidence_lifecycle(db: Session) -> None:
    for evidence in db.query(EvidenceFile).all():
        _event(
            db,
            event_key=f"uploaded:{evidence.id}",
            event_type="uploaded",
            evidence=evidence,
        )
        if evidence.storage_status == "deleted":
            _event(
                db,
                event_key=f"permanently_deleted:{evidence.id}",
                event_type="permanently_deleted",
                evidence=evidence,
            )
    db.commit()


def backfill_analysis_history(db: Session) -> None:
    sessions = (
        db.query(AnalysisSession)
        .filter(AnalysisSession.status == "completed")
        .all()
    )
    existing_ids = {
        analysis_id
        for (analysis_id,) in db.query(AnalysisHistoryRecord.analysis_id).all()
    }

    for session in sessions:
        if session.id in existing_ids:
            continue

        candidate_ids = [
            evidence_id
            for (evidence_id,) in db.query(EvidenceFile.id)
            .filter(EvidenceFile.created_at <= session.created_at)
            .all()
        ]
        results = (
            db.query(SimilarityResult)
            .filter(SimilarityResult.analysis_id == session.id)
            .all()
        )
        result_evidence_ids = {
            evidence_id
            for result in results
            for evidence_id in (result.evidence_a_id, result.evidence_b_id)
        }
        complete = len(candidate_ids) == session.total_images
        evidence_ids = candidate_ids if complete else sorted(result_evidence_ids)

        db.add(AnalysisHistoryRecord(
            analysis_id=session.id,
            total_images=session.total_images,
            evidence_set_complete=complete,
            completed_at=session.completed_at or session.created_at,
        ))
        db.flush()
        db.add_all(
            AnalysisEvidenceHistory(analysis_id=session.id, evidence_id=evidence_id)
            for evidence_id in evidence_ids
        )
        for result in results:
            evidence_a_id, evidence_b_id = sorted(
                (result.evidence_a_id, result.evidence_b_id)
            )
            db.add(AnalysisPairHistory(
                analysis_id=session.id,
                evidence_a_id=evidence_a_id,
                evidence_b_id=evidence_b_id,
                classification=result.classification,
            ))

    db.commit()
