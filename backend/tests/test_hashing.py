from pathlib import Path

from app.forensic.sha256_engine import calculate_sha256


def test_hash_changes_when_contents_change(tmp_path: Path):
    evidence = tmp_path / "evidence.bin"
    evidence.write_bytes(b"original")
    original_hash = calculate_sha256(evidence)
    evidence.write_bytes(b"modified")
    assert calculate_sha256(evidence) != original_hash
