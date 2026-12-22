from sqlalchemy import create_engine, text

from app.database.migrations import (
    migrate_analysis_session_total_images,
    migrate_similarity_review_fields,
    migrate_evidence_storage_state,
)


def test_migration_adds_and_backfills_analysis_image_counts():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE TABLE analysis_sessions (id INTEGER PRIMARY KEY, created_at DATETIME)"
        ))
        connection.execute(text(
            "CREATE TABLE evidence_files (id INTEGER PRIMARY KEY, created_at DATETIME)"
        ))
        connection.execute(text(
            "INSERT INTO analysis_sessions (id, created_at) VALUES "
            "(1, '2026-01-02 00:00:00'), (2, '2026-01-04 00:00:00')"
        ))
        connection.execute(text(
            "INSERT INTO evidence_files (id, created_at) VALUES "
            "(1, '2026-01-01 00:00:00'), (2, '2026-01-03 00:00:00')"
        ))

    migrate_analysis_session_total_images(engine)

    with engine.connect() as connection:
        counts = [tuple(row) for row in connection.execute(text(
            "SELECT id, total_images FROM analysis_sessions ORDER BY id"
        )).all()]
    assert counts == [(1, 1), (2, 2)]
    engine.dispose()


def test_migration_adds_evidence_lifecycle_columns_to_existing_database():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE TABLE evidence_files (id INTEGER PRIMARY KEY, stored_path TEXT)"
        ))
        connection.execute(text(
            "INSERT INTO evidence_files (id, stored_path) VALUES (1, 'old-evidence.png')"
        ))

    migrate_evidence_storage_state(engine)

    with engine.connect() as connection:
        columns = {
            row[1]
            for row in connection.execute(text("PRAGMA table_info(evidence_files)")).all()
        }
        state = connection.execute(text(
            "SELECT storage_status, deleted_at FROM evidence_files WHERE id = 1"
        )).one()
    assert {"storage_status", "deleted_at", "encoding_json"}.issubset(columns)
    assert tuple(state) == ("active", None)
    engine.dispose()


def test_migration_adds_investigator_review_fields_to_existing_results():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE TABLE similarity_results (id INTEGER PRIMARY KEY, reviewed BOOLEAN NOT NULL DEFAULT 0)"
        ))

    migrate_similarity_review_fields(engine)

    with engine.connect() as connection:
        columns = {
            row[1]
            for row in connection.execute(text("PRAGMA table_info(similarity_results)")).all()
        }
    assert {"review_decision", "review_notes", "reviewed_by", "reviewed_at"}.issubset(columns)
    engine.dispose()
