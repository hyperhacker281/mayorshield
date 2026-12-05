"""Settings overview, spending on outside services, the period of stored data, and profile scans."""
from __future__ import annotations

import datetime as dt
import os
from collections import defaultdict
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import scrapers
from ..config import get_settings
from ..db import get_db
from ..deps import audit, current_user, need_reviewer, tenant
from ..models import (AccountScan, AnalysisRun, ApiUsage, Author, ContentItem, FacebookAction, IngestRun,
                      MailConnection, MailMessage, Municipality, PlatformConnection, ProtectedPerson, Source, User,
                      utcnow)
from ..services import account_scan, llm_text

router = APIRouter(prefix="/api", tags=["settings"])

# where each key comes from, step by step
GUIDES = {
    "apify": [{"label": "Apify: create a free account", "url": "https://console.apify.com/sign-up"},
              {"label": "Apify: copy your API token (Settings → API & Integrations)", "url": "https://console.apify.com/settings/integrations"},
              {"label": "Apify: prices of the Facebook scrapers", "url": "https://apify.com/apify/facebook-posts-scraper/pricing"}],
    "facebook": [{"label": "Meta: create an app (type Business)", "url": "https://developers.facebook.com/apps/"},
                 {"label": "Meta: get a Page access token in the Graph API Explorer", "url": "https://developers.facebook.com/tools/explorer/"},
                 {"label": "Meta: make the token long-lived (Access Token Debugger → Extend)", "url": "https://developers.facebook.com/tools/debug/accesstoken/"},
                 {"label": "Meta: Page access tokens explained", "url": "https://developers.facebook.com/docs/pages-api/getting-started"},
                 {"label": "Meta: webhooks for page comments", "url": "https://developers.facebook.com/docs/graph-api/webhooks/getting-started"}],
    "email": [{"label": "Gmail: create an app password", "url": "https://myaccount.google.com/apppasswords"},
              {"label": "Seznam: allow IMAP and create an app password", "url": "https://napoveda.seznam.cz/cz/email/imap-pop3-smtp/"},
              {"label": "Microsoft 365: IMAP and SMTP settings", "url": "https://support.microsoft.com/office/pop-imap-and-smtp-settings-8361e398-8af4-4e97-b147-6c6c4ac95353"}],
    "ai": [{"label": "The AI model is set by the server admin (CIVSHIELD_ANALYZER, CIVSHIELD_OPENAI_MODEL)", "url": None}],
}


def _mayor(user: User) -> None:
    if user.role not in ("mayor", "admin"):
        raise HTTPException(403, "Only the mayor can change this")


def _day(d: Optional[dt.date], end: bool = False) -> Optional[dt.datetime]:
    if d is None:
        return None
    return dt.datetime.combine(d + dt.timedelta(days=1) if end else d, dt.time())


# ---------------------------------------------------------------- period of stored data
@router.get("/data-range")
def data_range(muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    """The first and last day of the posts and comments stored, so date filters can start there."""
    lo, hi = db.execute(select(func.min(ContentItem.posted_at), func.max(ContentItem.posted_at))
                        .where(ContentItem.municipality_id == muni.id)).one()
    return {"earliest": lo.date().isoformat() if lo else None, "latest": hi.date().isoformat() if hi else None}


# ---------------------------------------------------------------- what is on
@router.get("/settings/status")
def status(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    sources = db.scalars(select(Source).where(Source.municipality_id == muni.id)).all()
    kinds = defaultdict(lambda: {"active": 0, "paused": 0, "error": 0})
    for s in sources:
        k = "official" if s.is_official else s.kind
        kinds[k][s.status if s.status in ("active", "paused", "error") else "active"] += 1
    apify = scrapers.connection_for(db, muni.id)
    pages = db.scalars(select(PlatformConnection).where(PlatformConnection.municipality_id == muni.id,
                                                       PlatformConnection.platform == "facebook")).all()
    mail = db.scalars(select(MailConnection).where(MailConnection.municipality_id == muni.id)).all()
    s = get_settings()
    scans = db.scalars(select(AccountScan).where(AccountScan.municipality_id == muni.id)).all()
    people = db.scalar(select(func.count()).select_from(ProtectedPerson)
                       .where(ProtectedPerson.municipality_id == muni.id, ProtectedPerson.is_active.is_(True))) or 0
    return {
        "monitoring": {"by_kind": kinds, "sources": [{"id": x.id, "name": x.name, "kind": x.kind, "official": x.is_official,
                                                     "mode": x.access_mode, "status": x.status,
                                                     "every_hours": x.fetch_every_hours,
                                                     "from": x.fetch_from.isoformat() if x.fetch_from else None,
                                                     "until": x.fetch_until.isoformat() if x.fetch_until else None,
                                                     "last": x.last_synced_at.isoformat() if x.last_synced_at else None}
                                                    for x in sources],
                       "scans": {"total": len(scans), "weekly": sum(x.schedule == "weekly" for x in scans)},
                       "protected_people": people},
        "apis": [
            {"key": "apify", "name": "Apify (groups, other pages, profiles)", "on": bool(apify and apify.status == "ok"
                                                                                     and apify.permission_confirmed_at),
             "detail": (("token works" if apify.status == "ok" else "token not working")
                        + ("" if apify.permission_confirmed_at else ", permission not confirmed")) if apify else "no token",
             "paid": True, "guide": GUIDES["apify"]},
            {"key": "facebook", "name": "Facebook pages of the municipality (Graph API)",
             "on": any(p.status == "ok" for p in pages),
             "detail": f"{sum(p.status == 'ok' for p in pages)} of {len(pages)} pages connected"
                       + (", sending replies on" if os.getenv("CIVSHIELD_FACEBOOK_SEND_ENABLED", "").lower() in ("1", "true", "yes") else ", sending replies off on the server")
                       + ("" if os.getenv("CIVSHIELD_FB_APP_ID") else ", no Meta app for one-click login"),
             "paid": False, "guide": GUIDES["facebook"]},
            {"key": "email", "name": "E-mail for Act 106 requests", "on": any(m.status == "ok" for m in mail),
             "detail": f"{sum(m.status == 'ok' for m in mail)} of {len(mail)} mailboxes working", "paid": False,
             "guide": GUIDES["email"]},
            {"key": "ai", "name": "AI model", "on": llm_text.available(),
             "detail": (s.openai_model if llm_text.available() else f"rules only ({s.analyzer})"), "paid": False,
             "guide": GUIDES["ai"]},
            {"key": "embed", "name": "Meaning search (embeddings)", "on": bool(os.getenv("CIVSHIELD_EMBED_URL")),
             "detail": "multilingual model" if os.getenv("CIVSHIELD_EMBED_URL") else "simple word matching", "paid": False,
             "guide": []},
        ],
    }


# ---------------------------------------------------------------- spending
@router.get("/expenses")
def expenses(since: Optional[dt.date] = None, until: Optional[dt.date] = None, muni: Municipality = Depends(tenant),
             user: User = Depends(current_user), db: Session = Depends(get_db)):
    """What each outside service was used for in a period, and what it cost. Apify is the only one that charges."""
    today = utcnow().date()
    since = since or today.replace(day=1)
    until = until or today
    lo, hi = _day(since), _day(until, end=True)
    srcs = {s.id: s for s in db.scalars(select(Source).where(Source.municipality_id == muni.id))}
    runs = db.scalars(select(IngestRun).where(IngestRun.source_id.in_(list(srcs) or [0]), IngestRun.started_at >= lo,
                                              IngestRun.started_at < hi)).all()
    per_day: dict[str, float] = defaultdict(float)
    by_source: dict[int, dict] = {}
    fb_syncs = 0
    for r in runs:
        s = srcs[r.source_id]
        if s.access_mode == "page_api":
            fb_syncs += 1
        if s.access_mode != "scraper":
            continue
        row = by_source.setdefault(s.id, {"id": s.id, "name": s.name, "kind": s.kind, "runs": 0, "posts": 0,
                                          "comments": 0, "cost_usd": 0.0})
        ev = r.events or {}
        row["runs"] += 1
        row["posts"] += ev.get("post", 0)
        row["comments"] += ev.get("comment", 0)
        row["cost_usd"] += r.cost_usd or 0
        per_day[r.started_at.date().isoformat()] += r.cost_usd or 0
    usage = db.scalars(select(ApiUsage).where(ApiUsage.municipality_id == muni.id, ApiUsage.at >= lo, ApiUsage.at < hi)).all()
    by_scan: dict[int, dict] = {}
    for u in usage:
        if u.provider == "apify":
            row = by_scan.setdefault(u.ref_id or 0, {"id": u.ref_id, "name": u.label, "kind": "suspect", "runs": 0,
                                                    "posts": 0, "comments": 0, "cost_usd": 0.0})
            row["runs"] += 1
            row["posts"] += u.units
            row["cost_usd"] += u.cost_usd
            per_day[u.at.date().isoformat()] += u.cost_usd
    rows = sorted([*by_source.values(), *by_scan.values()], key=lambda r: -r["cost_usd"])
    for r in rows:
        r["cost_usd"] = round(r["cost_usd"], 4)
    by_kind: dict[str, float] = defaultdict(float)
    for r in rows:
        by_kind[r["kind"]] += r["cost_usd"]
    ai = db.execute(select(func.count(), func.coalesce(func.sum(AnalysisRun.items_scanned), 0),
                           func.coalesce(func.sum(AnalysisRun.input_tokens), 0),
                           func.coalesce(func.sum(AnalysisRun.output_tokens), 0))
                    .where(AnalysisRun.municipality_id == muni.id, AnalysisRun.started_at >= lo,
                           AnalysisRun.started_at < hi)).one()
    price_in = float(os.getenv("CIVSHIELD_AI_USD_PER_MTOK_IN", "0") or 0)
    price_out = float(os.getenv("CIVSHIELD_AI_USD_PER_MTOK_OUT", "0") or 0)
    ai_cost = round((ai[2] * price_in + ai[3] * price_out) / 1_000_000, 4)
    fb = dict(db.execute(select(FacebookAction.kind, func.count()).where(
        FacebookAction.municipality_id == muni.id, FacebookAction.status == "sent", FacebookAction.created_at >= lo,
        FacebookAction.created_at < hi).group_by(FacebookAction.kind)).all())
    mails = db.scalar(select(func.count()).select_from(MailMessage).where(
        MailMessage.municipality_id == muni.id, MailMessage.received_at >= lo, MailMessage.received_at < hi)) or 0
    conn = scrapers.connection_for(db, muni.id)
    apify_total = round(sum(r["cost_usd"] for r in rows), 4)
    days = [(since + dt.timedelta(days=n)).isoformat() for n in range((until - since).days + 1)][:400]
    return {
        "since": since.isoformat(), "until": until.isoformat(),
        "total_usd": round(apify_total + ai_cost, 4),
        "apify": {"total_usd": apify_total, "rows": rows, "by_kind": {k: round(v, 4) for k, v in by_kind.items()},
                  "budget_usd": conn.monthly_budget_usd if conn else None,
                  "spent_this_month_usd": round(scrapers.spent_this_month(db, muni.id), 4),
                  "prices_usd": scrapers.PRICE_USD},
        "per_day": [{"date": d, "usd": round(per_day.get(d, 0.0), 4)} for d in days],
        "ai": {"runs": ai[0], "items": ai[1], "input_tokens": ai[2], "output_tokens": ai[3], "cost_usd": ai_cost,
               "priced": bool(price_in or price_out)},
        "facebook": {"syncs": fb_syncs, "actions": fb, "cost_usd": 0},
        "email": {"messages": mails, "cost_usd": 0},
    }


# ---------------------------------------------------------------- profile scans of suspicious accounts
class ScanIn(BaseModel):
    author_id: Optional[int] = None
    name: Optional[str] = Field(None, max_length=300)
    profile_url: Optional[str] = Field(None, max_length=500)
    schedule: Literal["weekly", "manual"] = "weekly"
    posts_limit: int = Field(10, ge=1, le=50)
    fetch_from: Optional[dt.date] = None
    fetch_until: Optional[dt.date] = None


class ScanPatch(BaseModel):
    schedule: Optional[Literal["weekly", "manual"]] = None
    posts_limit: Optional[int] = Field(None, ge=1, le=50)
    fetch_from: Optional[dt.date] = None
    fetch_until: Optional[dt.date] = None
    profile_url: Optional[str] = Field(None, max_length=500)


def _fb_url(url: str) -> str:
    from urllib.parse import urlparse
    url = url.strip()
    p = urlparse(url)
    host = (p.hostname or "").lower()
    if p.scheme != "https" or not (host == "facebook.com" or host.endswith(".facebook.com")):
        raise HTTPException(422, "The profile address must be a Facebook address starting with https://")
    return url


def _scan_out(s: AccountScan, full: bool = False) -> dict:
    nxt = s.last_run_at + account_scan.WEEK if s.schedule == "weekly" and s.last_run_at else None
    out = {"id": s.id, "author_id": s.author_id, "name": s.name, "profile_url": s.profile_url, "schedule": s.schedule,
           "posts_limit": s.posts_limit, "fetch_from": s.fetch_from.isoformat() if s.fetch_from else None,
           "fetch_until": s.fetch_until.isoformat() if s.fetch_until else None, "status": s.status,
           "last_run_at": s.last_run_at.isoformat() if s.last_run_at else None,
           "next_run_at": nxt.isoformat() if nxt else None, "error": s.error, "insight": s.insight,
           "estimate_usd": round(scrapers.PRICE_USD["start"] + scrapers.PRICE_USD["post"]
                                 * (20 if s.posts else account_scan.MAX_POSTS), 3)}
    if full:
        out["posts"] = s.posts or []
    return out


def _scan(db: Session, muni: Municipality, scan_id: int) -> AccountScan:
    s = db.get(AccountScan, scan_id)
    if s is None or s.municipality_id != muni.id:
        raise HTTPException(404, "Profile scan not found")
    return s


@router.get("/account-scans")
def list_scans(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    rows = db.scalars(select(AccountScan).where(AccountScan.municipality_id == muni.id)
                      .order_by(AccountScan.created_at.desc())).all()
    return {"items": [_scan_out(s) for s in rows], "apify_ready": scrapers.ready(db, muni.id) is None,
            "apify_reason": scrapers.ready(db, muni.id)}


@router.get("/account-scans/{scan_id}")
def get_scan(scan_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    need_reviewer(user)
    return _scan_out(_scan(db, muni, scan_id), full=True)


@router.post("/account-scans", status_code=201)
def add_scan(body: ScanIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    """Put a suspicious account's profile on the list. Nothing is fetched until Fetch now or the weekly run."""
    _mayor(user)
    author = None
    if body.author_id:
        author = db.get(Author, body.author_id)
        if author is None or author.municipality_id != muni.id:
            raise HTTPException(404, "Account not found")
        if author.is_official:
            raise HTTPException(409, "The municipality's own accounts are not scanned")
    url = body.profile_url or (author.profile_url if author else None)
    if not url:
        raise HTTPException(422, "Give the address of the Facebook profile")
    url = _fb_url(url)
    if body.fetch_from and body.fetch_until and body.fetch_from > body.fetch_until:
        raise HTTPException(422, "The start of the period is after its end")
    if db.scalar(select(AccountScan.id).where(AccountScan.municipality_id == muni.id, AccountScan.profile_url == url)):
        raise HTTPException(409, "This profile is already on the list")
    name = (body.name or (author.display_name if author else "") or url).strip()[:300]
    s = AccountScan(municipality_id=muni.id, author_id=author.id if author else None, name=name, profile_url=url,
                    schedule=body.schedule, posts_limit=body.posts_limit,
                    fetch_from=body.fetch_from or utcnow().date() - dt.timedelta(days=365),
                    fetch_until=body.fetch_until, added_by=user.id)
    db.add(s)
    db.flush()
    audit(db, user, "add_account_scan", muni.id, "account_scan", s.id, {"name": name})
    db.commit()
    return _scan_out(s)


@router.patch("/account-scans/{scan_id}")
def patch_scan(scan_id: int, body: ScanPatch, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    _mayor(user)
    s = _scan(db, muni, scan_id)
    ch = body.model_dump(exclude_unset=True)
    if "profile_url" in ch:
        ch["profile_url"] = _fb_url(ch["profile_url"])
    for k, v in ch.items():
        setattr(s, k, v)
    if s.fetch_from and s.fetch_until and s.fetch_from > s.fetch_until:
        raise HTTPException(422, "The start of the period is after its end")
    audit(db, user, "update_account_scan", muni.id, "account_scan", s.id, {k: str(v) for k, v in ch.items()})
    db.commit()
    return _scan_out(s)


@router.delete("/account-scans/{scan_id}", status_code=204)
def delete_scan(scan_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    _mayor(user)
    s = _scan(db, muni, scan_id)
    audit(db, user, "delete_account_scan", muni.id, "account_scan", s.id, {"name": s.name})
    db.delete(s)
    db.commit()


@router.post("/account-scans/{scan_id}/run")
def run_scan(scan_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    """Fetch the profile's posts now (paid, one Apify call) and read them."""
    _mayor(user)
    s = _scan(db, muni, scan_id)
    audit(db, user, "run_account_scan", muni.id, "account_scan", s.id)
    db.commit()
    return _scan_out(account_scan.run(db, s), full=True)
