"""Deciding on comments, answering rumours once, and the Facebook Graph connection.

- A flagged comment: approve, change the category, dismiss, escalate (in review.py), hide on Facebook
  (asked for by anyone on the team, carried out only with the mayor's approval), or answer it.
- Claim groups: the same claim in other words, answered once in a chosen tone, from town facts.
- Facebook: connect pages through OAuth, new comments by webhook or the "sync comments" button.
- Proof files: chosen comments as one PDF with a SHA-256 fingerprint per comment.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import threading
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import SessionLocal, get_db
from ..deps import audit, current_user, need_reviewer, tenant
from ..models import (Claim, ClaimGroup, ContentItem, EvidencePackage, FacebookAction, Flag, Municipality,
                      PlatformConnection, Source, User, utcnow)
from ..services import claim_groups, fb_actions
from . import serializers as ser

router = APIRouter(prefix="/api")
log = logging.getLogger("civshield")
CATEGORY = Literal["criticism", "rude_political", "personal_insult", "false_or_repeated_claim", "threat",
                   "private_info", "spam"]
TONE = Literal["neutral", "warm", "brief"]


def _flag(db: Session, muni: Municipality, flag_id: int) -> Flag:
    f = db.get(Flag, flag_id)
    if f is None or f.municipality_id != muni.id:
        raise HTTPException(404, "Flag not found")
    return f


def _action(a: Optional[FacebookAction]) -> Optional[dict]:
    if a is None:
        return None
    return {"id": a.id, "kind": a.kind, "status": a.status, "error": a.error, "origin": a.origin, "text": a.text,
            "sent_at": ser.iso(a.sent_at), "created_at": ser.iso(a.created_at)}


def _on_connected_page(db: Session, item: ContentItem) -> bool:
    return fb_actions.connection_for(db, item) is not None


# ---------------------------------------------------------------- decisions on one flagged comment

class CategoryIn(BaseModel):
    category: CATEGORY


@router.post("/flags/{flag_id}/category", tags=["flags"])
def change_category(flag_id: int, body: CategoryIn, muni: Municipality = Depends(tenant),
                    user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A person files the comment under another category. Criticism and rude political talk close the flag."""
    from ..analyzers.base import URGENT
    need_reviewer(user)
    f = _flag(db, muni, flag_id)
    before = f.category
    f.category, f.urgent = body.category, body.category in URGENT
    f.tier = {"threat": "red", "private_info": "red", "personal_insult": "orange", "spam": "yellow"}.get(body.category, "blue")
    if body.category in ("criticism", "rude_political") and f.status == "open":
        f.status, f.reviewed_by, f.reviewed_at = "dismissed", user.id, utcnow()
        f.review_note = f.review_note or "Category changed to protected speech"
    audit(db, user, "change_category", muni.id, "flag", f.id, {"from": before, "to": body.category})
    db.commit()
    return ser.flag(f, user)


class HideIn(BaseModel):
    approve: bool = Field(False, description="The mayor approves and carries out the hiding at once")


@router.post("/flags/{flag_id}/hide", tags=["flags"])
def hide_comment(flag_id: int, body: HideIn = HideIn(), muni: Municipality = Depends(tenant),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Ask to hide the comment on Facebook. Only the mayor's approval hides it."""
    need_reviewer(user)
    f = _flag(db, muni, flag_id)
    item = f.content
    if item.kind != "comment":
        raise HTTPException(409, "Only comments can be hidden.")
    if not _on_connected_page(db, item):
        raise HTTPException(409, "This comment is not on a Facebook page you connected, so it cannot be hidden from here. "
                                 "Report it to Facebook or ask the group's administrator.")
    if f.hide_status == "done":
        raise HTTPException(409, "This comment is already hidden.")
    if not (body.approve and user.role == "mayor"):
        f.hide_status, f.hide_requested_by = "requested", user.id
        audit(db, user, "request_hide", muni.id, "flag", f.id)
        db.commit()
        return {**ser.flag(f, user), "message": "Waiting for the mayor's approval."}
    return _do_hide(db, muni, user, f)


def _do_hide(db: Session, muni: Municipality, user: User, f: Flag) -> dict:
    act = fb_actions.hide(db, f.content, user.id)
    act = act or db.scalar(select(FacebookAction).where(FacebookAction.content_id == f.content_id,
                                                        FacebookAction.kind == "hide"))
    f.hide_status = "done" if act and act.status == "sent" else "failed"
    if f.status == "open":
        f.status, f.reviewed_by, f.reviewed_at = "confirmed", user.id, utcnow()
    audit(db, user, "hide_comment", muni.id, "flag", f.id, {"result": act.status if act else None})
    db.commit()
    return {**ser.flag(f, user), "action": _action(act)}


@router.post("/flags/{flag_id}/hide/approve", tags=["flags"])
def approve_hide(flag_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can approve hiding a comment")
    f = _flag(db, muni, flag_id)
    if f.hide_status not in ("requested", "failed"):
        raise HTTPException(409, "Nobody asked to hide this comment.")
    return _do_hide(db, muni, user, f)


@router.post("/flags/{flag_id}/hide/reject", tags=["flags"])
def reject_hide(flag_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can decide this")
    f = _flag(db, muni, flag_id)
    f.hide_status = "none"
    audit(db, user, "reject_hide", muni.id, "flag", f.id)
    db.commit()
    return ser.flag(f, user)


class ReplyIn(BaseModel):
    text: str = Field(min_length=2, max_length=8000)


@router.post("/content/{content_id}/reply", tags=["flags"])
def reply_to_comment(content_id: int, body: ReplyIn, muni: Municipality = Depends(tenant),
                     user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Post an answer under the comment on the connected page. The mayor's decision, so mayor only."""
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can publish an answer")
    item = db.get(ContentItem, content_id)
    if item is None or item.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    if not _on_connected_page(db, item):
        raise HTTPException(409, "This comment is not on a Facebook page you connected. Copy the text and post it yourself.")
    act = fb_actions.reply(db, item, body.text, user.id)
    if act is None:
        raise HTTPException(409, "An answer was already posted under this comment.")
    audit(db, user, "reply_comment", muni.id, "content", item.id, {"status": act.status})
    db.commit()
    return _action(act)


@router.get("/content/{content_id}/actions", tags=["flags"])
def content_actions(content_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    item = db.get(ContentItem, content_id)
    if item is None or item.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    acts = db.scalars(select(FacebookAction).where(FacebookAction.content_id == content_id)).all()
    group = db.scalar(select(ClaimGroup).join(Claim, Claim.group_id == ClaimGroup.id).where(Claim.content_id == content_id))
    return {"connected": _on_connected_page(db, item), "send_enabled": fb_actions.send_enabled(),
            "actions": [_action(a) for a in acts], "group_id": group.id if group else None}


# ---------------------------------------------------------------- claim groups

def _group(g: ClaimGroup, db: Session, detail: bool = False) -> dict:
    out = {"id": g.id, "title": g.title, "verdict": g.verdict, "members": g.members, "status": g.status,
           "tone": g.tone, "drafts": g.drafts or {}, "answer": g.answer, "sources": g.sources or [],
           "approved_at": ser.iso(g.approved_at), "first_at": ser.iso(g.first_at), "last_at": ser.iso(g.last_at),
           "accounts": db.scalar(select(func.count(func.distinct(ContentItem.author_id))).join(
               Claim, Claim.content_id == ContentItem.id).where(Claim.group_id == g.id)) or 0,
           "replies_sent": db.scalar(select(func.count()).select_from(FacebookAction).where(
               FacebookAction.group_id == g.id, FacebookAction.status == "sent")) or 0}
    if detail:
        rows = db.execute(select(Claim, ContentItem).join(ContentItem, ContentItem.id == Claim.content_id)
                          .where(Claim.group_id == g.id).order_by(ContentItem.posted_at.desc()).limit(100)).all()
        out["comments"] = [{"content_id": it.id, "claim": c.claim_text, "quote": c.quote, "verdict": c.verdict,
                            "posted_at": ser.iso(it.posted_at), "source": it.source.name, "permalink": it.permalink,
                            "connected": _on_connected_page(db, it)} for c, it in rows]
    return out


def _own_group(db: Session, muni: Municipality, group_id: int) -> ClaimGroup:
    g = db.get(ClaimGroup, group_id)
    if g is None or g.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    return g


@router.get("/claim-groups", tags=["claim groups"])
def list_groups(status: Literal["open", "answered", "dismissed", "all"] = "open", muni: Municipality = Depends(tenant),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    cond = [ClaimGroup.municipality_id == muni.id, ClaimGroup.members >= 1]
    if status != "all":
        cond.append(ClaimGroup.status == status)
    rows = db.scalars(select(ClaimGroup).where(*cond).order_by(ClaimGroup.members.desc(), ClaimGroup.last_at.desc())
                      .limit(200)).all()
    return {"send_enabled": fb_actions.send_enabled(), "items": [_group(g, db) for g in rows]}


@router.get("/claim-groups/{group_id}", tags=["claim groups"])
def get_group(group_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    return _group(_own_group(db, muni, group_id), db, detail=True)


class RedraftIn(BaseModel):
    tone: Optional[TONE] = None


@router.post("/claim-groups/{group_id}/redraft", tags=["claim groups"])
def redraft(group_id: int, body: RedraftIn = RedraftIn(), muni: Municipality = Depends(tenant),
            user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    g = _own_group(db, muni, group_id)
    g.sources = [{"title": f["title"], "url": f["url"], "quote": f["quote"]} for f in claim_groups.facts(db, g)]
    drafts = dict(g.drafts or {})
    for t in ([body.tone] if body.tone else claim_groups.TONES):
        drafts[t] = claim_groups.draft(db, g, t)
    g.drafts = drafts
    db.commit()
    return _group(g, db, detail=True)


class ApproveIn(BaseModel):
    tone: TONE = "neutral"
    text: str = Field(min_length=2, max_length=8000)
    send: bool = Field(False, description="Also post it under every comment of the group on connected pages")


@router.post("/claim-groups/{group_id}/approve", tags=["claim groups"])
def approve_group(group_id: int, body: ApproveIn, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The mayor approves (and may have edited) the answer. Later comments repeating the claim get it too
    when the page's auto-reply is on."""
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can approve an answer")
    g = _own_group(db, muni, group_id)
    g.tone, g.answer, g.approved_by, g.approved_at, g.status = body.tone, body.text.strip(), user.id, utcnow(), "answered"
    audit(db, user, "approve_answer", muni.id, "claim_group", g.id, {"tone": body.tone, "send": body.send})
    db.commit()
    sent = failed = 0
    if body.send:
        items = db.scalars(select(ContentItem).join(Claim, Claim.content_id == ContentItem.id)
                           .where(Claim.group_id == g.id, ContentItem.kind == "comment")).all()
        for it in items:
            if not _on_connected_page(db, it) or it.author.is_official:
                continue
            act = fb_actions.reply(db, it, g.answer, user.id, group_id=g.id)
            if act is not None:
                sent += act.status == "sent"
                failed += act.status != "sent"
    return {**_group(g, db, detail=True), "posted": sent, "not_posted": failed}


class GroupPatch(BaseModel):
    status: Optional[Literal["open", "answered", "dismissed"]] = None
    tone: Optional[TONE] = None


@router.patch("/claim-groups/{group_id}", tags=["claim groups"])
def patch_group(group_id: int, body: GroupPatch, muni: Municipality = Depends(tenant),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    g = _own_group(db, muni, group_id)
    if body.status:
        g.status = body.status
    if body.tone:
        g.tone = body.tone
    audit(db, user, "update_claim_group", muni.id, "claim_group", g.id, body.model_dump(exclude_none=True))
    db.commit()
    return _group(g, db)


# ---------------------------------------------------------------- Facebook: status, sync, webhook, OAuth

def _public_url() -> str:
    return os.getenv("CIVSHIELD_PUBLIC_URL", "").rstrip("/")


@router.get("/facebook/status", tags=["facebook"])
def facebook_status(user: User = Depends(current_user)):
    return {"send_enabled": fb_actions.send_enabled(),
            "oauth_available": bool(os.getenv("CIVSHIELD_FB_APP_ID") and os.getenv("CIVSHIELD_FB_APP_SECRET")),
            "webhook_url": f"{_public_url()}/api/facebook/webhook" if _public_url() else "/api/facebook/webhook",
            "webhook_ready": bool(os.getenv("CIVSHIELD_FB_VERIFY_TOKEN") and os.getenv("CIVSHIELD_FB_APP_SECRET"))}


def _sync_and_analyse(source_ids: list[int]) -> None:
    """Fetch the pages through the Graph API (free) and read the new comments, in the background."""
    from ..services import analysis, ingest
    db = SessionLocal()
    try:
        munis = set()
        for sid in source_ids:
            src = db.get(Source, sid)
            if src is None or src.access_mode != "page_api":     # never a paid scraper from here
                continue
            ingest.sync_source(db, src)
            munis.add(src.municipality_id)
        for mid in munis:
            analysis.run_analysis(db, mid, trigger="webhook")
    except Exception:
        log.exception("sync after webhook failed")
    finally:
        db.close()


@router.post("/connections/{connection_id}/sync", tags=["facebook"])
def sync_comments(connection_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """'Sync comments': fetch the page's new posts and comments now through the Graph API, then read them."""
    from ..services import analysis, ingest
    need_reviewer(user)
    c = db.get(PlatformConnection, connection_id)
    if c is None or c.municipality_id != muni.id or c.platform != "facebook":
        raise HTTPException(404, "Not found")
    if c.status != "ok" or not c.source_id:
        raise HTTPException(409, "Test the page's access key first.")
    src = db.get(Source, c.source_id)
    if src.access_mode != "page_api":
        raise HTTPException(409, "This page is not read through the Graph API.")
    run = ingest.sync_source(db, src)
    audit(db, user, "sync_comments", muni.id, "platform_connection", c.id, {"new": run.items_new})
    db.commit()
    if run.status == "error":
        raise HTTPException(502, run.error or "Facebook could not be read")
    r = analysis.run_analysis(db, muni.id, trigger="manual")
    return {"new": run.items_new, "updated": run.items_updated, "analysed": r.items_scanned, "flagged": r.items_flagged}


@router.get("/facebook/webhook", include_in_schema=False)
def webhook_verify(mode: str = Query("", alias="hub.mode"), token: str = Query("", alias="hub.verify_token"),
                   challenge: str = Query("", alias="hub.challenge")):
    expected = os.getenv("CIVSHIELD_FB_VERIFY_TOKEN", "")
    if mode == "subscribe" and expected and hmac.compare_digest(token, expected):
        return PlainTextResponse(challenge)
    raise HTTPException(403, "Verification failed")


@router.post("/facebook/webhook", include_in_schema=False)
async def webhook_event(request: Request):
    """Meta calls this when a connected page gets a new comment. Signed with the app secret."""
    secret = os.getenv("CIVSHIELD_FB_APP_SECRET", "")
    raw = await request.body()
    sig = request.headers.get("x-hub-signature-256", "")
    good = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest() if secret else ""
    if not secret or not hmac.compare_digest(sig, good):
        raise HTTPException(403, "Bad signature")
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "Not JSON")
    page_ids = {str(e.get("id")) for e in payload.get("entry", []) if e.get("id")}
    db = SessionLocal()
    try:
        sources = list(db.scalars(select(PlatformConnection.source_id).where(
            PlatformConnection.page_id.in_(page_ids), PlatformConnection.status == "ok",
            PlatformConnection.source_id.is_not(None))))
    finally:
        db.close()
    if sources:
        threading.Thread(target=_sync_and_analyse, args=(sources,), daemon=True).start()
    return {"ok": True}


@router.get("/facebook/oauth/start", tags=["facebook"])
def oauth_start(user: User = Depends(current_user)):
    from ..security import create_token
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can connect Facebook pages")
    app_id = os.getenv("CIVSHIELD_FB_APP_ID")
    if not app_id or not os.getenv("CIVSHIELD_FB_APP_SECRET"):
        raise HTTPException(409, "Facebook login is not set up on this server (FB_APP_ID / FB_APP_SECRET).")
    from urllib.parse import urlencode
    q = urlencode({"client_id": app_id, "redirect_uri": f"{_public_url()}/api/facebook/oauth/callback",
                   "state": create_token(user.id, purpose="fb_oauth"), "response_type": "code",
                   "scope": "pages_show_list,pages_read_engagement,pages_read_user_content,pages_manage_engagement,"
                            "pages_manage_metadata"})
    return {"url": f"https://www.facebook.com/v21.0/dialog/oauth?{q}"}


@router.get("/facebook/oauth/callback", include_in_schema=False)
def oauth_callback(code: str = "", state: str = "", db: Session = Depends(get_db)):
    """Exchange the code for page keys and connect every page the mayor manages."""
    from ..connectors import ConnectorError, graph_get
    from ..security import read_token
    from ..services import secretbox
    from .setup import _test
    user_id = read_token(state, purpose="fb_oauth")
    user = db.get(User, user_id) if user_id else None
    if user is None or user.role != "mayor" or not code:
        return HTMLResponse("<p>Connection failed: the link expired. Start again from Strážce.</p>", 400)
    app_id, app_secret = os.getenv("CIVSHIELD_FB_APP_ID", ""), os.getenv("CIVSHIELD_FB_APP_SECRET", "")
    try:
        import httpx
        r = httpx.get("https://graph.facebook.com/v21.0/oauth/access_token", timeout=30, params={
            "client_id": app_id, "client_secret": app_secret, "code": code,
            "redirect_uri": f"{_public_url()}/api/facebook/oauth/callback"})
        short = r.json().get("access_token")
        r = httpx.get("https://graph.facebook.com/v21.0/oauth/access_token", timeout=30, params={
            "grant_type": "fb_exchange_token", "client_id": app_id, "client_secret": app_secret,
            "fb_exchange_token": short})
        long_token = r.json().get("access_token") or short
        pages = graph_get("me/accounts", long_token, {"fields": "id,name,access_token", "limit": 100}).get("data", [])
    except (ConnectorError, Exception) as exc:
        log.warning("facebook oauth failed: %s", exc)
        return HTMLResponse("<p>Facebook did not accept the connection. Try again.</p>", 502)
    added = []
    for p in pages:
        c = db.scalar(select(PlatformConnection).where(PlatformConnection.municipality_id == user.municipality_id,
                                                       PlatformConnection.platform == "facebook",
                                                       PlatformConnection.page_id == p["id"]))
        sealed = secretbox.seal(p["access_token"])
        if c is None:
            src = db.scalar(select(Source).where(Source.municipality_id == user.municipality_id,
                                                 Source.platform == "facebook", Source.external_id == p["id"]))
            if src is None:
                src = Source(municipality_id=user.municipality_id, kind="page", name=p.get("name") or p["id"],
                             external_id=p["id"], url=f"https://www.facebook.com/{p['id']}", is_official=True,
                             municipality_is_admin=True, access_mode="page_api", added_by=user.id)
                db.add(src)
                db.flush()
            else:
                src.access_mode, src.is_official, src.municipality_is_admin = "page_api", True, True
            c = PlatformConnection(municipality_id=user.municipality_id, page_id=p["id"], page_name=p.get("name"),
                                   source_id=src.id, added_by=user.id, token_encrypted=sealed,
                                   token_hint=p["access_token"][-4:])
            db.add(c)
        else:
            c.token_encrypted, c.token_hint = sealed, p["access_token"][-4:]
        db.flush()
        audit(db, user, "connect_page_oauth", user.municipality_id, "platform_connection", c.id, {"page_id": p["id"]})
        db.commit()
        _test(db, c)
        try:       # ask Meta to send new comments of this page to the webhook
            import httpx
            httpx.post(f"https://graph.facebook.com/v21.0/{p['id']}/subscribed_apps", timeout=20,
                       params={"subscribed_fields": "feed", "access_token": p["access_token"]})
        except Exception:
            pass
        added.append(p.get("name") or p["id"])
    names = ", ".join(added) or "none"
    return HTMLResponse(f"<!doctype html><meta charset=utf-8><p>Connected pages: {names}.</p>"
                        "<script>setTimeout(()=>location.href='/app/#/connect',1500)</script>")


# ---------------------------------------------------------------- proof files

class PackIn(BaseModel):
    content_ids: list[int] = Field(min_length=1, max_length=200)
    title: str = Field("Důkazní soubor", min_length=2, max_length=300)


@router.post("/evidence/pack", status_code=201, tags=["evidence"])
def make_pack(body: PackIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    from ..services import proof_pack
    need_reviewer(user)
    try:
        pkg = proof_pack.build(db, muni, user, body.content_ids, body.title)
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    audit(db, user, "export_proof_pdf", muni.id, "evidence_package", pkg.id, {"sha256": pkg.sha256,
                                                                              "items": len(pkg.content_ids)})
    db.commit()
    return {"id": pkg.id, "title": pkg.title, "sha256": pkg.sha256, "items": len(pkg.content_ids), "pdf": True}


@router.get("/evidence/{package_id}/pdf", tags=["evidence"])
def get_pdf(package_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    from pathlib import Path
    need_reviewer(user)
    pkg = db.get(EvidencePackage, package_id)
    if pkg is None or pkg.municipality_id != muni.id or not (pkg.file_path or "").endswith(".pdf"):
        raise HTTPException(404, "Not found")
    if not Path(pkg.file_path).is_file():
        raise HTTPException(410, "The file is no longer on the server")
    audit(db, user, "open_evidence", muni.id, "evidence_package", pkg.id)
    db.commit()
    return FileResponse(pkg.file_path, media_type="application/pdf", filename=f"dukazy-{pkg.id}.pdf")


# ---------------------------------------------------------------- browser extension

class SeenItem(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)
    author: str = Field("Neznámý autor", max_length=300)
    author_url: Optional[str] = Field(None, max_length=600)
    permalink: Optional[str] = Field(None, max_length=600)
    kind: Literal["post", "comment"] = "comment"


class SeenIn(BaseModel):
    page_url: str = Field(min_length=8, max_length=600)
    page_title: str = Field("", max_length=300)
    items: list[SeenItem] = Field(min_length=1, max_length=200)


def _norm_page(url: str) -> str:
    from urllib.parse import urlsplit
    u = urlsplit(url)
    if u.scheme != "https" or not (u.hostname or "").endswith("facebook.com"):
        raise HTTPException(422, "Only Facebook pages can be captured.")
    parts = [p for p in u.path.split("/") if p]
    if parts[:1] == ["groups"] and len(parts) > 1:
        parts = parts[:2]
    elif parts:
        parts = parts[:1]
    return "https://www.facebook.com/" + "/".join(parts)


@router.post("/extension/capture", status_code=201, tags=["ingest"])
def extension_capture(body: SeenIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    """What a staff member sees on Facebook, sent by the Strážce browser extension. Read at once."""
    import datetime as dt
    from ..connectors import RawAuthor, RawItem
    from ..services import analysis, ingest
    if user.role not in ("mayor", "manager"):
        raise HTTPException(403, "Only the municipality's own staff can capture content")
    page = _norm_page(body.page_url)
    src = db.scalar(select(Source).where(Source.municipality_id == muni.id, Source.url == page))
    if src is None:
        name = (body.page_title or page.rsplit("/", 1)[-1]).replace(" | Facebook", "").strip()[:280] or page
        src = Source(municipality_id=muni.id, kind="group" if "/groups/" in page else "page", name=name,
                     external_id="ext:" + hashlib.sha256(page.encode()).hexdigest()[:20], url=page,
                     access_mode="manual_capture", added_by=user.id)
        db.add(src)
        db.flush()
    now = utcnow()
    thread_id = "ext-thread:" + hashlib.sha256(body.page_url.encode()).hexdigest()[:20]
    created = 0
    if any(i.kind == "comment" for i in body.items):
        ingest.store_item(db, src, RawItem(external_id=thread_id, kind="post", text=body.page_title or body.page_url,
                                           posted_at=now, permalink=body.page_url,
                                           author=RawAuthor(external_id="ext-thread", display_name="Zachycené vlákno"),
                                           raw={"captured_by": user.id, "placeholder": True}))
        db.flush()
    for i in body.items:
        who = (i.author or "Neznámý autor").strip()[:300]
        ext = "ext-" + hashlib.sha256(f"{who}|{i.text}".encode()).hexdigest()[:24]
        _, new = ingest.store_item(db, src, RawItem(
            external_id=ext, kind=i.kind, text=i.text, posted_at=now - dt.timedelta(seconds=1),
            parent_external_id=thread_id if i.kind == "comment" else None, permalink=i.permalink or body.page_url,
            author=RawAuthor(external_id="ext:" + hashlib.sha256((i.author_url or who).encode()).hexdigest()[:16],
                             display_name=who, profile_url=i.author_url),
            raw={"captured_by": user.id, "captured_at": now.isoformat(), "via": "extension"}))
        created += new
    src.last_synced_at = now
    audit(db, user, "extension_capture", muni.id, "source", src.id, {"items": len(body.items), "new": created})
    db.commit()
    run = analysis.run_analysis(db, muni.id, trigger="manual") if created else None
    return {"source": src.name, "received": len(body.items), "new": created,
            "flagged": run.items_flagged if run else 0}
