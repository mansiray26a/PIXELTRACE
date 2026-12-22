import json
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps


def extract_image_metadata(file_path: str | Path) -> dict[str, Any]:
    path = Path(file_path)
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
        return {
            "format": image.format,
            "width": image.width,
            "height": image.height,
            "exif_json": json.dumps(
                exif_items,
                ensure_ascii=True,
                default=str,
            ) if exif_items else None,
            "file_size": path.stat().st_size,
        }

