"""Isolated Strazce/Shield algorithmic ideas, with no MayorDesk or external database.

Triage groups classifications but does not infer sentiment, rank people or build profiles.
Velocity looks at timestamped comments and normalized repeated narratives.
"""
from __future__ import annotations

import re
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

TIER = {
    "criticism": "green",
    "rude_political": "yellow",
    "false_or_repeated_claim": "yellow",
    "spam": "yellow",
    "personal_insult": "yellow",
    "threat": "red",
    "private_info": "red",
}
TIER_LABEL = {
    "green": "Legitimate criticism — answer with facts",
    "yellow": "Misinformation / rudeness — add verified context",
    "red": "Potentially unlawful — preserve evidence for human review",
}


@dataclass(frozen=True)
class Comment:
    id: int
    text: str
    author_name: str
    created_at: datetime
    permalink: str | None = None


@dataclass(frozen=True)
class Classification:
    category: str
    reason: str
    urgent: bool = False


def tier_of(category: str | None) -> str:
    return TIER.get(category or "", "green")


def triage(pairs: list[tuple[Comment, Classification | None]]) -> dict:
    out = {"green": [], "yellow": [], "red": []}
    for comment, classification in pairs:
        if classification is None:
            continue
        out[tier_of(classification.category)].append({
            "comment_id": f"DEMO-{comment.id}",
            "text": comment.text,
            "author": comment.author_name,
            "at": comment.created_at.isoformat(),
            "category": classification.category,
            "reason": classification.reason,
            "permalink": comment.permalink,
            "urgent": classification.urgent,
        })
    for tier in out:
        out[tier].sort(key=lambda item: item["at"], reverse=True)
    return {"counts": {tier: len(items) for tier, items in out.items()},
            "labels": TIER_LABEL, "items": out}


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", (text or "").lower())).strip()


def velocity(pairs: list[tuple[Comment, Classification | None]], bucket_minutes: int = 15) -> dict:
    """A spike has at least five comments and exceeds mean + 2 SD of other buckets.
    Repetition means an identical normalized text of 25+ chars from 3+ distinct authors.
    """
    times = []
    texts = defaultdict(set)
    for comment, _ in pairs:
        at = comment.created_at
        if at.tzinfo is None:
            at = at.replace(tzinfo=timezone.utc)
        times.append(at)
        normalized = normalize_text(comment.text)
        if len(normalized) >= 25:
            texts[normalized].add(comment.author_name or str(comment.id))
    if not times:
        return {"buckets": [], "spikes": [], "copy_paste": [], "alert": False}
    step = timedelta(minutes=bucket_minutes)
    first = min(times)
    counts = Counter(int((at - first) / step) for at in times)
    buckets = [{"start": (first + i * step).isoformat(), "count": counts.get(i, 0)}
               for i in range(max(counts) + 1)]
    spikes = []
    for index, bucket in enumerate(buckets):
        others = [other["count"] for other in buckets if other is not bucket] or [0]
        mean = statistics.mean(others)
        deviation = statistics.pstdev(others) if len(others) > 1 else 0
        if bucket["count"] >= 5 and bucket["count"] > mean + 2 * deviation:
            spikes.append({**bucket, "baseline": round(mean, 1)})
    repeated = [{"text": text, "authors": len(authors)}
                for text, authors in texts.items() if len(authors) >= 3]
    repeated.sort(key=lambda row: -row["authors"])
    return {"bucket_minutes": bucket_minutes, "buckets": buckets[-96:], "spikes": spikes,
            "copy_paste": repeated[:10], "alert": bool(spikes or repeated)}
