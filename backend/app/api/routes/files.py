import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import Actor, require_admin
from app.database.db import get_db
from app.forensic.perceptual_engine import generate_phash
from app.forensic.sha256_engine import calculate_sha256
from app.models.models import AuditLog, EvidenceFile, HistoryEntry, ImageHashRecord
from app.services.evidence_lifecycle import (
    record_permanent_deletion,
    record_upload,
    synchronize_evidence_storage,
)
from app.services.file_handler import get_safe_upload_name
from app.services.metadata import extract_image_metadata
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/files", tags=["Evidence Files"])
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP", "BMP", "TIFF"}
FORMAT_MIME_TYPES = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
    "BMP": "image/bmp",
    "TIFF": "image/tiff",
}


class PermanentDeleteRequest(BaseModel):
    evidence_ids: list[int] = Field(min_length=1, max_length=500)
    confirm_permanent_deletion: bool = False


def _discard(paths: list[Path]) -> None:
    for path in paths:
        path.unlink(missing_ok=True)


@router.post("/upload")
async def upload_files(files: list[UploadFile] = File(...), db: Session = Depends(get_db)):
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    if not files:
        raise HTTPException(400, "Select at least one image")
    saved_paths: list[Path] = []
    uploaded: list[EvidenceFile] = []
    try:
        for incoming in files:
            original_name, suffix = get_safe_upload_name(incoming)

            stored_name = f"{uuid.uuid4().hex}{suffix}"
            stored_path = settings.upload_path / stored_name
            saved_paths.append(stored_path)
            size = 0
            with stored_path.open("wb") as destination:
                while chunk := await incoming.read(1024 * 1024):
                    size += len(chunk)
                    if size > settings.max_upload_size_mb * 1024 * 1024:
                        raise HTTPException(413, f"{original_name} exceeds the upload size limit")
                    destination.write(chunk)

            metadata = extract_image_metadata(stored_path)
            if metadata["format"] not in ALLOWED_FORMATS:
                raise HTTPException(400, f"Unsupported image content: {original_name}")
            sha256 = calculate_sha256(stored_path)
            phash = generate_phash(stored_path, settings.phash_size)
            evidence = EvidenceFile(
                original_name=original_name,
                stored_name=stored_name,
                stored_path=str(stored_path),
                mime_type=incoming.content_type or "application/octet-stream",
                file_size=size,
                sha256=sha256,
                format=metadata["format"],
                width=metadata["width"],
                height=metadata["height"],
                exif_json=metadata["exif_json"],
                encoding_json=metadata["encoding_json"],
            )
            db.add(evidence)
            db.flush()
            db.add(ImageHashRecord(evidence_id=evidence.id, phash=phash, hash_size=settings.phash_size))
            db.add(HistoryEntry(evidence_id=evidence.id))
            record_upload(db, evidence)
            db.add(AuditLog(
                action="file_uploaded",
                details=f"Evidence {evidence.id} ({original_name}) SHA-256 {sha256}",
            ))
            uploaded.append(evidence)
        db.commit()
    except HTTPException:
        db.rollback()
        _discard(saved_paths)
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        db.rollback()
        _discard(saved_paths)
        raise HTTPException(400, "Invalid or malformed image content") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        _discard(saved_paths)
        raise HTTPException(500, "Could not record uploaded evidence") from exc

    return {
        "uploaded": len(uploaded),
        "files": [
            {
                "id": item.id,
                "original_name": item.original_name,
                "file_size": item.file_size,
                "format": item.format,
                "sha256": item.sha256,
            }
            for item in uploaded
        ],
    }


@router.get("")
def list_files(
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    synchronize_evidence_storage(db)
    query = db.query(EvidenceFile)
    if not include_inactive:
        query = query.filter(EvidenceFile.storage_status == "active")
    evidence_items = query.order_by(EvidenceFile.created_at.desc()).all()
    return [
        {
            "id": item.id,
            "original_name": item.original_name,
            "stored_name": item.stored_name,
            "mime_type": item.mime_type,
            "file_size": item.file_size,
            "sha256": item.sha256,
            "format": item.format,
            "width": item.width,
            "height": item.height,
            "exif_json": item.exif_json,
            "encoding_json": item.encoding_json,
            "created_at": as_utc(item.created_at),
            "storage_status": item.storage_status,
            "deleted_at": as_utc(item.deleted_at),
            "phash": item.hash_record.phash if item.hash_record else None,
        }
        for item in evidence_items
    ]


@router.delete("/permanent")
def permanently_delete_evidence(
    payload: PermanentDeleteRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_permanent_deletion:
        raise HTTPException(400, "Explicit permanent-deletion confirmation is required")
    evidence_ids = sorted(set(payload.evidence_ids))
    if len(evidence_ids) != len(payload.evidence_ids):
        raise HTTPException(400, "evidence_ids cannot contain duplicates")

    synchronize_evidence_storage(db)
    evidence_items = (
        db.query(EvidenceFile)
        .filter(EvidenceFile.id.in_(evidence_ids))
        .all()
    )
    if len(evidence_items) != len(evidence_ids):
        raise HTTPException(404, "One or more evidence records were not found")
    if any(item.storage_status != "active" for item in evidence_items):
        raise HTTPException(
            409,
            "Only active evidence with an available payload can be permanently deleted",
        )

    paths = {}
    for item in evidence_items:
        path = Path(item.stored_path)
        try:
            path.resolve().relative_to(settings.upload_path.resolve())
        except ValueError as exc:
            item.storage_status = "inconsistent"
            db.add(AuditLog(
                action="evidence_storage_inconsistent",
                details=(
                    f"Evidence {item.id} payload path is outside the configured upload directory; "
                    f"administrator={actor.username}"
                ),
            ))
            db.commit()
            raise HTTPException(409, f"Evidence {item.id} has an unsafe stored path") from exc
        if not path.is_file():
            item.storage_status = "inconsistent"
            db.add(AuditLog(
                action="evidence_storage_missing",
                details=(
                    f"Evidence {item.id} payload disappeared before permanent deletion; "
                    f"metadata and hashes were retained; administrator={actor.username}"
                ),
            ))
            db.commit()
            raise HTTPException(409, f"Evidence {item.id} payload is missing")
        try:
            current_sha256 = calculate_sha256(path)
        except OSError as exc:
            raise HTTPException(409, f"Evidence {item.id} payload could not be verified") from exc
        if current_sha256 != item.sha256:
            item.storage_status = "inconsistent"
            db.add(AuditLog(
                action="evidence_storage_hash_mismatch",
                details=(
                    f"Evidence {item.id} payload did not match its retained SHA-256; "
                    f"deletion was refused; administrator={actor.username}"
                ),
            ))
            db.commit()
            raise HTTPException(409, f"Evidence {item.id} payload does not match its recorded SHA-256")
        paths[item.id] = path

    for item in evidence_items:
        item.storage_status = "deletion_pending"
    db.add(AuditLog(
        action="evidence_permanent_deletion_requested",
        details=(
            f"Explicitly confirmed permanent payload deletion requested for evidence {evidence_ids}; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()

    deleted_ids = set()
    failed = []
    for item in evidence_items:
        try:
            paths[item.id].unlink()
            deleted_ids.add(item.id)
        except FileNotFoundError:
            failed.append({"id": item.id, "reason": "Payload disappeared before deletion completed"})
        except OSError:
            failed.append({"id": item.id, "reason": "Payload could not be deleted"})

    deleted_at = datetime.now(timezone.utc)
    for item in evidence_items:
        if item.id in deleted_ids:
            item.storage_status = "deleted"
            item.deleted_at = deleted_at
            record_permanent_deletion(db, item)
            db.add(AuditLog(
                action="evidence_permanently_deleted",
                details=(
                    f"Evidence {item.id} payload was permanently deleted; metadata, SHA-256, pHash, "
                    f"and analysis history were retained; administrator={actor.username}"
                ),
            ))
        else:
            item.storage_status = "active" if paths[item.id].is_file() else "inconsistent"
            db.add(AuditLog(
                action="evidence_permanent_deletion_failed",
                details=(
                    f"Permanent payload deletion failed for evidence {item.id}; "
                    f"retained status is {item.storage_status}; administrator={actor.username}"
                ),
            ))
    db.commit()

    result = {
        "deleted": len(deleted_ids),
        "failed": failed,
        "evidence_records_preserved": True,
        "sha256_records_preserved": True,
    }
    if failed:
        return JSONResponse(status_code=207, content=result)
    return result


@router.get("/{file_id}/image")
def get_file_image(file_id: int, db: Session = Depends(get_db)):
    synchronize_evidence_storage(db)
    item = db.get(EvidenceFile, file_id)
    if not item:
        raise HTTPException(404, "Evidence file not found")
    if item.storage_status != "active":
        raise HTTPException(404, "Evidence image is not available in the active workspace")
    file_path = Path(item.stored_path)
    if not file_path.is_file():
        raise HTTPException(404, "Stored evidence image is unavailable")
    return FileResponse(
        file_path,
        media_type=FORMAT_MIME_TYPES.get(item.format, "application/octet-stream"),
        filename=item.original_name,
        content_disposition_type="inline",
    )


@router.get("/{file_id}")
def get_file(file_id: int, db: Session = Depends(get_db)):
    item = db.get(EvidenceFile, file_id)
    if not item:
        raise HTTPException(404, "Evidence file not found")
    return {
        "id": item.id,
        "original_name": item.original_name,
        "stored_name": item.stored_name,
        "mime_type": item.mime_type,
        "file_size": item.file_size,
        "sha256": item.sha256,
        "format": item.format,
        "width": item.width,
        "height": item.height,
        "exif_json": item.exif_json,
        "encoding_json": item.encoding_json,
        "created_at": as_utc(item.created_at),
        "storage_status": item.storage_status,
        "deleted_at": as_utc(item.deleted_at),
        "phash": item.hash_record.phash if item.hash_record else None,
    }
