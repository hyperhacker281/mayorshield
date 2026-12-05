"""Per-account counters and the account review rule (plan section 6.3).

A review is evidence put in front of a person. It opens only on flags a human has already
confirmed, it never acts by itself, and it expires.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict
from typing import Optional

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import AccountReview, Author, AuthorStats, ContentAnalysis, ContentItem, Flag, Source, utcnow

CONFIRMED = ("confirmed", "escalated")


def recompute_stats(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> None:
    s = get_settings()
    now = now or utcnow()
    since = now - dt.timedelta(days=s.review_window_days)

    totals = dict(db.execute(select(ContentItem.author_id, func.count())
                             .where(ContentItem.municipality_id == municipality_id, ContentItem.posted_at >= since)
                             .group_by(ContentItem.author_id)).all())
    rows = db.execute(select(ContentItem.author_id, Flag.status, Flag.tier, Flag.severity, Flag.flag_type,
                             ContentItem.posted_at)
                      .join(ContentItem, Flag.content_id == ContentItem.id)
                      .where(Flag.municipality_id == municipality_id, ContentItem.posted_at >= since)).all()
    agg: dict[int, dict] = defaultdict(lambda: {"ai": 0, "conf": 0, "red": 0, "threat": 0, "contra": 0, "days": set()})
    for author_id, status, tier, severity, flag_type, posted_at in rows:
        a = agg[author_id]
        a["ai"] += 1
        if status in CONFIRMED:
            a["conf"] += 1
            a["red"] += tier in ("red", "orange", "yellow") and flag_type in ("threat", "offensive")
            a["threat"] += severity >= 4
            a["contra"] += flag_type == "contradicts_official_data"
            a["days"].add(posted_at.date())

    # what each account wrote, from the latest analysis of every item
    latest: dict[int, tuple] = {}
    for row in db.execute(select(ContentAnalysis.content_id, ContentItem.author_id, ContentItem.parent_id,
                                 ContentAnalysis.stance, ContentAnalysis.target, ContentAnalysis.reply_stance)
                          .join(ContentItem, ContentAnalysis.content_id == ContentItem.id)
                          .where(ContentItem.municipality_id == municipality_id, ContentItem.posted_at >= since)
                          .order_by(ContentAnalysis.id)):
        latest[row[0]] = row
    flagged = set(db.scalars(select(Flag.content_id).where(Flag.municipality_id == municipality_id,
                                                           Flag.status != "dismissed")))
    wrote: dict[int, dict] = defaultdict(lambda: defaultdict(int))
    for _, author_id, parent_id, stance, target, reply_stance in latest.values():
        w = wrote[author_id]
        w[f"stance_{stance}"] += 1
        w["at_officials"] += target in ("mayor", "official", "family")
        if parent_id in flagged:
            w["backs"] += reply_stance == "agrees"
            w["counters"] += reply_stance == "disagrees"
    live: dict[int, dict] = defaultdict(lambda: defaultdict(int))
    for author_id, status, tier, severity, flag_type, posted_at in rows:
        if status != "dismissed":
            live[author_id][flag_type] += 1

    db.execute(delete(AuthorStats).where(AuthorStats.municipality_id == municipality_id,
                                         AuthorStats.window_days == s.review_window_days))
    official = set(db.scalars(select(Author.id).where(Author.municipality_id == municipality_id,
                                                      Author.is_official.is_(True))))
    for author_id, total in totals.items():
        if author_id in official:
            continue
        a = agg.get(author_id, {"ai": 0, "conf": 0, "red": 0, "threat": 0, "contra": 0, "days": set()})
        db.add(AuthorStats(author_id=author_id, window_days=s.review_window_days, municipality_id=municipality_id,
                           items_total=total, flags_ai=a["ai"], flags_confirmed=a["conf"], confirmed_red=a["red"],
                           confirmed_threats=a["threat"], confirmed_contradicted=a["contra"],
                           active_days=len(a["days"]),
                           ai_threats=live[author_id]["threat"], ai_offensive=live[author_id]["offensive"],
                           ai_contradicted=live[author_id]["contradicts_official_data"],
                           ai_no_source=live[author_id]["no_source"],
                           items_at_officials=wrote[author_id]["at_officials"],
                           stance_supportive=wrote[author_id]["stance_supportive"],
                           stance_critical=wrote[author_id]["stance_critical"],
                           stance_hostile=wrote[author_id]["stance_hostile"],
                           stance_neutral=wrote[author_id]["stance_neutral"],
                           backs_flagged=wrote[author_id]["backs"], counters_flagged=wrote[author_id]["counters"],
                           updated_at=now))
    db.commit()


def expire_reviews(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> None:
    now = now or utcnow()
    for review in db.scalars(select(AccountReview).where(AccountReview.municipality_id == municipality_id,
                                                         AccountReview.status == "open",
                                                         AccountReview.expires_at < now)):
        review.status = "expired"
    db.commit()


def open_reviews(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> list[AccountReview]:
    """Open a review for every account that meets the rule and has none open or recently dismissed."""
    s = get_settings()
    now = now or utcnow()
    since = now - dt.timedelta(days=s.review_window_days)
    expire_reviews(db, municipality_id, now)
    opened: list[AccountReview] = []
    stats = db.scalars(select(AuthorStats).where(AuthorStats.municipality_id == municipality_id,
                                                 AuthorStats.window_days == s.review_window_days,
                                                 AuthorStats.flags_confirmed > 0)).all()
    for st in stats:
        enough = st.flags_confirmed >= s.review_min_confirmed or st.confirmed_threats >= s.review_min_threats
        if not (enough and st.active_days >= s.review_min_days):
            continue
        blocking = db.scalar(select(AccountReview.id).where(
            AccountReview.author_id == st.author_id,
            (AccountReview.status == "open") | ((AccountReview.status.in_(("dismissed", "actioned")))
                                                & (AccountReview.decided_at >= since))))
        if blocking:
            continue
        flags = db.execute(select(Flag, ContentItem).join(ContentItem, Flag.content_id == ContentItem.id)
                           .where(ContentItem.author_id == st.author_id, Flag.status.in_(CONFIRMED),
                                  ContentItem.posted_at >= since).order_by(ContentItem.posted_at)).all()
        if not flags:
            continue
        first, last = flags[0][1].posted_at.date(), flags[-1][1].posted_at.date()
        rule = (f"{st.flags_confirmed} confirmed flags on {st.active_days} different days "
                f"between {first.isoformat()} and {last.isoformat()}")
        if st.confirmed_threats:
            rule += f", including {st.confirmed_threats} confirmed threat(s)"
        source_ids = {c.source_id for _, c in flags}
        own = db.scalars(select(Source.id).where(Source.id.in_(source_ids),
                                                 Source.municipality_is_admin.is_(True))).all()
        if st.confirmed_threats:
            suggestion = "legal_referral"
        elif len(own) == len(source_ids):
            suggestion = "warn"                 # the municipality runs every channel involved
        else:
            suggestion = "ask_group_admin"      # it cannot moderate someone else's group
        review = AccountReview(
            municipality_id=municipality_id, author_id=st.author_id, trigger_rule=rule,
            evidence={"flag_ids": [f.id for f, _ in flags], "content_ids": [c.id for _, c in flags],
                      "by_type": _count_by(f.flag_type for f, _ in flags)},
            suggested_action=suggestion, expires_at=now + dt.timedelta(days=s.review_expiry_days))
        db.add(review)
        opened.append(review)
        from . import account_scan
        from ..models import Author
        account_scan.auto_add(db, db.get(Author, st.author_id))
    db.commit()
    return opened


def _count_by(values) -> dict:
    out: dict[str, int] = {}
    for v in values:
        out[v] = out.get(v, 0) + 1
    return out


# ---------------------------------------------------------------- history of one account and what to consider

UNSUPPORTED = ("no_source", "contradicts_official_data")
SUGGEST_MIN_FLAGS = 3          # this many live flags, and...
SUGGEST_MIN_SHARE = 0.4        # ...at least this share of what the account wrote, or
SUGGEST_MANY_FLAGS = 5         # this many live flags whatever the share


def profile_link(author: Author) -> Optional[str]:
    """The public profile address. Facebook's own identifier is enough to build it when none was stored."""
    if author.profile_url:
        return author.profile_url
    if author.platform != "facebook":
        return None
    ext = author.external_id or ""
    if ext.isdigit():
        return f"https://www.facebook.com/profile.php?id={ext}"
    if ext.startswith("pfbid") and ext.isalnum():
        return f"https://www.facebook.com/{ext}"
    return None


def history(db: Session, author: Author) -> dict:
    """Everything stored about what one account wrote in the watched sources, in numbers, and a suggestion.

    The suggestion is something for a person to consider. Nothing is done to any account by the system.
    """
    items = db.execute(select(ContentItem.id, ContentItem.kind, ContentItem.source_id, ContentItem.root_post_id,
                              ContentItem.posted_at).where(ContentItem.author_id == author.id)).all()
    ids = [r[0] for r in items]
    flags = db.execute(select(Flag.content_id, Flag.flag_type, Flag.tier, Flag.status)
                       .where(Flag.content_id.in_(ids), Flag.status != "dismissed")).all() if ids else []
    latest: dict[int, tuple] = {}
    if ids:
        for row in db.execute(select(ContentAnalysis.content_id, ContentAnalysis.stance, ContentAnalysis.target,
                                     ContentAnalysis.tone_level).where(ContentAnalysis.content_id.in_(ids))
                              .order_by(ContentAnalysis.id)):
            latest[row[0]] = row
    days = {r[4].date() for r in items}
    comments = [r for r in items if r[1] == "comment"]
    by_type = _count_by(f[1] for f in flags)
    confirmed = sum(1 for f in flags if f[3] in CONFIRMED)
    flagged_items = len({f[0] for f in flags})
    threats = by_type.get("threat", 0)
    unsupported = sum(by_type.get(t, 0) for t in UNSUPPORTED)
    abusive = by_type.get("offensive", 0)
    sources = dict(db.execute(select(Source.id, Source.name).where(Source.id.in_({r[2] for r in items}))).all()) if items else {}
    per_source = _count_by(sources.get(r[2], "?") for r in items)
    share = flagged_items / len(items) if items else 0.0

    reasons: list[dict] = []
    level, action = "none", None
    if threats:
        level, action = "act", "report_threat"
        reasons.append({"code": "threat", "n": threats})
    if len(flags) >= SUGGEST_MIN_FLAGS and (share >= SUGGEST_MIN_SHARE or len(flags) >= SUGGEST_MANY_FLAGS):
        if level == "none":
            level, action = "act", "consider_block"
        if unsupported:
            reasons.append({"code": "unsupported", "n": unsupported})
        if abusive:
            reasons.append({"code": "abusive", "n": abusive})
        reasons.append({"code": "share", "n": flagged_items, "of": len(items)})
    elif flags and level == "none":
        level, action = "watch", "watch"
        reasons.append({"code": "some_flags", "n": len(flags)})
    return {
        "items": len(items), "posts": len(items) - len(comments), "comments": len(comments),
        "posts_commented_on": len({r[3] for r in comments if r[3]}), "sources": per_source,
        "active_days": len(days), "first_item_at": min((r[4] for r in items), default=None),
        "last_item_at": max((r[4] for r in items), default=None),
        "per_active_day": round(len(items) / len(days), 1) if days else 0,
        "flags": len(flags), "flags_confirmed": confirmed, "flagged_items": flagged_items, "by_type": by_type,
        "threats": threats, "unsupported_claims": unsupported, "abusive": abusive,
        "stance": _count_by(v[1] for v in latest.values()),
        "aimed_at_representatives": sum(1 for v in latest.values() if v[2] in ("mayor", "official", "family")),
        "suggestion": {"level": level, "action": action, "reasons": reasons,
                       "unconfirmed": len(flags) - confirmed},
    }


def suggested(db: Session, municipality_id: int) -> list[tuple[Author, dict]]:
    """Accounts with something for a person to consider, most serious first."""
    ids = set(db.scalars(select(ContentItem.author_id).join(Flag, Flag.content_id == ContentItem.id)
                         .where(Flag.municipality_id == municipality_id, Flag.status != "dismissed")))
    out = []
    for author in db.scalars(select(Author).where(Author.id.in_(ids), Author.is_official.is_(False))) if ids else []:
        h = history(db, author)
        if h["suggestion"]["level"] != "none":
            out.append((author, h))
    rank = {"report_threat": 0, "consider_block": 1, "watch": 2}
    out.sort(key=lambda r: (rank[r[1]["suggestion"]["action"]], -r[1]["flags"], r[0].id))
    return out
