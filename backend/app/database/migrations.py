from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine


def migrate_analysis_session_total_images(engine: Engine) -> None:
    inspector = inspect(engine)
    if "analysis_sessions" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("analysis_sessions")}
    if "total_images" in columns:
        return

    with engine.begin() as connection:
        connection.execute(text(
            "ALTER TABLE analysis_sessions "
            "ADD COLUMN total_images INTEGER NOT NULL DEFAULT 0"
        ))
        connection.execute(text("""
            UPDATE analysis_sessions
            SET total_images = (
                SELECT COUNT(*)
                FROM evidence_files
                WHERE evidence_files.created_at <= analysis_sessions.created_at
            )
        """))


def migrate_evidence_storage_state(engine: Engine) -> None:
    inspector = inspect(engine)
    if "evidence_files" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("evidence_files")}

    with engine.begin() as connection:
        if "storage_status" not in columns:
            connection.execute(text(
                "ALTER TABLE evidence_files "
                "ADD COLUMN storage_status VARCHAR(24) NOT NULL DEFAULT 'active'"
            ))
        if "deleted_at" not in columns:
            connection.execute(text(
                "ALTER TABLE evidence_files ADD COLUMN deleted_at DATETIME"
            ))
        if "encoding_json" not in columns:
            connection.execute(text(
                "ALTER TABLE evidence_files ADD COLUMN encoding_json TEXT"
            ))


def migrate_similarity_review_fields(engine: Engine) -> None:
    inspector = inspect(engine)
    if "similarity_results" not in inspector.get_table_names():
        return
    columns = {
        column["name"]
        for column in inspector.get_columns("similarity_results")
    }
    new_columns = {
        "review_decision": "VARCHAR(30)",
        "review_notes": "TEXT",
        "reviewed_by": "VARCHAR(100)",
        "reviewed_at": "DATETIME",
    }
    with engine.begin() as connection:
        for name, column_type in new_columns.items():
            if name not in columns:
                connection.execute(text(
                    f"ALTER TABLE similarity_results ADD COLUMN {name} {column_type}"
                ))
