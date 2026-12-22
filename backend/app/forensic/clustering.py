from collections.abc import Iterable


def cluster_pairwise_matches(
    evidence_ids: Iterable[int],
    matching_pairs: Iterable[tuple[int, int]],
) -> list[list[int]]:
    """Build conservative groups only when every pair within a group matches."""
    ids = sorted(set(evidence_ids))
    matches = {frozenset(pair) for pair in matching_pairs}
    clusters: list[list[int]] = []

    for evidence_id in ids:
        placed = False
        for cluster in clusters:
            if all(frozenset((evidence_id, member)) in matches for member in cluster):
                cluster.append(evidence_id)
                placed = True
                break
        if not placed:
            clusters.append([evidence_id])
    return [cluster for cluster in clusters if len(cluster) > 1]

