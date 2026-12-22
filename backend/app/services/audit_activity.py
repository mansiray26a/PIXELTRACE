import json

from sqlalchemy.orm import Session

from app.models.models import AuditActivityArchive, AuditAdministrationRecord, AuditLog


def archive_activity(
    db: Session,
    entries: list[AuditLog],
    action: str,
    actor: str,
) -> AuditAdministrationRecord:
    target_ids = sorted(entry.id for entry in entries)
    administration_record = AuditAdministrationRecord(
        action=action,
        actor=actor,
        target_audit_ids_json=json.dumps(target_ids),
        target_count=len(target_ids),
        details=(
            f"Archived {len(target_ids)} audit activity item(s) from the dashboard feed. "
            f"Original audit records were retained; administrator={actor}."
        ),
    )
    db.add(administration_record)
    db.flush()
    db.add_all([
        AuditActivityArchive(
            audit_log_id=entry.id,
            administration_record_id=administration_record.id,
        )
        for entry in entries
    ])
    db.commit()
    db.refresh(administration_record)
    return administration_record
