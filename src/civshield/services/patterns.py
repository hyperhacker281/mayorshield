"""Pattern alerts (plan section 6.4): plain counting, no AI.

Every alert states what was measured. Similar timing or wording does not prove coordination,
and the explanation text says so.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict
from difflib import SequenceMatcher
from statistics import median
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Author, ContentItem, PatternAlert, Source, utcnow
from ..textutil import tokens

SURGE_WINDOW_DAYS = 14
SURGE_MIN_ITEMS = 10
SURGE_RATIO = 3
IDENTICAL_MIN_ACCOUNTS = 3
IDENTICAL_MIN_CHARS = 40
CLUSTER_MIN_ACCOUNTS = 5
CLUSTER_HOURS = 48
WARMUP_DAYS = 7
LOOKALIKE_RATIO = 0.8
NOTE = " This is a measurement, not evidence that the accounts act together."


def _upsert(db: Session, municipality_id: int, alert_type: str, key: str, **fields) -> Optional[PatternAlert]:
    existing = db.scalar(select(PatternAlert).where(PatternAlert.municipality_id == municipality_id,
                                                    PatternAlert.alert_type == alert_type,
                                                    PatternAlert.dedupe_key == key))
    if existing is not None:
        if existing.status == "open":         # keep the numbers current while nobody has looked yet
            for k, v in fields.items():
                setattr(existing, k, v)
        return None
    alert = PatternAlert(municipality_id=municipality_id, alert_type=alert_type, dedupe_key=key, **fields)
    db.add(alert)
    return alert


def _surges(db: Session, municipality_id: int, now: dt.datetime) -> int:
    created = 0
    since = now - dt.timedelta(days=SURGE_WINDOW_DAYS)
    for source in db.scalars(select(Source).where(Source.municipality_id == municipality_id)):
        rows = db.execute(select(ContentItem.id, ContentItem.posted_at)
                          .where(ContentItem.source_id == source.id, ContentItem.posted_at >= since,
                                 ContentItem.posted_at <= now)).all()
        if not rows:
            continue
        buckets: dict[dt.datetime, list[int]] = defaultdict(list)
        for item_id, posted in rows:
            buckets[posted.replace(minute=0, second=0, microsecond=0)].append(item_id)
        hours = SURGE_WINDOW_DAYS * 24
        counts = [len(v) for v in buckets.values()] + [0] * max(0, hours - len(buckets))
        baseline = max(float(median(counts)), 1.0)
        hot = sorted(h for h, ids in buckets.items() if len(ids) >= SURGE_MIN_ITEMS
                     and len(ids) > SURGE_RATIO * baseline)
        # merge consecutive hours into one alert
        groups: list[list[dt.datetime]] = []
        for h in hot:
            if groups and h - groups[-1][-1] <= dt.timedelta(hours=1):
                groups[-1].append(h)
            else:
                groups.append([h])
        for g in groups:
            ids = [i for h in g for i in buckets[h]]
            peak = max(len(buckets[h]) for h in g)
            alert = _upsert(
                db, municipality_id, "surge", f"{source.id}:{g[0].isoformat()}", source_id=source.id,
                window_start=g[0], window_end=g[-1] + dt.timedelta(hours=1),
                metrics={"items": len(ids), "peak_per_hour": peak, "baseline_per_hour": baseline,
                         "ratio": round(peak / baseline, 1)},
                content_ids=ids,
                explanation=(f"{len(ids)} posts and comments in “{source.name}” within {len(g)} hour(s), "
                             f"peaking at {peak} per hour against a usual {baseline:g}. A surge often follows a "
                             "council decision or a news story." + NOTE))
            created += alert is not None
    return created


def _identical(db: Session, municipality_id: int, now: dt.datetime) -> int:
    created = 0
    since = now - dt.timedelta(days=SURGE_WINDOW_DAYS)
    rows = db.execute(select(ContentItem.id, ContentItem.text_hash, ContentItem.author_id, ContentItem.posted_at,
                             ContentItem.text, ContentItem.source_id)
                      .join(Author, ContentItem.author_id == Author.id)
                      .where(ContentItem.municipality_id == municipality_id, ContentItem.posted_at >= since,
                             Author.is_official.is_(False))
                      .order_by(ContentItem.posted_at)).all()
    by_hash: dict[str, list] = defaultdict(list)
    for r in rows:
        if len(r.text) > IDENTICAL_MIN_CHARS:
            by_hash[r.text_hash].append(r)
    for h, group in by_hash.items():
        best: list = []
        for i, first in enumerate(group):       # widest set of accounts inside any 24-hour window
            window = [r for r in group[i:] if r.posted_at - first.posted_at <= dt.timedelta(hours=24)]
            if len({r.author_id for r in window}) > len({r.author_id for r in best}):
                best = window
        accounts = {r.author_id for r in best}
        if len(accounts) < IDENTICAL_MIN_ACCOUNTS:
            continue
        span = best[-1].posted_at - best[0].posted_at
        alert = _upsert(
            db, municipality_id, "identical_text", h[:32], source_id=best[0].source_id,
            window_start=best[0].posted_at, window_end=best[-1].posted_at,
            metrics={"accounts": len(accounts), "items": len(best), "span_minutes": int(span.total_seconds() // 60),
                     "sample": best[0].text[:200]},
            content_ids=[r.id for r in best],
            explanation=(f"The same text was posted {len(best)} times by {len(accounts)} accounts within "
                         f"{max(1, int(span.total_seconds() // 60))} minutes. People do copy texts they agree "
                         "with." + NOTE))
        created += alert is not None
    return created


def _new_account_clusters(db: Session, municipality_id: int, now: dt.datetime) -> int:
    created = 0
    first_item = db.scalar(select(ContentItem.posted_at).where(ContentItem.municipality_id == municipality_id)
                           .order_by(ContentItem.posted_at).limit(1))
    if first_item is None:
        return 0
    # accounts seen during the first week of monitoring are "new" only to us
    warm = first_item + dt.timedelta(days=WARMUP_DAYS)
    since = now - dt.timedelta(days=SURGE_WINDOW_DAYS)
    rows = db.execute(select(ContentItem.id, ContentItem.root_post_id, ContentItem.author_id, Author.first_seen_at)
                      .join(Author, ContentItem.author_id == Author.id)
                      .where(ContentItem.municipality_id == municipality_id, ContentItem.kind == "comment",
                             ContentItem.posted_at >= since, Author.first_seen_at > warm,
                             Author.is_official.is_(False))).all()
    by_post: dict[int, list] = defaultdict(list)
    for r in rows:
        if r.root_post_id:
            by_post[r.root_post_id].append(r)
    for post_id, group in by_post.items():
        group.sort(key=lambda r: r.first_seen_at)
        best: list = []
        for i, first in enumerate(group):
            window = [r for r in group[i:] if r.first_seen_at - first.first_seen_at <= dt.timedelta(hours=CLUSTER_HOURS)]
            if len({r.author_id for r in window}) > len({r.author_id for r in best}):
                best = window
        accounts = {r.author_id for r in best}
        if len(accounts) < CLUSTER_MIN_ACCOUNTS:
            continue
        post = db.get(ContentItem, post_id)
        alert = _upsert(
            db, municipality_id, "new_account_cluster", f"post:{post_id}", source_id=post.source_id if post else None,
            window_start=best[0].first_seen_at, window_end=best[-1].first_seen_at,
            metrics={"accounts": len(accounts), "items": len(best)}, content_ids=[r.id for r in best],
            explanation=(f"{len(accounts)} accounts that we first saw within {CLUSTER_HOURS} hours all commented "
                         "under one post. New residents and newly interested people look the same." + NOTE))
        created += alert is not None
    return created


def _name_key(name: str) -> str:
    return "".join(tokens(name))


def _lookalikes(db: Session, municipality_id: int) -> int:
    created = 0
    sources = db.scalars(select(Source).where(Source.municipality_id == municipality_id)).all()
    official = [s for s in sources if s.is_official]
    for other in (s for s in sources if not s.is_official):
        for own in official:
            a, b = _name_key(own.name), _name_key(other.name)
            if not a or not b:
                continue
            ratio = SequenceMatcher(None, a, b).ratio()
            contains = len(a) >= 8 and (a in b or b in a)
            if ratio < LOOKALIKE_RATIO and not contains:
                continue
            alert = _upsert(
                db, municipality_id, "lookalike_page", f"{own.id}:{other.id}", source_id=other.id,
                window_start=None, window_end=None,
                metrics={"official": own.name, "other": other.name, "similarity": round(ratio, 2)}, content_ids=[],
                explanation=(f"“{other.name}” has a name very close to the official “{own.name}” "
                             f"(similarity {ratio:.0%}). Residents may take it for the municipality's own channel. "
                             "Fan pages and neighbourhood groups often use the town's name in good faith."))
            created += alert is not None
    return created


IMPERSONATION_WORDS = ("obec", "mesto", "mestys", "urad", "radnice", "starost", "oficialni", "zastupitelstvo")
CAMPAIGN_MIN_ACCOUNTS = 5
CAMPAIGN_HOURS = 48


def _impersonators(db: Session, municipality_id: int) -> int:
    """Accounts commenting under a name close to the town's official page, or styled as the town office."""
    from ..models import Municipality
    from ..textutil import norm
    created = 0
    muni = db.get(Municipality, municipality_id)
    official = [s.name for s in db.scalars(select(Source).where(Source.municipality_id == municipality_id,
                                                                Source.is_official.is_(True)))]
    town = _name_key(muni.name) if muni else ""
    authors = db.scalars(select(Author).where(Author.municipality_id == municipality_id,
                                              Author.is_official.is_(False))).all()
    for a in authors:
        key = _name_key(a.display_name)
        if not key or len(key) < 5:
            continue
        best = max((SequenceMatcher(None, _name_key(o), key).ratio() for o in official), default=0.0)
        styled = bool(town) and town in key and any(w in norm(a.display_name) for w in IMPERSONATION_WORDS)
        if best < LOOKALIKE_RATIO and not styled:
            continue
        items = list(db.scalars(select(ContentItem.id).where(ContentItem.author_id == a.id).limit(20)))
        alert = _upsert(
            db, municipality_id, "impersonation", f"author:{a.id}", source_id=None, window_start=None, window_end=None,
            metrics={"account": a.display_name, "similarity": round(best, 2), "items": len(items)}, content_ids=items,
            explanation=(f"The account “{a.display_name}” writes under a name that looks like the municipality's own "
                         f"{'page' if best >= LOOKALIKE_RATIO else 'office'}. Residents may take its words for official "
                         "statements. Check it and, if it is not yours, report it to Facebook as impersonation."))
        created += alert is not None
    return created


def _campaigns(db: Session, municipality_id: int, now: dt.datetime) -> int:
    """The same claim (one claim group) pushed by many accounts within two days."""
    from ..models import Claim, ClaimGroup
    created = 0
    since = now - dt.timedelta(hours=CAMPAIGN_HOURS)
    rows = db.execute(select(ClaimGroup.id, ClaimGroup.title, ContentItem.id, ContentItem.author_id, Author.first_seen_at)
                      .join(Claim, Claim.group_id == ClaimGroup.id).join(ContentItem, ContentItem.id == Claim.content_id)
                      .join(Author, Author.id == ContentItem.author_id)
                      .where(ClaimGroup.municipality_id == municipality_id, ContentItem.posted_at >= since)).all()
    groups: dict = defaultdict(lambda: {"title": "", "items": [], "authors": set(), "new": set()})
    for gid, title, cid, aid, first_seen in rows:
        g = groups[gid]
        g["title"] = title
        g["items"].append(cid)
        g["authors"].add(aid)
        if first_seen and first_seen >= now - dt.timedelta(days=WARMUP_DAYS):
            g["new"].add(aid)
    for gid, g in groups.items():
        if len(g["authors"]) < CAMPAIGN_MIN_ACCOUNTS:
            continue
        day = now.strftime("%Y-%m-%d")
        alert = _upsert(
            db, municipality_id, "campaign", f"group:{gid}:{day}", source_id=None, window_start=since, window_end=now,
            metrics={"claim": g["title"][:300], "accounts": len(g["authors"]), "items": len(g["items"]),
                     "new_accounts": len(g["new"]), "hours": CAMPAIGN_HOURS},
            content_ids=g["items"][:100],
            explanation=(f"{len(g['authors'])} accounts repeated the same claim within {CAMPAIGN_HOURS} hours "
                         f"({len(g['new'])} of them first seen in the last {WARMUP_DAYS} days): “{g['title'][:200]}”. "
                         "Answer it once, from the facts, under Rumours and answers." + NOTE))
        created += alert is not None
    return created


def detect(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> int:
    """Run all pattern checks. Returns the number of new alerts."""
    now = now or utcnow()
    created = (_surges(db, municipality_id, now) + _identical(db, municipality_id, now)
               + _new_account_clusters(db, municipality_id, now) + _lookalikes(db, municipality_id)
               + _impersonators(db, municipality_id) + _campaigns(db, municipality_id, now))
    db.commit()
    return created
