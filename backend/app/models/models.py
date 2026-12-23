from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UserAccount(Base):
    __tablename__ = "user_accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(100), nullable=True)


class EvidenceFile(Base):
    __tablename__ = "evidence_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    original_name: Mapped[str] = mapped_column(String(255), index=True)
    stored_name: Mapped[str] = mapped_column(String(255), unique=True)
    stored_path: Mapped[str] = mapped_column(Text)
    mime_type: Mapped[str] = mapped_column(String(100))
    file_size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    format: Mapped[str | None] = mapped_column(String(20), nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    exif_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    encoding_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    storage_status: Mapped[str] = mapped_column(String(24), default="active", index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    hash_record: Mapped["ImageHashRecord | None"] = relationship(back_populates="evidence", cascade="all, delete")


class ImageHashRecord(Base):
    __tablename__ = "image_hashes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    evidence_id: Mapped[int] = mapped_column(ForeignKey("evidence_files.id"), unique=True)
    phash: Mapped[str | None] = mapped_column(String(256), nullable=True)
    hash_size: Mapped[int] = mapped_column(Integer)
    algorithm: Mapped[str] = mapped_column(String(50), default="pHash")

    evidence: Mapped[EvidenceFile] = relationship(back_populates="hash_record")


class HistoryEntry(Base):
    __tablename__ = "history_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    evidence_id: Mapped[int] = mapped_column(
        ForeignKey("evidence_files.id", ondelete="RESTRICT"),
        unique=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    evidence: Mapped[EvidenceFile] = relationship()


class AnalysisSession(Base):
    __tablename__ = "analysis_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    hash_size: Mapped[int] = mapped_column(Integer)
    near_duplicate_threshold: Mapped[int] = mapped_column(Integer)
    algorithm: Mapped[str] = mapped_column(String(100), default="SHA-256 + pHash")
    total_images: Mapped[int] = mapped_column(Integer, default=0)
    exact_duplicate_count: Mapped[int] = mapped_column(Integer, default=0)
    near_duplicate_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SimilarityResult(Base):
    __tablename__ = "similarity_results"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("analysis_sessions.id"), index=True)
    evidence_a_id: Mapped[int] = mapped_column(ForeignKey("evidence_files.id"))
    evidence_b_id: Mapped[int] = mapped_column(ForeignKey("evidence_files.id"))
    classification: Mapped[str] = mapped_column(String(30))
    hamming_distance: Mapped[int | None] = mapped_column(Integer, nullable=True)
    similarity_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    reviewed: Mapped[bool] = mapped_column(Boolean, default=False)
    review_decision: Mapped[str | None] = mapped_column(String(30), nullable=True)
    review_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(100), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    action: Mapped[str] = mapped_column(String(100), index=True)
    details: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditAdministrationRecord(Base):
    __tablename__ = "audit_administration_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    action: Mapped[str] = mapped_column(String(100), index=True)
    actor: Mapped[str] = mapped_column(String(100), default="local_operator")
    target_audit_ids_json: Mapped[str] = mapped_column(Text)
    target_count: Mapped[int] = mapped_column(Integer)
    details: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditActivityArchive(Base):
    __tablename__ = "audit_activity_archives"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    audit_log_id: Mapped[int] = mapped_column(
        ForeignKey("audit_logs.id", ondelete="RESTRICT"),
        unique=True,
        index=True,
    )
    administration_record_id: Mapped[int] = mapped_column(
        ForeignKey("audit_administration_records.id", ondelete="RESTRICT"),
        index=True,
    )
    archived_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProvenanceAssessment(Base):
    __tablename__ = "provenance_assessments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    evidence_a_id: Mapped[int] = mapped_column(
        ForeignKey("evidence_files.id", ondelete="RESTRICT"),
        index=True,
    )
    evidence_b_id: Mapped[int] = mapped_column(
        ForeignKey("evidence_files.id", ondelete="RESTRICT"),
        index=True,
    )
    classification: Mapped[str] = mapped_column(String(30))
    investigator: Mapped[str] = mapped_column(String(100))
    source_evidence_id: Mapped[int | None] = mapped_column(
        ForeignKey("evidence_files.id", ondelete="RESTRICT"),
        nullable=True,
    )
    trusted_source_reference: Mapped[str | None] = mapped_column(Text, nullable=True)
    chain_of_custody_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    decision_notes: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class EvidenceLifecycleEvent(Base):
    __tablename__ = "evidence_lifecycle_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    event_key: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    event_type: Mapped[str] = mapped_column(String(40), index=True)
    evidence_id: Mapped[int] = mapped_column(Integer, index=True)
    original_name: Mapped[str] = mapped_column(String(255))
    sha256: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AnalysisHistoryRecord(Base):
    __tablename__ = "analysis_history_records"

    analysis_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    total_images: Mapped[int] = mapped_column(Integer)
    evidence_set_complete: Mapped[bool] = mapped_column(Boolean, default=True)
    completed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AnalysisEvidenceHistory(Base):
    __tablename__ = "analysis_evidence_history"

    analysis_id: Mapped[int] = mapped_column(
        ForeignKey("analysis_history_records.analysis_id", ondelete="RESTRICT"),
        primary_key=True,
    )
    evidence_id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)


class AnalysisPairHistory(Base):
    __tablename__ = "analysis_pair_history"

    analysis_id: Mapped[int] = mapped_column(
        ForeignKey("analysis_history_records.analysis_id", ondelete="RESTRICT"),
        primary_key=True,
    )
    evidence_a_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    evidence_b_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    classification: Mapped[str] = mapped_column(String(30))


class GeneratedReport(Base):
    __tablename__ = "generated_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    analysis_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(255))
    algorithm: Mapped[str] = mapped_column(String(120), default="SHA-256 + pHash")
    total_evidence_files: Mapped[int] = mapped_column(Integer, default=0)
    exact_duplicate_count: Mapped[int] = mapped_column(Integer, default=0)
    near_duplicate_count: Mapped[int] = mapped_column(Integer, default=0)
    generated_by: Mapped[str] = mapped_column(String(100), default="local_operator")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
