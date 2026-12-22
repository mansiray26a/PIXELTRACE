from datetime import datetime, timezone

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database.db import Base
from app.models.models import EvidenceFile, HistoryEntry
from app.services.history import backfill_missing_history_entries


def test_backfill_adds_history_for_preexisting_evidence(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'history.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        evidence = EvidenceFile(
            original_name="older.png",
            stored_name="older-stored.png",
            stored_path=str(tmp_path / "older-stored.png"),
            mime_type="image/png",
            file_size=12,
            sha256="a" * 64,
            created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        )
        db.add(evidence)
        db.commit()

        assert backfill_missing_history_entries(db) == 1
        entry = db.query(HistoryEntry).one()
        assert entry.evidence_id == evidence.id
        assert entry.created_at.replace(tzinfo=timezone.utc) == datetime(2026, 1, 1, tzinfo=timezone.utc)
        assert backfill_missing_history_entries(db) == 0
        entry.deleted_at = datetime(2026, 1, 2, tzinfo=timezone.utc)
        db.commit()
        assert backfill_missing_history_entries(db) == 0
    engine.dispose()
