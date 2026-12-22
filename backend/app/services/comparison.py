from collections import defaultdict
from collections.abc import Iterable
from typing import Protocol

from app.forensic.perceptual_engine import hamming_distance
from app.forensic.similarity_engine import Comparison, classify_pair


class EvidenceWithHashes(Protocol):
    id: int
    sha256: str


class _BKNode:
    def __init__(self, value: str, evidence_id: int):
        self.value = value
        self.evidence_ids = [evidence_id]
        self.children: dict[int, _BKNode] = {}


class _BKTree:
    def __init__(self):
        self.root: _BKNode | None = None

    def add(self, value: str, evidence_id: int) -> None:
        if self.root is None:
            self.root = _BKNode(value, evidence_id)
            return
        node = self.root
        while True:
            distance = hamming_distance(value, node.value)
            if distance == 0:
                node.evidence_ids.append(evidence_id)
                return
            child = node.children.get(distance)
            if child is None:
                node.children[distance] = _BKNode(value, evidence_id)
                return
            node = child

    def within_distance(self, value: str, threshold: int) -> list[int]:
        if self.root is None:
            return []
        matches = []
        pending = [self.root]
        while pending:
            node = pending.pop()
            distance = hamming_distance(value, node.value)
            if distance <= threshold:
                matches.extend(node.evidence_ids)
            lower = distance - threshold
            upper = distance + threshold
            pending.extend(
                child
                for edge_distance, child in node.children.items()
                if lower <= edge_distance <= upper
            )
        return matches


def compare_evidence_pairs(
    evidence: Iterable[EvidenceWithHashes],
    phashes: dict[int, str],
    hash_size: int,
    threshold: int,
) -> list[Comparison]:
    items = sorted(evidence, key=lambda item: item.id)
    evidence_by_id = {item.id: item for item in items}
    pairs: dict[tuple[int, int], Comparison] = {}

    exact_groups: dict[str, list[int]] = defaultdict(list)
    for item in items:
        exact_groups[item.sha256].append(item.id)
    for group in exact_groups.values():
        for index, first_id in enumerate(group):
            for second_id in group[index + 1:]:
                first = evidence_by_id[first_id]
                second = evidence_by_id[second_id]
                pairs[(first_id, second_id)] = classify_pair(
                    first_id,
                    second_id,
                    first.sha256,
                    second.sha256,
                    phashes.get(first_id),
                    phashes.get(second_id),
                    hash_size,
                    threshold,
                )

    tree = _BKTree()
    for item in items:
        item_phash = phashes.get(item.id)
        if not item_phash:
            continue
        for peer_id in tree.within_distance(item_phash, threshold):
            pair = (min(peer_id, item.id), max(peer_id, item.id))
            if pair in pairs:
                continue
            peer = evidence_by_id[peer_id]
            comparison = classify_pair(
                peer.id,
                item.id,
                peer.sha256,
                item.sha256,
                phashes.get(peer.id),
                item_phash,
                hash_size,
                threshold,
            )
            if comparison.classification != "no_match":
                pairs[pair] = comparison
        tree.add(item_phash, item.id)

    return [pairs[pair] for pair in sorted(pairs)]

