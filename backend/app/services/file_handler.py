from pathlib import PurePosixPath

from fastapi import UploadFile


def get_safe_upload_name(upload: UploadFile) -> tuple[str, str]:
    name = (upload.filename or "unknown").replace("\\", "/")
    safe_name = "".join(
        character
        for character in PurePosixPath(name).name
        if character.isprintable()
    ).strip()[:255]
    if safe_name in {"", ".", ".."}:
        safe_name = "unknown"
    suffix = PurePosixPath(safe_name).suffix.lower()
    return safe_name, suffix
