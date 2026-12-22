import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from PIL import ExifTags
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models.models import AuditLog, EvidenceFile, ProvenanceAssessment
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/provenance", tags=["Original vs Copy"])


class ProvenanceAssessmentRequest(BaseModel):
    evidence_a_id: int = Field(gt=0)
    evidence_b_id: int = Field(gt=0)
    classification: Literal["verified_provenance", "likely_derivative", "undetermined"]
    investigator: str = Field(min_length=2, max_length=100)
    source_evidence_id: int | None = Field(default=None, gt=0)
    trusted_source_reference: str | None = Field(default=None, max_length=1000)
    chain_of_custody_notes: str | None = Field(default=None, max_length=4000)
    decision_notes: str = Field(min_length=5, max_length=4000)


def _image_details(evidence: EvidenceFile) -> dict:
    exif_status = "present"
    exif_values = {}
    if not evidence.exif_json:
        exif_status = "missing"
    else:
        try:
            raw_exif = json.loads(evidence.exif_json)
            if not isinstance(raw_exif, dict):
                raise ValueError("EXIF data must be an object")
            for raw_tag, value in raw_exif.items():
                section, separator, tag = raw_tag.partition(":")
                tag_number = int(tag if separator else raw_tag)
                tag_names = ExifTags.GPSTAGS if section == "GPS" else ExifTags.TAGS
                name = tag_names.get(tag_number, f"EXIF tag {tag_number}")
                if section == "Exif" and name in {
                    "DateTimeOriginal",
                    "DateTimeDigitized",
                    "DateTime",
                }:
                    exif_values[name] = value
                else:
                    display_name = f"{section} · {name}" if section else name
                    exif_values[display_name] = value
        except (json.JSONDecodeError, TypeError, ValueError):
            exif_status = "invalid"

    return {
        "id": evidence.id,
        "original_name": evidence.original_name,
        "sha256": evidence.sha256,
        "phash": evidence.hash_record.phash if evidence.hash_record else None,
        "format": evidence.format,
        "file_size": evidence.file_size,
        "width": evidence.width,
        "height": evidence.height,
        "uploaded_at": as_utc(evidence.created_at),
        "exif_status": exif_status,
        "exif": exif_values,
        "exif_timestamps": {
            "capture": exif_values.get("DateTimeOriginal"),
            "digitized": exif_values.get("DateTimeDigitized"),
            "exif_modified": exif_values.get("DateTime"),
        },
        "source_filesystem_timestamp": None,
    }


def _assessment_details(assessment: ProvenanceAssessment) -> dict:
    return {
        "id": assessment.id,
        "classification": assessment.classification,
        "investigator": assessment.investigator,
        "source_evidence_id": assessment.source_evidence_id,
        "trusted_source_reference": assessment.trusted_source_reference,
        "chain_of_custody_notes": assessment.chain_of_custody_notes,
        "decision_notes": assessment.decision_notes,
        "created_at": as_utc(assessment.created_at),
    }


@router.get("/compare/{evidence_a_id}/{evidence_b_id}")
def compare_provenance(
    evidence_a_id: int,
    evidence_b_id: int,
    db: Session = Depends(get_db),
):
    if evidence_a_id == evidence_b_id:
        raise HTTPException(400, "Choose two different evidence records")
    evidence_a = db.get(EvidenceFile, evidence_a_id)
    evidence_b = db.get(EvidenceFile, evidence_b_id)
    if not evidence_a or not evidence_b:
        raise HTTPException(404, "One or both evidence records were not found")

    first = _image_details(evidence_a)
    second = _image_details(evidence_b)
    phash_distance = None
    if first["phash"] and second["phash"] and len(first["phash"]) == len(second["phash"]):
        try:
            phash_distance = (int(first["phash"], 16) ^ int(second["phash"], 16)).bit_count()
        except ValueError:
            phash_distance = None

    pair_assessments = (
        db.query(ProvenanceAssessment)
        .filter(or_(
            and_(
                ProvenanceAssessment.evidence_a_id == evidence_a_id,
                ProvenanceAssessment.evidence_b_id == evidence_b_id,
            ),
            and_(
                ProvenanceAssessment.evidence_a_id == evidence_b_id,
                ProvenanceAssessment.evidence_b_id == evidence_a_id,
            ),
        ))
        .order_by(ProvenanceAssessment.created_at.desc(), ProvenanceAssessment.id.desc())
        .all()
    )
    return {
        "images": [first, second],
        "findings": {
            "sha256_identical": evidence_a.sha256 == evidence_b.sha256,
            "phash_hamming_distance": phash_distance,
            "dimensions_match": (
                [evidence_a.width, evidence_a.height] == [evidence_b.width, evidence_b.height]
                if evidence_a.width is not None and evidence_b.width is not None
                and evidence_a.height is not None and evidence_b.height is not None
                else None
            ),
            "file_size_match": evidence_a.file_size == evidence_b.file_size,
            "format_match": evidence_a.format == evidence_b.format,
        },
        "assessments": [_assessment_details(item) for item in pair_assessments],
        "limitations": [
            "SHA-256 equality establishes byte identity, not which image came first.",
            "pHash distance and image attributes do not establish originality or provenance.",
            "EXIF can be absent, altered, or copied; upload time is not source capture time.",
            "The original source file-system modification timestamp is unavailable from the stored upload.",
            "PIXELTRACE does not independently validate external source records or chain-of-custody documents.",
        ],
    }


@router.post("/assessments")
def record_provenance_assessment(
    payload: ProvenanceAssessmentRequest,
    db: Session = Depends(get_db),
):
    if payload.evidence_a_id == payload.evidence_b_id:
        raise HTTPException(400, "Choose two different evidence records")
    evidence_ids = {payload.evidence_a_id, payload.evidence_b_id}
    existing = db.query(EvidenceFile.id).filter(EvidenceFile.id.in_(evidence_ids)).all()
    if len(existing) != 2:
        raise HTTPException(404, "One or both evidence records were not found")

    source_reference = (payload.trusted_source_reference or "").strip()
    custody_notes = (payload.chain_of_custody_notes or "").strip()
    if (source_reference or custody_notes) and payload.source_evidence_id is None:
        raise HTTPException(400, "Select a documented source image for its source details")
    if payload.source_evidence_id is not None:
        if payload.source_evidence_id not in evidence_ids:
            raise HTTPException(400, "The documented source image must be one of the compared images")
        if not source_reference or not custody_notes:
            raise HTTPException(400, "A source reference and chain-of-custody notes are required")
    if payload.classification == "verified_provenance" and payload.source_evidence_id is None:
        raise HTTPException(400, "Verified Provenance requires a documented source image")

    assessment = ProvenanceAssessment(
        evidence_a_id=payload.evidence_a_id,
        evidence_b_id=payload.evidence_b_id,
        classification=payload.classification,
        investigator=payload.investigator.strip(),
        source_evidence_id=payload.source_evidence_id,
        trusted_source_reference=source_reference or None,
        chain_of_custody_notes=custody_notes or None,
        decision_notes=payload.decision_notes.strip(),
    )
    if not assessment.investigator or not assessment.decision_notes:
        raise HTTPException(400, "Investigator and decision notes are required")

    db.add(assessment)
    db.flush()
    db.add(AuditLog(
        action="original_copy_assessment_recorded",
        details=(
            f"Investigator {assessment.investigator} recorded {assessment.classification} "
            f"for evidence pair {sorted(evidence_ids)}; documented source "
            f"{assessment.source_evidence_id or 'not specified'}"
        ),
    ))
    db.commit()
    db.refresh(assessment)
    return _assessment_details(assessment)
