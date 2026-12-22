from collections.abc import Iterable
from typing import Protocol

from app.forensic.similarity_engine import Comparison, classify_pair


class EvidenceWithHashes(Protocol):
    id: int
    sha256: str


def compare_evidence_pairs(
    evidence: Iterable[EvidenceWithHashes],
    phashes: dict[int, str],
    hash_size: int,
    threshold: int,
) -> list[Comparison]:
    items = list(evidence)
    comparisons = []
    for index, first in enumerate(items):
        for second in items[index + 1:]:
            comparison = classify_pair(
                first.id,
                second.id,
                first.sha256,
                second.sha256,
                phashes.get(first.id),
                phashes.get(second.id),
                hash_size,
                threshold,
            )
            comparisons.append(comparison)
    return comparisons

