"""Profile scans: what a suspicious account does on its own public profile.

Read through Apify, only on request or once a week, never as part of the watched conversations.
The result describes behaviour (how active, what about, how it talks, which links it spreads, whether it
repeats claims that the municipality's documents contradict). It is a pointer for a person, not a verdict.
"""
from __future__ import annotations

import datetime as dt
import logging
import re
from collections import Counter
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import scrapers
from ..analyzers.base import ItemInput
from ..analyzers.rules import RuleAnalyzer
from ..connectors import ConnectorError
from ..models import AccountScan, ApiUsage, utcnow
from . import kb, llm_text, secretbox

log = logging.getLogger("civshield")
URL_RE = re.compile(r"https?://[^\s<>\"')]+", re.I)
WEEK = dt.timedelta(days=7)
MAX_POSTS = 200          # one read of a profile costs at most about USD 1


def auto_add(db: Session, author) -> Optional[AccountScan]:
    """An account that opened a review is checked on its own profile too, once a week, a year back."""
    if author is None or author.is_official or not author.profile_url:
        return None
    url = author.profile_url.strip()
    if not url.startswith("https://") or "facebook.com" not in url:
        return None
    exists = db.scalar(select(AccountScan).where(AccountScan.municipality_id == author.municipality_id,
                                                 (AccountScan.author_id == author.id) | (AccountScan.profile_url == url)))
    if exists:
        return exists
    scan = AccountScan(municipality_id=author.municipality_id, author_id=author.id, name=author.display_name[:300],
                       profile_url=url, schedule="weekly", fetch_from=utcnow().date() - dt.timedelta(days=365))
    db.add(scan)
    db.flush()
    return scan


def _post(node: dict) -> Optional[dict]:
    raw = scrapers.post_item(node)
    if raw is None:
        return None
    return {"text": (raw.text or "")[:4000], "posted_at": raw.posted_at.isoformat(), "url": raw.permalink,
            "reactions": raw.reactions_count or 0, "comments": scrapers._int(node.get("commentsCount") or node.get("comments")),
            "shares": raw.shares_count or 0}


def fetch(db: Session, scan: AccountScan) -> list[dict]:
    """One paid call: the profile's newest posts in the chosen period, no comments."""
    reason = scrapers.ready(db, scan.municipality_id)
    if reason:
        raise ConnectorError(reason)
    conn = scrapers.connection_for(db, scan.municipality_id)
    token = secretbox.open_(conn.token_encrypted)
    left = conn.monthly_budget_usd - scrapers.spent_this_month(db, scan.municipality_id)
    limit = min(MAX_POSTS, int((left - scrapers.PRICE_USD["start"]) / scrapers.PRICE_USD["post"]))
    if limit < 1:
        raise ConnectorError("This month's Apify budget is used up")
    have = scan.posts or []
    # the first read covers the whole period; later ones only what was written since
    newest = max((p["posted_at"] for p in have), default=None)
    payload = {"startUrls": [{"url": scan.profile_url}], "resultsLimit": limit,
               **scrapers.range_payload(scrapers.ACTOR_POSTS, scan.fetch_from, scan.fetch_until, newest)}
    run = scrapers.run_actor_async if limit > scrapers.SYNC_LIMIT else scrapers.run_actor
    nodes = run(scrapers.ACTOR_POSTS, token, payload, limit)
    db.add(ApiUsage(municipality_id=scan.municipality_id, provider="apify", purpose="account_scan", ref_id=scan.id,
                    label=scan.name, units=len(nodes),
                    cost_usd=round(scrapers.PRICE_USD["start"] + scrapers.PRICE_USD["post"] * len(nodes), 4)))
    posts = [p for p in (_post(n) for n in nodes) if p]
    posts = [p for p in posts if scrapers.in_range(dt.datetime.fromisoformat(p["posted_at"]), scan.fetch_from, scan.fetch_until)]
    known = {p["url"] or p["posted_at"] for p in have}
    merged = have + [p for p in posts if (p["url"] or p["posted_at"]) not in known]
    return sorted(merged, key=lambda p: p["posted_at"], reverse=True)[:500]


def _facts(db: Session, municipality_id: int, posts: list[dict]) -> list[str]:
    text = " ".join(p["text"] for p in posts)[:3000]
    if not text.strip():
        return []
    try:
        return [c.text[:500] for c, _ in kb.search(db, municipality_id, text, k=5)]
    except Exception:  # noqa: BLE001 - facts only sharpen the reading
        return []


def insight(db: Session, municipality_id: int, posts: list[dict]) -> dict:
    """What the posts add up to. Counts are always worked out here; the AI adds the reading in words."""
    dates = sorted(dt.datetime.fromisoformat(p["posted_at"]) for p in posts)
    span_days = max(1, (dates[-1] - dates[0]).days) if len(dates) > 1 else 7
    links = Counter()
    for p in posts:
        for u in URL_RE.findall(p["text"]):
            links[u.rstrip(".,")] += 1
    rules = RuleAnalyzer().classify([ItemInput(id=i, kind="post", text=p["text"]) for i, p in enumerate(posts)]) if posts else []
    cats = Counter(r.category for r in rules if r.category and r.category != "criticism")
    hostile = [i for i, r in enumerate(rules) if r.tone_level >= 2]
    out = {
        "posts": len(posts),
        "first_post": dates[0].isoformat() if dates else None,
        "last_post": dates[-1].isoformat() if dates else None,
        "per_week": round(len(posts) / span_days * 7, 1) if posts else 0,
        "avg_reactions": round(sum(p["reactions"] for p in posts) / len(posts), 1) if posts else 0,
        "links": [{"url": u, "times": n} for u, n in links.most_common(15)],
        "categories": dict(cats),
        "hostile_posts": len(hostile),
        "activity": ("very active" if len(posts) / span_days * 7 >= 7 else "active" if len(posts) / span_days * 7 >= 1
                     else "occasional") if posts else "no public posts found",
        "summary": None, "topics": [], "false_claims": [], "behaviour": None, "by": "rules",
    }
    if not posts or not llm_text.available():
        return out
    facts = _facts(db, municipality_id, posts)
    listing = "\n".join(f"[{i}] {p['posted_at'][:10]}: {p['text'][:600]}" for i, p in enumerate(posts[:40]))
    ai = llm_text.chat_json(
        "You read the public posts of one social media account for a Czech municipality. Describe behaviour only, "
        "never guess identity, politics or private traits. Write in Czech. Fields: summary (2-3 sentences: what the "
        "account mostly does), topics (up to 6 short strings), behaviour (1-2 sentences: tone toward others, "
        "whether it attacks or mocks people, whether it coordinates or shares the same content repeatedly), "
        "false_claims (list of {post: index, claim: short quote, about: who or what it targets, why: which of the "
        "municipality's facts contradicts it}). List a false claim ONLY when one of the facts below clearly "
        "contradicts it; otherwise leave the list empty.",
        f"Facts from the municipality's documents:\n" + ("\n".join(f"- {f}" for f in facts) or "- (none)")
        + f"\n\nPosts:\n{listing}", max_tokens=900)
    if ai:
        claims = []
        for c in ai.get("false_claims") or []:
            try:
                idx = int(c.get("post"))
            except (TypeError, ValueError):
                continue
            if 0 <= idx < len(posts) and c.get("claim"):
                claims.append({"claim": str(c["claim"])[:400], "about": str(c.get("about") or "")[:200],
                               "why": str(c.get("why") or "")[:500], "url": posts[idx]["url"],
                               "posted_at": posts[idx]["posted_at"]})
        out.update(summary=str(ai.get("summary") or "")[:1200] or None, behaviour=str(ai.get("behaviour") or "")[:800] or None,
                   topics=[str(t)[:80] for t in (ai.get("topics") or [])][:6], false_claims=claims[:10], by="ai")
    return out


def run(db: Session, scan: AccountScan) -> AccountScan:
    try:
        posts = fetch(db, scan)
        scan.posts = posts
        scan.insight = insight(db, scan.municipality_id, posts)
        scan.status, scan.error = "ok", None
    except (ConnectorError, secretbox.SecretError) as exc:
        scan.status, scan.error = "error", str(exc)[:500]
    except Exception as exc:  # noqa: BLE001 - one broken scan must not stop the others
        log.exception("profile scan %s failed", scan.id)
        scan.status, scan.error = "error", f"Unexpected error: {exc}"[:500]
    scan.last_run_at = utcnow()
    db.commit()
    return scan


def due(db: Session, now: Optional[dt.datetime] = None) -> list[AccountScan]:
    now = now or utcnow()
    return [s for s in db.scalars(select(AccountScan).where(AccountScan.schedule == "weekly"))
            if not s.last_run_at or now - s.last_run_at >= WEEK]


def run_due(db: Session) -> int:
    n = 0
    for s in due(db):
        if scrapers.ready(db, s.municipality_id) is None:
            run(db, s)
            n += 1
    return n
