from dataclasses import dataclass

from app.forensic.similarity_engine import classify_pair
from app.services.comparison import compare_evidence_pairs


@dataclass
class Evidence:
    id: int
    sha256: str


def test_near_match_uses_hamming_threshold():
    result = classify_pair(
        1, 2, "a" * 64, "b" * 64,
        "0000000000000000", "0000000000000001", 8, 1,
    )
    assert result.classification == "potential_near_duplicate"
    assert result.hamming_distance == 1
    assert result.similarity_percent == 98.44


def test_distance_over_threshold_is_not_match():
    result = classify_pair(
        1, 2, "a" * 64, "b" * 64,
        "0000000000000000", "ffffffffffffffff", 8, 10,
    )
    assert result.classification == "no_match"


def test_pair_search_returns_only_matches_within_perceptual_threshold():
    evidence = [
        Evidence(1, "a" * 64),
        Evidence(2, "b" * 64),
        Evidence(3, "c" * 64),
        Evidence(4, "a" * 64),
    ]
    comparisons = compare_evidence_pairs(
        evidence,
        {1: "0", 2: "1", 3: "f"},
        hash_size=2,
        threshold=1,
    )
    assert [
        (item.evidence_a_id, item.evidence_b_id, item.classification)
        for item in comparisons
    ] == [
        (1, 2, "potential_near_duplicate"),
        (1, 4, "exact_duplicate"),
    ]
    assert comparisons[1].hamming_distance is None
