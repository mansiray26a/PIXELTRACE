from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

from app.forensic.perceptual_engine import generate_phash, hamming_distance, similarity_percent
from app.forensic.sha256_engine import calculate_sha256
from app.forensic.similarity_engine import classify_pair


def test_sha256_same_content_different_names():
    with TemporaryDirectory() as directory:
        first = Path(directory) / "first.bin"
        second = Path(directory) / "different.bin"
        first.write_bytes(b"same evidence")
        second.write_bytes(b"same evidence")
        assert calculate_sha256(first) == calculate_sha256(second)


def test_phash_and_similarity_for_resized_image():
    with TemporaryDirectory() as directory:
        first = Path(directory) / "first.png"
        resized = Path(directory) / "resized.png"
        Image.new("RGB", (100, 100), (50, 80, 120)).save(first)
        Image.new("RGB", (100, 100), (50, 80, 120)).resize((50, 50)).resize((100, 100)).save(resized)
        hash_a = generate_phash(first, 8)
        hash_b = generate_phash(resized, 8)
        distance = hamming_distance(hash_a, hash_b)
        assert distance <= 10
        assert 75 <= similarity_percent(hash_a, hash_b, 8) <= 100


def test_exact_duplicate_classification():
    result = classify_pair(1, 2, "A" * 64, "A" * 64, None, None, 8, 10)
    assert result.classification == "exact_duplicate"
