from pathlib import Path
import warnings

from PIL import Image, ImageOps
import imagehash


def generate_phash(file_path: str | Path, hash_size: int = 8) -> str:
    if hash_size < 2:
        raise ValueError("hash_size must be at least 2")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(file_path) as image:
            image.verify()
        with Image.open(file_path) as image:
            prepared = ImageOps.exif_transpose(image).convert("L")
            phash = imagehash.phash(prepared, hash_size=hash_size)
        return str(phash)


def hamming_distance(hash_a: str, hash_b: str) -> int:
    if not hash_a or not hash_b:
        raise ValueError("Both perceptual hashes are required")
    if len(hash_a) != len(hash_b):
        raise ValueError("Perceptual hashes must have the same length")
    try:
        left = int(hash_a, 16)
        right = int(hash_b, 16)
    except ValueError as exc:
        raise ValueError("Perceptual hashes must be hexadecimal strings") from exc
    return (left ^ right).bit_count()


def similarity_percent(hash_a: str, hash_b: str, hash_size: int) -> float:
    if hash_size < 1:
        raise ValueError("hash_size must be positive")
    expected_hex_length = (hash_size * hash_size + 3) // 4
    if len(hash_a) != expected_hex_length or len(hash_b) != expected_hex_length:
        raise ValueError("Hash length does not match hash_size")
    distance = hamming_distance(hash_a, hash_b)
    hash_length = hash_size * hash_size
    return round((1 - distance / hash_length) * 100, 2)

