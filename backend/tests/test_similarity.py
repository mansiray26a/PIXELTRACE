from app.forensic.similarity_engine import classify_pair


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
