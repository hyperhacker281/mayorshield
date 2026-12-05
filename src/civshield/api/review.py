"""Analysis runs, the flag queue, account reviews, pattern alerts, overview and audit log."""
from __future__ import annotations

import datetime as dt
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from .. import db as database
from ..config import get_settings
from ..db import get_db
from ..deps import audit, current_user, need_perm, need_reviewer, require_roles, tenant
from ..models import (AccountReview, AnalysisRun, AuditLog, Author, ContentAnalysis, ContentItem, Flag, Municipality,
                      PatternAlert, Source, User, utcnow)
from ..services import accounts, analysis, insights
from . import serializers as ser

router = APIRouter(prefix="/api")

FLAG_TYPES = Literal["offensive", "threat", "contradicts_official_data", "no_source", "impersonation", "private_info",
                     "spam"]
CATEGORY = Literal["criticism", "rude_political", "personal_insult", "false_or_repeated_claim", "threat",
                   "private_info", "spam"]
# red first, then orange, yellow, blue
TIER_RANK = case({"red": 0, "orange": 1, "yellow": 2}, value=Flag.tier, else_=3)
URGENT_RANK = case((Flag.urgent.is_(True), 0), (Flag.flag_type == "threat", 0), else_=1)
TIER_OF = {"offensive": "orange", "threat": "red", "contradicts_official_data": "blue", "no_source": "blue",
           "impersonation": "blue", "private_info": "red", "spam": "yellow"}
CATEGORY_OF = {"offensive": "personal_insult", "threat": "threat", "private_info": "private_info", "spam": "spam",
               "impersonation": "spam"}
TYPE_OF_CATEGORY = {"criticism": "offensive", "rude_political": "offensive", "personal_insult": "offensive",
                    "false_or_repeated_claim": "contradicts_official_data", "threat": "threat",
                    "private_info": "private_info", "spam": "spam"}
DECISIONS = Literal["no_action", "warn", "report_to_platform", "ask_group_admin", "remove_from_own_channel",
                    "legal_referral"]


# ---------------------------------------------------------------- analysis

class AnalysisIn(BaseModel):
    analyzer: Optional[Literal["rules", "claude", "openai", "gemini", "claude-cli"]] = Field(
        None, description="Leave empty to use the configured analyzer. Only the mayor or admin may override it")
    reanalyse: bool = Field(False, description="Queue every item again first, for example after switching "
                                                "analyzer. Only the mayor or admin")


@router.get("/analysis/analyzers", tags=["analysis"])
def list_analyzers(user: User = Depends(current_user)):
    """The analyzers this server knows, and whether each has what it needs to start."""
    return analysis.available_analyzers()


@router.post("/analysis/run", tags=["analysis"])
def run_now(body: AnalysisIn = AnalysisIn(), muni: Municipality = Depends(tenant),
            user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Analyse everything that is still pending, exactly as the hourly job does."""
    if (body.analyzer or body.reanalyse) and user.role == "manager":
        raise HTTPException(403, "Only the mayor or the admin can choose the analyzer or re-analyse everything")
    try:
        analyzer = analysis.get_analyzer(body.analyzer)
    except Exception as exc:
        raise HTTPException(503, f"The analyzer could not be started: {exc}"[:300])
    requeued = analysis.reset_for_reanalysis(db, muni.id) if body.reanalyse else 0
    run = analysis.run_analysis(db, muni.id, "manual", analyzer)
    audit(db, user, "run_analysis", muni.id, "analysis_run", run.id,
          {"analyzer": run.analyzer, "requeued": requeued} if requeued else {"analyzer": run.analyzer})
    db.commit()
    return ser.analysis_run(run)


@router.get("/analysis/runs", tags=["analysis"])
def list_runs(limit: int = Query(30, ge=1, le=200), muni: Municipality = Depends(tenant),
              db: Session = Depends(get_db)):
    rows = db.scalars(select(AnalysisRun).where(AnalysisRun.municipality_id == muni.id)
                      .order_by(AnalysisRun.id.desc()).limit(limit))
    return [ser.analysis_run(r) for r in rows]


@router.get("/analysis/runs/{run_id}", tags=["analysis"])
def get_run(run_id: int, muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    run = db.get(AnalysisRun, run_id)
    if run is None or run.municipality_id != muni.id:
        raise HTTPException(404, "Analysis run not found")
    levels = dict(db.execute(select(ContentAnalysis.tone_level, func.count())
                             .where(ContentAnalysis.run_id == run.id).group_by(ContentAnalysis.tone_level)).all())
    return {**ser.analysis_run(run), "tone_levels": {str(k): v for k, v in sorted(levels.items())}}


# ---------------------------------------------------------------- flags

class FlagIn(BaseModel):
    content_id: int
    flag_type: Optional[FLAG_TYPES] = None
    category: Optional[CATEGORY] = None       # when flagged from a conversation, the category is chosen instead
    severity: int = Field(2, ge=1, le=4)
    reason: str = Field(min_length=3, max_length=2000)


class NoteIn(BaseModel):
    note: Optional[str] = Field(None, max_length=2000)


def _flag(db: Session, muni: Municipality, flag_id: int) -> Flag:
    flag = db.get(Flag, flag_id)
    if flag is None or flag.municipality_id != muni.id:
        raise HTTPException(404, "Flag not found")
    return flag


def _after_review(db: Session, municipality_id: int) -> None:
    """Confirmed flags drive the per-account counters and the account review rule."""
    accounts.recompute_stats(db, municipality_id)
    accounts.open_reviews(db, municipality_id)


@router.get("/flags", tags=["flags"])
def list_flags(status: Literal["open", "confirmed", "dismissed", "escalated", "all"] = "open",
               flag_type: Optional[FLAG_TYPES] = None, tier: Optional[Literal["red", "orange", "yellow", "blue"]] = None,
               category: Optional[CATEGORY] = None, urgent: Optional[bool] = None,
               author_id: Optional[int] = None, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
               muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    """The review queue, most severe first. Pass `status=all` to see every status."""
    cond = [Flag.municipality_id == muni.id]
    if status != "all":
        cond.append(Flag.status == status)
    if flag_type:
        cond.append(Flag.flag_type == flag_type)
    if tier:
        cond.append(Flag.tier == tier)
    if category:
        cond.append(Flag.category == category)
    if urgent is not None:
        cond.append(Flag.urgent.is_(urgent))
    if author_id is not None:
        cond.append(Flag.content_id.in_(select(ContentItem.id).where(ContentItem.author_id == author_id)))
    total = db.scalar(select(func.count()).select_from(Flag).where(*cond)) or 0
    rows = db.scalars(select(Flag).where(*cond).order_by(URGENT_RANK, TIER_RANK, Flag.severity.desc(), Flag.created_at.desc(), Flag.id.desc())
                      .limit(limit).offset(offset)).all()
    from ..models import PlatformConnection
    connected = set(db.scalars(select(PlatformConnection.source_id).where(
        PlatformConnection.municipality_id == muni.id, PlatformConnection.platform == "facebook",
        PlatformConnection.status == "ok")))
    items = []
    for f in rows:
        out = ser.flag(f, user)
        out["on_connected_page"] = f.content.source_id in connected and f.content.kind == "comment"
        items.append(out)
    return {"total": total, "limit": limit, "offset": offset, "items": items}


@router.post("/flags", status_code=201, tags=["flags"])
def add_flag(body: FlagIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    """A reviewer flags something the analysis missed. A manual flag counts as confirmed."""
    need_reviewer(user)
    item = db.get(ContentItem, body.content_id)
    if item is None or item.municipality_id != muni.id:
        raise HTTPException(404, "Post or comment not found")
    if item.author.is_official:
        raise HTTPException(409, "The municipality's own posts cannot be flagged")
    if not body.flag_type and not body.category:
        raise HTTPException(422, "Choose what is wrong with it")
    flag_type = body.flag_type or TYPE_OF_CATEGORY[body.category]
    category = body.category or CATEGORY_OF.get(flag_type, "false_or_repeated_claim")
    flag = Flag(municipality_id=muni.id, content_id=item.id, flag_type=flag_type,
                tier="yellow" if category in ("criticism", "rude_political") else TIER_OF[flag_type],
                severity=body.severity, reason=body.reason, origin="manual",
                status="confirmed", reviewed_by=user.id, reviewed_at=utcnow(), category=category,
                urgent=category in ("threat", "private_info"))
    db.add(flag)
    db.flush()
    audit(db, user, "add_flag", muni.id, "flag", flag.id, {"flag_type": flag.flag_type})
    db.commit()
    _after_review(db, muni.id)
    return ser.flag(flag, user)


@router.get("/flags/{flag_id}", tags=["flags"])
def get_flag(flag_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    flag = _flag(db, muni, flag_id)
    out = ser.flag(flag, user)
    latest = db.scalar(select(ContentAnalysis).where(ContentAnalysis.content_id == flag.content_id)
                       .order_by(ContentAnalysis.id.desc()).limit(1))
    out["analysis"] = ser.analysis(latest) if latest else None
    return out


def _review_flag(action: str, new_status: str, flag_id: int, body: NoteIn, muni: Municipality, user: User,
                 db: Session) -> dict:
    need_reviewer(user)
    flag = _flag(db, muni, flag_id)
    if flag.status == new_status:
        raise HTTPException(409, f"This flag is already {new_status}")
    if flag.status == "escalated":
        raise HTTPException(409, "An escalated flag has been handed on and can no longer be changed here")
    flag.status, flag.reviewed_by, flag.reviewed_at = new_status, user.id, utcnow()
    flag.review_note = body.note if body.note is not None else flag.review_note
    audit(db, user, action, muni.id, "flag", flag.id, {"note": body.note} if body.note else None)
    db.commit()
    _after_review(db, muni.id)
    return ser.flag(flag, user)


@router.post("/flags/{flag_id}/confirm", tags=["flags"])
def confirm_flag(flag_id: int, body: NoteIn = NoteIn(), muni: Municipality = Depends(tenant),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _review_flag("confirm_flag", "confirmed", flag_id, body, muni, user, db)


@router.post("/flags/{flag_id}/dismiss", tags=["flags"])
def dismiss_flag(flag_id: int, body: NoteIn = NoteIn(), muni: Municipality = Depends(tenant),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A false alert. Dismissed flags are kept so the false-alert rate can be measured."""
    return _review_flag("dismiss_flag", "dismissed", flag_id, body, muni, user, db)


@router.post("/flags/{flag_id}/escalate", tags=["flags"])
def escalate_flag(flag_id: int, body: NoteIn = NoteIn(), muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Confirmed and handed on for expert or legal assessment."""
    return _review_flag("escalate_flag", "escalated", flag_id, body, muni, user, db)


@router.post("/flags/{flag_id}/reopen", tags=["flags"])
def reopen_flag(flag_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """Undo a decision: the flag goes back to waiting for review, whatever was decided before.

    The earlier decision stays in the audit log. Counters and account reviews are worked out again.
    """
    need_reviewer(user)
    flag = _flag(db, muni, flag_id)
    if flag.status == "open":
        raise HTTPException(409, "This flag is already waiting for review")
    audit(db, user, "reopen_flag", muni.id, "flag", flag.id, {"was": flag.status})
    flag.status, flag.reviewed_by, flag.reviewed_at = "open", None, None
    db.commit()
    _after_review(db, muni.id)
    return ser.flag(flag, user)


# ---------------------------------------------------------------- account reviews

class DecisionIn(BaseModel):
    decision: DECISIONS
    note: Optional[str] = Field(None, max_length=2000)


def _review(db: Session, muni: Municipality, review_id: int) -> AccountReview:
    review = db.get(AccountReview, review_id)
    if review is None or review.municipality_id != muni.id:
        raise HTTPException(404, "Account review not found")
    return review


@router.get("/account-reviews", tags=["account reviews"])
def list_reviews(status: Optional[Literal["open", "actioned", "dismissed", "expired"]] = None,
                 muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    accounts.expire_reviews(db, muni.id)
    q = select(AccountReview).where(AccountReview.municipality_id == muni.id).order_by(AccountReview.id.desc())
    if status:
        q = q.where(AccountReview.status == status)
    return [ser.account_review(r, user) for r in db.scalars(q)]


@router.get("/account-reviews/{review_id}", tags=["account reviews"])
def get_review(review_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    """The evidence behind a review: every confirmed flag and the item it sits on."""
    review = _review(db, muni, review_id)
    out = ser.account_review(review, user)
    ids = review.evidence.get("flag_ids", [])
    flags = db.scalars(select(Flag).where(Flag.id.in_(ids)).order_by(Flag.created_at)).all() if ids else []
    out["flags"] = [ser.flag(f, user) for f in flags]
    return out


@router.post("/account-reviews/{review_id}/decide", tags=["account reviews"])
def decide_review(review_id: int, body: DecisionIn, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A person records what to do. The system itself takes no action against any account."""
    need_reviewer(user)
    need_perm(user, "can_decide_reviews")
    review = _review(db, muni, review_id)
    if review.status != "open":
        raise HTTPException(409, f"This review is already {review.status}")
    if body.decision == "remove_from_own_channel":
        content_ids = review.evidence.get("content_ids", [])
        foreign = db.scalar(select(func.count()).select_from(ContentItem)
                            .join(Source, ContentItem.source_id == Source.id)
                            .where(ContentItem.id.in_(content_ids), Source.municipality_is_admin.is_(False))) or 0
        if foreign:
            raise HTTPException(409, "Some of this content is in a group or page the municipality does not run. "
                                     "Choose ask_group_admin or report_to_platform")
    review.decision = body.decision
    review.status = "dismissed" if body.decision == "no_action" else "actioned"
    review.decided_by, review.decided_at, review.note = user.id, utcnow(), body.note
    audit(db, user, "decide_review", muni.id, "account_review", review.id, {"decision": body.decision})
    db.commit()
    return ser.account_review(review, user)


# ---------------------------------------------------------------- pattern alerts

def _alert(db: Session, muni: Municipality, alert_id: int) -> PatternAlert:
    alert = db.get(PatternAlert, alert_id)
    if alert is None or alert.municipality_id != muni.id:
        raise HTTPException(404, "Alert not found")
    return alert


@router.get("/alerts", tags=["alerts"])
def list_alerts(status: Optional[Literal["open", "acknowledged", "dismissed"]] = None,
                alert_type: Optional[Literal["surge", "identical_text", "new_account_cluster", "lookalike_page"]] = None,
                muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    q = select(PatternAlert).where(PatternAlert.municipality_id == muni.id).order_by(PatternAlert.id.desc())
    if status:
        q = q.where(PatternAlert.status == status)
    if alert_type:
        q = q.where(PatternAlert.alert_type == alert_type)
    return [ser.alert(a) for a in db.scalars(q)]


def _set_alert(status: str, alert_id: int, muni: Municipality, user: User, db: Session) -> dict:
    need_reviewer(user)
    alert = _alert(db, muni, alert_id)
    if alert.status == status:
        raise HTTPException(409, f"This alert is already {status}")
    alert.status = status
    audit(db, user, f"alert_{status}", muni.id, "pattern_alert", alert.id)
    db.commit()
    return ser.alert(alert)


@router.post("/alerts/{alert_id}/acknowledge", tags=["alerts"])
def acknowledge_alert(alert_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    return _set_alert("acknowledged", alert_id, muni, user, db)


@router.post("/alerts/{alert_id}/dismiss", tags=["alerts"])
def dismiss_alert(alert_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    return _set_alert("dismissed", alert_id, muni, user, db)


# ---------------------------------------------------------------- overview, audit, health

@router.get("/overview", tags=["overview"])
def overview(muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    """The numbers for the municipality's landing page."""
    now = utcnow()
    count = lambda *cond: db.scalar(select(func.count()).select_from(ContentItem)  # noqa: E731
                                    .where(ContentItem.municipality_id == muni.id, *cond)) or 0
    per_day: dict[str, int] = {}
    for (posted,) in db.execute(select(ContentItem.posted_at).where(
            ContentItem.municipality_id == muni.id, ContentItem.posted_at >= now - dt.timedelta(days=14),
            ContentItem.posted_at <= now)):
        per_day[posted.date().isoformat()] = per_day.get(posted.date().isoformat(), 0) + 1
    flags_open = db.execute(select(Flag.tier, Flag.flag_type, func.count())
                            .where(Flag.municipality_id == muni.id, Flag.status == "open")
                            .group_by(Flag.tier, Flag.flag_type)).all()
    by_status = dict(db.execute(select(Flag.status, func.count()).where(Flag.municipality_id == muni.id)
                                .group_by(Flag.status)).all())
    latest = (select(func.max(ContentAnalysis.id)).join(ContentItem, ContentAnalysis.content_id == ContentItem.id)
              .where(ContentItem.municipality_id == muni.id).group_by(ContentAnalysis.content_id))
    tone = dict(db.execute(select(ContentAnalysis.tone_level, func.count())
                           .where(ContentAnalysis.id.in_(latest)).group_by(ContentAnalysis.tone_level)).all())
    run = db.scalar(select(AnalysisRun).where(AnalysisRun.municipality_id == muni.id)
                    .order_by(AnalysisRun.id.desc()).limit(1))
    from ..analyzers.base import CATEGORIES, category_from_tone
    from ..models import ClaimGroup, FacebookAction
    open_cat = dict(db.execute(select(Flag.category, func.count()).where(Flag.municipality_id == muni.id,
                                                                         Flag.status == "open")
                               .group_by(Flag.category)).all())
    all_cat: dict = {}
    for cat, level, n in db.execute(select(ContentAnalysis.category, ContentAnalysis.tone_level, func.count())
                                    .where(ContentAnalysis.id.in_(latest))
                                    .group_by(ContentAnalysis.category, ContentAnalysis.tone_level)).all():
        key = cat or category_from_tone(level)
        all_cat[key] = all_cat.get(key, 0) + n
    reviewed = by_status.get("confirmed", 0) + by_status.get("escalated", 0) + by_status.get("dismissed", 0)
    return {
        "municipality": ser.municipality(muni),
        "items": {"total": count(), "posts": count(ContentItem.kind == "post"),
                  "comments": count(ContentItem.kind == "comment"),
                  "last_24h": count(ContentItem.posted_at >= now - dt.timedelta(hours=24)),
                  "pending_analysis": count(ContentItem.analysis_status == "pending"),
                  "needs_human_look": count(ContentItem.analysis_status == "error"),
                  "not_czech": count(ContentItem.analysis_status == "not_czech"),
                  "per_day": [{"date": d, "items": n} for d, n in sorted(per_day.items())]},
        "tone_levels": {str(level): tone.get(level, 0) for level in range(5)},
        "flags": {"open": by_status.get("open", 0), "confirmed": by_status.get("confirmed", 0),
                  "escalated": by_status.get("escalated", 0), "dismissed": by_status.get("dismissed", 0),
                  "open_by_tier": {t: sum(n for tier, _, n in flags_open if tier == t) for t in ("red", "orange", "yellow", "blue")},
                  "open_by_type": {ft: n for _, ft, n in flags_open},
                  # share of reviewed flags a person rejected
                  "false_alert_rate": round(by_status.get("dismissed", 0) / reviewed, 3) if reviewed else None},
        "categories": {"open": {c: open_cat.get(c, 0) for c in CATEGORIES}, "all": {c: all_cat.get(c, 0) for c in CATEGORIES},
                       "urgent_open": db.scalar(select(func.count()).select_from(Flag).where(
                           Flag.municipality_id == muni.id, Flag.status == "open",
                           (Flag.urgent.is_(True)) | (Flag.flag_type == "threat"))) or 0},
        "claim_groups_open": db.scalar(select(func.count()).select_from(ClaimGroup).where(
            ClaimGroup.municipality_id == muni.id, ClaimGroup.status == "open", ClaimGroup.members >= 1)) or 0,
        "replies_sent": db.scalar(select(func.count()).select_from(FacebookAction).where(
            FacebookAction.municipality_id == muni.id, FacebookAction.kind == "reply",
            FacebookAction.status == "sent")) or 0,
        "alerts_open": db.scalar(select(func.count()).select_from(PatternAlert)
                                 .where(PatternAlert.municipality_id == muni.id, PatternAlert.status == "open")) or 0,
        "account_reviews_open": db.scalar(select(func.count()).select_from(AccountReview)
                                          .where(AccountReview.municipality_id == muni.id,
                                                 AccountReview.status == "open")) or 0,
        "sources": db.scalar(select(func.count()).select_from(Source).where(Source.municipality_id == muni.id)) or 0,
        "last_synced_at": ser.iso(db.scalar(select(func.max(Source.last_synced_at))
                                            .where(Source.municipality_id == muni.id))),
        "last_run": ser.analysis_run(run) if run else None,
    }


@router.get("/insights", tags=["overview"])
def get_insights(days: int = Query(30, ge=1, le=3650), since: Optional[dt.date] = None, until: Optional[dt.date] = None,
                 muni: Municipality = Depends(tenant),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The community picture, the pressure on representatives, and accounts a reviewer should look at.

    Accounts are described by what they wrote. What a person confirmed is listed apart from
    what only the analysis has raised. Managers without the permission see pseudonyms.
    """
    if since or until:
        end = dt.datetime.combine((until or utcnow().date()) + dt.timedelta(days=1), dt.time())
        start = dt.datetime.combine(since, dt.time()) if since else end - dt.timedelta(days=days)
        data = insights.build(db, muni.id, now=end, since=start)
    else:
        data = insights.build(db, muni.id, days)
    ids = {r["author_id"] for key in ("accounts_confirmed", "accounts_unreviewed") for r in data[key]}
    authors = {a.id: a for a in db.scalars(select(Author).where(Author.id.in_(ids)))} if ids else {}
    for key in ("accounts_confirmed", "accounts_unreviewed"):
        data[key] = [{"author": ser.author(authors[r["author_id"]], user), "flags": r["flags"], "days": r["days"],
                      "max_severity": r["max_severity"], "by_type": r["by_type"], "summary": r["summary"],
                      "first": ser.iso(r["first"]), "last": ser.iso(r["last"]), "content_ids": r["content_ids"]}
                     for r in data[key]]
    data["generated_at"] = ser.iso(data["generated_at"])
    return data


@router.get("/audit", tags=["audit"])
def audit_log(municipality_id: Optional[int] = None, action: Optional[str] = Query(None, max_length=60),
              user_id: Optional[int] = None, limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0),
              user: User = Depends(require_roles("admin", "mayor")), db: Session = Depends(get_db)):
    """Who viewed or decided what. The mayor sees their municipality, the admin sees everything."""
    cond = []
    if user.role == "mayor":
        cond.append(AuditLog.municipality_id == user.municipality_id)
    elif municipality_id is not None:
        cond.append(AuditLog.municipality_id == municipality_id)
    if action:
        cond.append(AuditLog.action == action)
    if user_id is not None:
        cond.append(AuditLog.user_id == user_id)
    total = db.scalar(select(func.count()).select_from(AuditLog).where(*cond)) or 0
    rows = db.scalars(select(AuditLog).where(*cond).order_by(AuditLog.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [{"id": r.id, "user_id": r.user_id, "municipality_id": r.municipality_id,
                                       "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id,
                                       "detail": r.detail, "created_at": ser.iso(r.created_at)} for r in rows]}


@router.get("/health", tags=["overview"])
def health(db: Session = Depends(get_db)):
    s = get_settings()
    db.execute(select(1))
    return {"status": "ok", "database": database.engine.dialect.name, "analyzer": s.analyzer,
            "scheduler": s.scheduler}
