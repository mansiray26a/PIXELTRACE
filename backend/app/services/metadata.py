import hashlib
import json
import warnings
from pathlib import Path
from typing import Any

from PIL import Image


def _encoding_characteristics(image: Image.Image) -> dict[str, Any]:
    quantization_tables = getattr(image, "quantization", None) or {}
    table_fingerprints = {
        str(table_id): hashlib.sha256(
            json.dumps(values, separators=(",", ":")).encode("ascii")
        ).hexdigest()
        for table_id, values in sorted(quantization_tables.items())
    }
    image_info = image.info
    format_name = image.format or "unknown"
    return {
        "format": format_name,
        "color_mode": image.mode,
        "progressive": bool(image_info.get("progressive") or image_info.get("progression")),
        "icc_profile_present": bool(image_info.get("icc_profile")),
        "dpi": image_info.get("dpi"),
        "jpeg_quantization_table_fingerprints": table_fingerprints,
        "encoding_characteristics_available": bool(
            table_fingerprints or "interlace" in image_info or "progressive" in image_info
        ),
        "original_encoder_settings_recoverable": False,
    }


def extract_image_metadata(file_path: str | Path) -> dict[str, Any]:
    path = Path(file_path)
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(path) as image:
            image.verify()
        with Image.open(path) as image:
            exif = image.getexif()
            exif_sections = {
                "": dict(exif.items()),
                "Exif": exif.get_ifd(0x8769),
                "GPS": exif.get_ifd(0x8825),
            }
            exif_items = {
                f"{section}:{tag}" if section else str(tag): str(value)
                for section, tags in exif_sections.items()
                for tag, value in tags.items()
            }
            encoding = _encoding_characteristics(image)
            return {
                "format": image.format,
                "width": image.width,
                "height": image.height,
                "exif_json": json.dumps(
                    exif_items,
                    ensure_ascii=True,
                    default=str,
                ) if exif_items else None,
                "encoding_json": json.dumps(encoding, ensure_ascii=True, default=str),
                "file_size": path.stat().st_size,
            }

