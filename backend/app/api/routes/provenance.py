import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from PIL import ExifTags
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.forensic.perceptual_engine import hamming_distance, similarity_percent
from app.models.models import AuditLog, EvidenceFile, ProvenanceAssessment
from app.services.evidence_lifecycle import synchronize_evidence_storage
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/provenance", tags=["Original vs Copy"])


class ProvenanceAssessmentRequest(BaseModel):
    evidence_a_id: int = Field(gt=0)
    evidence_b_id: int = Field(gt=0)
    classification: Literal[
        "verified_provenance",
        "likely_derivative",
        "undetermined",
        "likely_original_source",
        "likely_derived_copy",
        "insufficient_evidence",
    ]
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

    encoding_status = "unavailable"
    encoding_values = {}
    if evidence.encoding_json:
        try:
            raw_encoding = json.loads(evidence.encoding_json)
            if not isinstance(raw_encoding, dict):
                raise ValueError("Encoding metadata must be an object")
            encoding_values = raw_encoding
            encoding_status = "available"
        except (json.JSONDecodeError, TypeError, ValueError):
            encoding_status = "invalid"

    storage_timestamps = {
        "creation": None,
        "modification": None,
    }
    storage_timestamp_status = "unavailable"
    if evidence.storage_status == "active":
        try:
            stat = Path(evidence.stored_path).stat()
        except OSError:
            storage_timestamp_status = "unavailable"
        else:
            created_timestamp = getattr(stat, "st_birthtime", None)
            if created_timestamp is None and os.name == "nt":
                created_timestamp = stat.st_ctime
            storage_timestamp_status = "available"
            storage_timestamps = {
                "creation": (
                    as_utc(datetime.fromtimestamp(created_timestamp, tz=timezone.utc))
                    if created_timestamp is not None
                    else None
                ),
                "modification": as_utc(datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc)),
            }

    return {
        "id": evidence.id,
        "original_name": evidence.original_name,
        "sha256": evidence.sha256,
        "phash": evidence.hash_record.phash if evidence.hash_record else None,
        "format": evidence.format,
        "file_size": evidence.file_size,
        "width": evidence.width,
        "height": evidence.height,
        "storage_status": evidence.storage_status,
        "uploaded_at": as_utc(evidence.created_at),
        "stored_payload_timestamps": storage_timestamps,
        "stored_payload_timestamp_status": storage_timestamp_status,
        "stored_payload_timestamp_warning": (
            "These timestamps describe the server-side stored copy, not the source image's original file-system chronology."
        ),
        "camera": {
            "make": exif_values.get("Make"),
            "model": exif_values.get("Model"),
        },
        "software_signature": exif_values.get("Software"),
        "exif_status": exif_status,
        "exif": exif_values,
        "encoding_status": encoding_status,
        "encoding": encoding_values,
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


def _exif_datetime(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y:%m:%d %H:%M:%S")
    except ValueError:
        return None


def _conclusion_details(
    evidence_a: EvidenceFile,
    evidence_b: EvidenceFile,
    image_a: dict,
    image_b: dict,
    findings: dict,
    assessments: list[ProvenanceAssessment],
) -> dict:
    exact_duplicate = evidence_a.sha256 == evidence_b.sha256
    technical_evidence = [
        "SHA-256 hashes match exactly; the stored file contents are byte-identical."
        if exact_duplicate
        else "SHA-256 hashes differ; the stored file contents are not byte-identical.",
    ]
    if findings["phash_hamming_distance"] is not None:
        technical_evidence.append(
            f"pHash Hamming distance is {findings['phash_hamming_distance']} "
            f"(similarity indicator {findings['phash_similarity_percent']}%)."
        )
    if findings["dimensions_match"] is not None:
        technical_evidence.append(
            "Image dimensions match." if findings["dimensions_match"]
            else "Image dimensions differ; this may reflect resizing or another transformation."
        )
    if not findings["file_size_match"]:
        technical_evidence.append("File sizes differ; size alone does not establish source direction.")
    if not findings["format_match"]:
        technical_evidence.append("Image formats differ; format conversion alone does not establish source direction.")
    if findings["jpeg_quantization_tables_match"] is not None:
        technical_evidence.append(
            "JPEG quantization table fingerprints match."
            if findings["jpeg_quantization_tables_match"]
            else "JPEG quantization table fingerprints differ; this indicates encoding differences, not source direction."
        )

    transformation_indicators = []
    if findings["dimensions_match"] is False:
        transformation_indicators.append("dimensions differ")
    if not findings["file_size_match"]:
        transformation_indicators.append("file sizes differ")
    if not findings["format_match"]:
        transformation_indicators.append("file formats differ")
    if findings["jpeg_quantization_tables_match"] is False:
        transformation_indicators.append("JPEG quantization tables differ")

    latest = assessments[0] if assessments else None
    investigator_mapping = {
        "verified_provenance": "likely_original_source",
        "likely_original_source": "likely_original_source",
        "likely_derivative": "likely_derived_copy",
        "likely_derived_copy": "likely_derived_copy",
        "undetermined": "insufficient_evidence",
        "insufficient_evidence": "insufficient_evidence",
    }
    investigator_classification = (
        investigator_mapping.get(latest.classification, "insufficient_evidence")
        if latest
        else None
    )
    source_id = latest.source_evidence_id if latest else None
    candidate_original_id = None
    candidate_copy_id = None
    if source_id and investigator_classification == "likely_original_source":
        candidate_original_id = source_id
    elif source_id and investigator_classification == "likely_derived_copy":
        candidate_original_id = source_id
        candidate_copy_id = evidence_b.id if source_id == evidence_a.id else evidence_a.id

    contradictory_evidence = []
    source_image = next(
        (image for image in (image_a, image_b) if image["id"] == source_id),
        None,
    )
    other_image = next(
        (image for image in (image_a, image_b) if image["id"] != source_id),
        None,
    )
    source_exif = _exif_datetime(
        source_image["exif_timestamps"].get("capture") if source_image else None
    )
    other_exif = _exif_datetime(
        other_image["exif_timestamps"].get("capture") if other_image else None
    )
    if source_exif and other_exif and source_exif > other_exif:
        contradictory_evidence.append(
            "The investigator-designated source has a later EXIF capture time than the paired image. "
            "EXIF clocks and values are not independently validated and this is not decisive."
        )
    source_designations = {
        item.source_evidence_id
        for item in assessments
        if item.source_evidence_id is not None
    }
    if len(source_designations) > 1:
        contradictory_evidence.append(
            "Recorded assessments designate different source images for this pair."
        )

    missing_information = []
    for image in (image_a, image_b):
        if image["exif_status"] != "present":
            missing_information.append(
                f"{image['original_name']}: EXIF metadata is {image['exif_status']}."
            )
        if not image["camera"]["make"] and not image["camera"]["model"]:
            missing_information.append(f"{image['original_name']}: camera make/model are unavailable.")
        if not image["software_signature"]:
            missing_information.append(f"{image['original_name']}: no editing-software signature is available.")
        if image["encoding_status"] != "available" or not image["encoding"].get("encoding_characteristics_available"):
            missing_information.append(
                f"{image['original_name']}: useful compression/encoding indicators are unavailable."
            )
    if not latest or not latest.trusted_source_reference:
        missing_information.append("No investigator-supplied trusted source record is available.")
    else:
        missing_information.append(
            "The supplied external source reference has not been independently verified by PIXELTRACE."
        )
    if not latest or not latest.chain_of_custody_notes:
        missing_information.append("No documented chain-of-custody information is available.")
    missing_information.append(
        "Original source file-system creation/modification timestamps are unavailable from stored uploads."
    )

    automated_classification = "exact_duplicate" if exact_duplicate else "insufficient_evidence"
    automated_label = "Exact Duplicate" if exact_duplicate else "Originality Undetermined — Insufficient Evidence"
    confidence = {
        "level": "high for byte identity only" if exact_duplicate else "not scored",
        "explanation": (
            "SHA-256 equality supports byte identity. It does not show which record came first or establish authorship."
            if exact_duplicate
            else "No calibrated or independently validated evidence supports a directional confidence score. "
            "Similarity, metadata, compression, and dimensions are not originality probabilities."
        ),
    }
    investigator_conclusion = None
    if latest:
        investigator_conclusion = {
            "classification": investigator_classification,
            "recorded_classification": latest.classification,
            "source_evidence_id": source_id,
            "candidate_original_evidence_id": candidate_original_id,
            "candidate_copy_evidence_id": candidate_copy_id,
            "investigator": latest.investigator,
            "decision_notes": latest.decision_notes,
            "trusted_source_reference": latest.trusted_source_reference,
            "chain_of_custody_notes": latest.chain_of_custody_notes,
            "confidence": "Investigator-entered; not independently verified or numerically scored.",
        }

    return {
        "automated": {
            "classification": automated_classification,
            "label": automated_label,
            "candidate_original_evidence_id": None,
            "candidate_copy_evidence_id": None,
            "confidence": confidence,
        },
        "investigator": investigator_conclusion,
        "supporting_technical_evidence": technical_evidence,
        "contradictory_evidence": contradictory_evidence,
        "missing_information": list(dict.fromkeys(missing_information)),
        "transformation_indicators": transformation_indicators,
        "uncertainty": (
            "The automated engine only identifies exact byte identity. For non-identical files, "
            "originality remains undetermined until an investigator evaluates reliable provenance. "
            "A copy is not evidence that an image is fake."
        ),
    }


@router.get("/compare/{evidence_a_id}/{evidence_b_id}")
def compare_provenance(
    evidence_a_id: int,
    evidence_b_id: int,
    db: Session = Depends(get_db),
):
    if evidence_a_id == evidence_b_id:
        raise HTTPException(400, "Choose two different evidence records")
    synchronize_evidence_storage(db)
    evidence_a = db.get(EvidenceFile, evidence_a_id)
    evidence_b = db.get(EvidenceFile, evidence_b_id)
    if not evidence_a or not evidence_b:
        raise HTTPException(404, "One or both evidence records were not found")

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
    first = _image_details(evidence_a)
    second = _image_details(evidence_b)
    for image in (first, second):
        image["provenance"] = [
            {
                "classification": item.classification,
                "investigator": item.investigator,
                "trusted_source_reference": item.trusted_source_reference,
                "chain_of_custody_notes": item.chain_of_custody_notes,
                "decision_notes": item.decision_notes,
                "created_at": as_utc(item.created_at),
            }
            for item in pair_assessments
            if item.source_evidence_id == image["id"]
        ]

    phash_distance = None
    phash_similarity = None
    if first["phash"] and second["phash"] and len(first["phash"]) == len(second["phash"]):
        try:
            first_hash_size = evidence_a.hash_record.hash_size if evidence_a.hash_record else None
            second_hash_size = evidence_b.hash_record.hash_size if evidence_b.hash_record else None
            if first_hash_size and first_hash_size == second_hash_size:
                phash_distance = hamming_distance(first["phash"], second["phash"])
                phash_similarity = similarity_percent(
                    first["phash"],
                    second["phash"],
                    first_hash_size,
                )
        except ValueError:
            phash_distance = None
            phash_similarity = None
    quantization_a = first["encoding"].get("jpeg_quantization_table_fingerprints") or {}
    quantization_b = second["encoding"].get("jpeg_quantization_table_fingerprints") or {}
    quantization_match = (
        quantization_a == quantization_b
        if quantization_a and quantization_b
        else None
    )
    findings = {
        "sha256_identical": evidence_a.sha256 == evidence_b.sha256,
        "phash_hamming_distance": phash_distance,
        "phash_similarity_percent": phash_similarity,
        "dimensions_match": (
            [evidence_a.width, evidence_a.height] == [evidence_b.width, evidence_b.height]
            if evidence_a.width is not None and evidence_b.width is not None
            and evidence_a.height is not None and evidence_b.height is not None
            else None
        ),
        "file_size_match": evidence_a.file_size == evidence_b.file_size,
        "format_match": evidence_a.format == evidence_b.format,
        "camera_match": (
            first["camera"] == second["camera"]
            if all(first["camera"].values()) and all(second["camera"].values())
            else None
        ),
        "software_signature_match": (
            first["software_signature"] == second["software_signature"]
            if first["software_signature"] and second["software_signature"]
            else None
        ),
        "jpeg_quantization_tables_match": quantization_match,
    }
    conclusion = _conclusion_details(
        evidence_a,
        evidence_b,
        first,
        second,
        findings,
        pair_assessments,
    )
    return {
        "images": [first, second],
        "findings": findings,
        "conclusion": conclusion,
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
    if payload.classification in {
        "verified_provenance",
        "likely_original_source",
        "likely_derived_copy",
    } and payload.source_evidence_id is None:
        raise HTTPException(400, "A source image must be documented for this directional conclusion")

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
