from app.forensic.clustering import cluster_pairwise_matches


def test_cluster_does_not_infer_similarity_transitively():
    clusters = cluster_pairwise_matches(
        [1, 2, 3],
        [(1, 2), (2, 3)],
    )
    assert clusters == [[1, 2]]


def test_cluster_keeps_fully_matching_pair():
    assert cluster_pairwise_matches([1, 2, 3], [(2, 1)]) == [[1, 2]]
