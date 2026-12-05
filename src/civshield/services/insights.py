"""Insights for one municipality: the community picture, the pressure on its representatives,
and the accounts a reviewer should look at.

Accounts are described by what they wrote ("9 comments repeating a contradicted figure on
5 days"), never by a label, and what a person has confirmed is kept apart from what only
the analysis has raised.
"""
from __future__ import annotations

import datetime as dt
from collections import Counter, defaultdict
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Author, ContentAnalysis, ContentItem, Flag, Source, utcnow

STANCES = ("supportive", "critical", "hostile", "neutral")
REPRESENTATIVES = ("mayor", "official", "family")
CONFIRMED = ("confirmed", "escalated")
PHRASES = {
    "threat": ("threat", "threats"),
    "offensive": ("abusive comment", "abusive comments"),
    "contradicts_official_data": ("comment repeating a claim that contradicts municipal records",
                                  "comments repeating claims that contradict municipal records"),
    "no_source": ("specific claim with no source", "specific claims with no source"),
    "impersonation": ("item flagged as impersonation", "items flagged as impersonation"),
}
ORDER = ("threat", "offensive", "contradicts_official_data", "no_source", "impersonation")


def _plural(n: int, pair: tuple[str, str]) -> str:
    return f"{n} {pair[0] if n == 1 else pair[1]}"


def _account_stance(c: Counter) -> str:
    if c["hostile"]:
        return "hostile"
    if c["critical"] > c["supportive"]:
        return "critical"
    if c["supportive"] > c["critical"]:
        return "supportive"
    return "mixed" if c["critical"] else "neutral"


def _account_rows(flag_rows: list, limit: int) -> list[dict]:
    """Group flags by account into 'what this account did' lines, most serious first."""
    by_author: dict[int, list] = defaultdict(list)
    for r in flag_rows:
        by_author[r["author_id"]].append(r)
    rows = []
    for author_id, flags in by_author.items():
        types = Counter(f["flag_type"] for f in flags)
        days = len({f["posted_at"].date() for f in flags})
        lines = [_plural(types[t], PHRASES[t]) for t in ORDER if types[t]]
        rows.append({"author_id": author_id, "flags": len(flags), "days": days,
                     "max_severity": max(f["severity"] for f in flags), "by_type": dict(types),
                     "summary": "; ".join(lines) + f", on {days} day{'' if days == 1 else 's'}",
                     "first": min(f["posted_at"] for f in flags), "last": max(f["posted_at"] for f in flags),
                     "content_ids": [f["content_id"] for f in sorted(flags, key=lambda f: f["posted_at"])][:20]})
    rows.sort(key=lambda r: (-r["max_severity"], -r["flags"], r["author_id"]))
    return rows[:limit]


def build(db: Session, municipality_id: int, days: int = 30, now: Optional[dt.datetime] = None,
          since: Optional[dt.datetime] = None) -> dict:
    """`since`/`now` give an exact period; otherwise the last `days` days."""
    now = now or utcnow()
    if since is None:
        since = now - dt.timedelta(days=days)
    else:
        days = max(1, round((now - since).total_seconds() / 86400))

    items = db.execute(
        select(ContentItem.id, ContentItem.author_id, ContentItem.source_id, ContentItem.posted_at,
               ContentItem.parent_id, ContentItem.reactions_count)
        .join(Author, ContentItem.author_id == Author.id)
        .where(ContentItem.municipality_id == municipality_id, ContentItem.posted_at >= since,
               ContentItem.posted_at <= now, Author.is_official.is_(False))).all()
    ids = [i.id for i in items]
    by_id = {i.id: i for i in items}

    latest: dict[int, ContentAnalysis] = {}
    for a in db.scalars(select(ContentAnalysis).join(ContentItem, ContentAnalysis.content_id == ContentItem.id)
                        .where(ContentItem.municipality_id == municipality_id, ContentItem.posted_at >= since,
                               ContentItem.posted_at <= now)
                        .order_by(ContentAnalysis.id)):
        latest[a.content_id] = a

    flags = [dict(content_id=f.content_id, flag_type=f.flag_type, status=f.status, severity=f.severity,
                  author_id=by_id[f.content_id].author_id, posted_at=by_id[f.content_id].posted_at)
             for f in db.scalars(select(Flag).where(Flag.municipality_id == municipality_id))
             if f.content_id in by_id]
    live = [f for f in flags if f["status"] != "dismissed"]
    flagged_ids = {f["content_id"] for f in live}
    false_claim_ids = {f["content_id"] for f in live if f["flag_type"] == "contradicts_official_data"}

    # ---------------------------------------------------------------- community
    item_stance: Counter = Counter()
    per_author: dict[int, Counter] = defaultdict(Counter)
    per_source: dict[int, dict] = defaultdict(lambda: {"accounts": set(), "items": 0, "stance": Counter()})
    per_day: dict[str, Counter] = defaultdict(Counter)
    for i in items:
        src = per_source[i.source_id]
        src["accounts"].add(i.author_id)
        src["items"] += 1
        a = latest.get(i.id)
        if a is None:
            continue
        item_stance[a.stance] += 1
        per_author[i.author_id][a.stance] += 1
        src["stance"][a.stance] += 1
        per_day[i.posted_at.date().isoformat()][a.stance] += 1

    authors_active = {i.author_id for i in items}
    account_stance = Counter(_account_stance(per_author[a]) for a in authors_active)

    def reply_side(parents: set[int]) -> dict:
        backing = [i for i in items if i.parent_id in parents and i.id in latest and latest[i.id].reply_stance == "agrees"]
        counter = [i for i in items if i.parent_id in parents and i.id in latest
                   and latest[i.id].reply_stance == "disagrees"]
        return {"backing_items": len(backing), "backing_accounts": len({i.author_id for i in backing}),
                "countering_items": len(counter), "countering_accounts": len({i.author_id for i in counter})}

    flagged_reactions = [i.reactions_count or 0 for i in items if i.id in flagged_ids]
    other_reactions = [i.reactions_count or 0 for i in items if i.id not in flagged_ids]
    names = dict(db.execute(select(Source.id, Source.name).where(Source.municipality_id == municipality_id)).all())
    activity: dict[str, list] = defaultdict(lambda: [0, 0])
    for i in items:
        row = activity[i.posted_at.date().isoformat()]
        row[0] += 1
        row[1] += i.id in flagged_ids
    community = {
        "activity": [{"date": d, "items": n, "flagged": f} for d, (n, f) in sorted(activity.items())],
        "accounts_active": len(authors_active),
        "items": len(items),
        "items_analysed": sum(item_stance.values()),
        "items_by_stance": {s: item_stance[s] for s in STANCES},
        "accounts_by_stance": {s: account_stance[s] for s in ("supportive", "critical", "hostile", "mixed", "neutral")},
        "by_source": sorted(({"source_id": sid, "name": names.get(sid, "?"), "accounts": len(v["accounts"]),
                              "items": v["items"], **{s: v["stance"][s] for s in STANCES}}
                             for sid, v in per_source.items()), key=lambda r: -r["items"]),
        "per_day": [{"date": d, **{s: c[s] for s in STANCES}} for d, c in sorted(per_day.items())],
        "false_claims": {"items": len(false_claim_ids),
                         "accounts": len({by_id[c].author_id for c in false_claim_ids}),
                         **reply_side(false_claim_ids)},
        "replies_to_flagged": reply_side(flagged_ids),
        "reactions": {"avg_on_flagged": round(sum(flagged_reactions) / len(flagged_reactions), 1) if flagged_reactions else None,
                      "avg_on_other": round(sum(other_reactions) / len(other_reactions), 1) if other_reactions else None},
    }

    # ---------------------------------------------------------------- pressure on representatives
    aimed = [i for i in items if i.id in latest and latest[i.id].target in REPRESENTATIVES]
    tone = Counter(latest[i.id].tone_level for i in aimed)
    aimed_day: dict[str, Counter] = defaultdict(Counter)
    for i in aimed:
        aimed_day[i.posted_at.date().isoformat()]["abusive" if latest[i.id].tone_level >= 2 else "other"] += 1
    per_account_flags = Counter(by_id[c].author_id for c in flagged_ids)
    ranked = [n for _, n in per_account_flags.most_common()]
    total_flagged = sum(ranked)
    half, running = 0, 0
    for n in ranked:
        half += 1
        running += n
        if running * 2 >= total_flagged:
            break
    pressure = {
        "items": len(aimed), "accounts": len({i.author_id for i in aimed}),
        "abusive_items": sum(n for level, n in tone.items() if level >= 2),
        "abusive_accounts": len({i.author_id for i in aimed if latest[i.id].tone_level >= 2}),
        "by_tone": {str(level): tone[level] for level in range(5)},
        "per_day": [{"date": d, "abusive": c["abusive"], "other": c["other"]} for d, c in sorted(aimed_day.items())],
        "concentration": {"flagged_items": total_flagged, "accounts_with_flags": len(ranked),
                          "top3_items": sum(ranked[:3]),
                          "top3_share": round(sum(ranked[:3]) / total_flagged, 3) if total_flagged else None,
                          "accounts_for_half": half if total_flagged else 0},
    }

    # ---------------------------------------------------------------- protected people
    from ..models import ProtectedPerson
    people = db.scalars(select(ProtectedPerson).where(ProtectedPerson.municipality_id == municipality_id)
                        .order_by(ProtectedPerson.id)).all()
    own_source = dict(db.execute(select(Source.id, Source.protected_person_id).where(
        Source.municipality_id == municipality_id, Source.protected_person_id.is_not(None))).all())
    protected = []
    for person in people:
        on_profile = [i for i in items if own_source.get(i.source_id) == person.id]
        elsewhere = [i for i in items if own_source.get(i.source_id) != person.id and i.id in latest
                     and latest[i.id].protected_person_id == person.id]
        about = on_profile + elsewhere
        days_seen: dict[str, int] = defaultdict(int)
        for i in about:
            if i.id in latest and latest[i.id].tone_level >= 2:
                days_seen[i.posted_at.date().isoformat()] += 1
        protected.append({
            "person_id": person.id, "name": person.name, "relation": person.relation,
            "has_profile": person.id in own_source.values(),
            "on_own_profile": len(on_profile), "named_elsewhere": len(elsewhere),
            "abusive_or_threatening": sum(1 for i in about if i.id in latest and latest[i.id].tone_level >= 2),
            "threats": sum(1 for i in about if i.id in latest and latest[i.id].tone_level >= 4),
            "flagged": sum(1 for i in about if i.id in flagged_ids),
            "accounts": len({i.author_id for i in about if i.id in latest and latest[i.id].tone_level >= 2}),
            "per_day": [{"date": d, "items": n} for d, n in sorted(days_seen.items())],
            "content_ids": [i.id for i in sorted(about, key=lambda i: i.posted_at, reverse=True)
                            if i.id in flagged_ids][:10],
        })

    return {"window_days": days, "since": since, "until": now, "generated_at": now, "community": community, "pressure": pressure,
            "protected": protected,
            "accounts_confirmed": _account_rows([f for f in flags if f["status"] in CONFIRMED], 10),
            "accounts_unreviewed": _account_rows([f for f in flags if f["status"] == "open"], 10)}
