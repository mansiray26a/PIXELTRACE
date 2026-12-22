from sqlalchemy.orm import Session

from app.models.models import EvidenceFile, HistoryEntry
from app.utils.timezone import as_utc


def backfill_missing_history_entries(db: Session) -> int:
    missing = (
        db.query(EvidenceFile)
        .outerjoin(HistoryEntry, HistoryEntry.evidence_id == EvidenceFile.id)
        .filter(HistoryEntry.id.is_(None))
        .all()
    )
    for evidence in missing:
        db.add(HistoryEntry(
            evidence_id=evidence.id,
            created_at=as_utc(evidence.created_at),
        ))
    if missing:
        db.commit()
    return len(missing)
