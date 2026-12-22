from dataclasses import dataclass
from typing import Iterable

from app.forensic.perceptual_engine import hamming_distance, similarity_percent


@dataclass(frozen=True)
class Comparison:
    evidence_a_id: int
    evidence_b_id: int
    classification: str
    hamming_distance: int | None
    similarity_percent: float | None


def classify_pair(
    evidence_a_id: int,
    evidence_b_id: int,
    sha_a: str,
    sha_b: str,
    phash_a: str | None,
    phash_b: str | None,
    hash_size: int,
    threshold: int,
) -> Comparison:
    if sha_a == sha_b:
        distance = (
            hamming_distance(phash_a, phash_b)
            if phash_a and phash_b
            else None
        )
        return Comparison(evidence_a_id, evidence_b_id, "exact_duplicate", distance, 100.0)
    if not phash_a or not phash_b:
        return Comparison(evidence_a_id, evidence_b_id, "no_match", None, None)
    distance = hamming_distance(phash_a, phash_b)
    score = similarity_percent(phash_a, phash_b, hash_size)
    classification = "potential_near_duplicate" if distance <= threshold else "no_match"
    return Comparison(evidence_a_id, evidence_b_id, classification, distance, score)
