from pathlib import PurePosixPath

from fastapi import HTTPException, UploadFile

SUPPORTED_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}


def get_safe_upload_name(upload: UploadFile) -> tuple[str, str]:
    name = (upload.filename or "unknown").replace("\\", "/")
    safe_name = PurePosixPath(name).name
    suffix = PurePosixPath(safe_name).suffix.lower()
    if suffix not in SUPPORTED_SUFFIXES:
        raise HTTPException(400, f"Unsupported file type: {safe_name}")
    return safe_name, suffix
