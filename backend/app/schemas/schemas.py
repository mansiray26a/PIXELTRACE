from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class EvidenceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    original_name: str
    mime_type: str
    file_size: int
    sha256: str
    format: str | None
    width: int | None
    height: int | None
    exif_json: str | None
    encoding_json: str | None = None
    created_at: datetime
    phash: str | None = None


class ComparisonOut(BaseModel):
    id: int
    evidence_a_id: int
    evidence_b_id: int
    classification: str
    hamming_distance: int | None
    similarity_percent: float | None


class AnalysisOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    status: str
    total_images: int
    hash_size: int
    near_duplicate_threshold: int
    algorithm: str
    exact_duplicate_count: int
    near_duplicate_count: int
    created_at: datetime
    completed_at: datetime | None
    results: list[ComparisonOut] = Field(default_factory=list)


class AnalysisRequest(BaseModel):
    hash_size: int = Field(default=8, ge=2, le=32)
    near_duplicate_threshold: int = Field(default=10, ge=0)
    evidence_ids: list[int] | None = Field(default=None, min_length=1)

