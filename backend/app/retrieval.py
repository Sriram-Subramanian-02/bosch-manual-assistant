def reciprocal_rank_fusion(ranked_lists, limit, k=60):
    """Fuse point rankings, counting each point at most once per query.

    Ranks start at one. Ties retain first-seen order, so the original query's
    ranking wins ties when it is the first list. Vector scores are not mixed.
    """
    scores, points = {}, {}
    for hits in ranked_lists:
        seen = set()
        for rank, hit in enumerate(hits, start=1):
            if hit.id in seen:
                continue
            seen.add(hit.id)
            points.setdefault(hit.id, hit)
            scores[hit.id] = scores.get(hit.id, 0.0) + 1.0 / (k + rank)
    ordered = sorted(points, key=lambda ident: scores[ident], reverse=True)
    return [points[ident] for ident in ordered[:limit]]
