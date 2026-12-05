"""Replies and hidden comments on Facebook pages the municipality connected through the Graph API.

Two switches must both be on before anything is posted: CIVSHIELD_FACEBOOK_SEND_ENABLED for the server, and
the page's own auto-reply switch for automatic replies. Hiding a comment always needs a person's approval.
Facebook gives no such access to groups or personal profiles, so only comments on connected pages qualify.
Every action is stored once per comment and kind, so a retry never posts twice.
"""
from __future__ import annotations

import datetime as dt
import logging
import os
from typing import Optional

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..connectors import GRAPH_URL, ConnectorError, graph_client
from ..models import Claim, ClaimGroup, ContentItem, FacebookAction, PlatformConnection, utcnow
from . import claim_groups, secretbox

log = logging.getLogger("civshield")
AUTO_PER_RUN = 20


def send_enabled() -> bool:
    return os.getenv("CIVSHIELD_FACEBOOK_SEND_ENABLED", "false").lower() in ("1", "true", "yes")


def connection_for(db: Session, item: ContentItem) -> Optional[PlatformConnection]:
    return db.scalar(select(PlatformConnection).where(PlatformConnection.source_id == item.source_id,
                                                      PlatformConnection.platform == "facebook",
                                                      PlatformConnection.status == "ok"))


def graph_post(path: str, token: str, data: dict) -> dict:
    with graph_client() as http:
        r = http.post(f"{GRAPH_URL}/{path}", data=data, headers={"Authorization": f"Bearer {token}"})
    try:
        body = r.json()
    except ValueError:
        raise ConnectorError(f"Facebook answered {r.status_code} without data")
    if r.status_code >= 400 or (isinstance(body, dict) and "error" in body):
        raise ConnectorError(f"Facebook refused: {((body or {}).get('error') or {}).get('message') or r.status_code}"[:280])
    return body


def _record(db: Session, item: ContentItem, kind: str, text: Optional[str], user_id: Optional[int], origin: str,
            group_id: Optional[int]) -> Optional[FacebookAction]:
    existing = db.scalar(select(FacebookAction).where(FacebookAction.content_id == item.id, FacebookAction.kind == kind))
    if existing and existing.status in ("sent", "pending"):
        return None                                    # already done (or in flight): never twice
    if existing:
        existing.text, existing.status, existing.error, existing.origin = text, "pending", None, origin
        existing.created_by, existing.group_id = user_id, group_id
        db.flush()
        return existing
    act = FacebookAction(municipality_id=item.municipality_id, content_id=item.id, kind=kind, text=text,
                         origin=origin, created_by=user_id, group_id=group_id)
    db.add(act)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return None
    return act


def _perform(db: Session, act: FacebookAction, item: ContentItem) -> FacebookAction:
    conn = connection_for(db, item)
    if not send_enabled():
        act.status, act.error = "off", "Posting to Facebook is switched off on this server."
    elif conn is None:
        act.status, act.error = "failed", "This comment is not on a Facebook page connected with an access key."
    else:
        try:
            token = secretbox.open_(conn.token_encrypted)
            if act.kind == "reply":
                res = graph_post(f"{item.external_id}/comments", token, {"message": act.text})
                act.platform_id = str(res.get("id") or "")
            else:
                graph_post(item.external_id, token, {"is_hidden": "true"})
            act.status, act.sent_at, act.error = "sent", utcnow(), None
        except (ConnectorError, secretbox.SecretError) as exc:
            act.status, act.error = "failed", str(exc)[:300]
    db.commit()
    return act


def reply(db: Session, item: ContentItem, text: str, user_id: Optional[int], origin: str = "person",
          group_id: Optional[int] = None) -> Optional[FacebookAction]:
    act = _record(db, item, "reply", text.strip()[:8000], user_id, origin, group_id)
    return _perform(db, act, item) if act else None


def hide(db: Session, item: ContentItem, user_id: Optional[int]) -> Optional[FacebookAction]:
    if item.kind != "comment":
        raise ValueError("Only comments can be hidden.")
    act = _record(db, item, "hide", None, user_id, "person", None)
    return _perform(db, act, item) if act else None


def auto_reply(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> int:
    """Answer new comments repeating a claim that the town's own documents contradict.

    Only on connected pages whose auto-reply switch is on, only for groups with a sourced reply, only for
    comments from the last seven days, and at most AUTO_PER_RUN replies a run.
    """
    if not send_enabled():
        return 0
    now = now or utcnow()
    pages = {c.source_id: c for c in db.scalars(select(PlatformConnection).where(
        PlatformConnection.municipality_id == municipality_id, PlatformConnection.platform == "facebook",
        PlatformConnection.status == "ok", PlatformConnection.auto_reply.is_(True),
        PlatformConnection.source_id.is_not(None)))}
    if not pages:
        return 0
    done = set(db.scalars(select(FacebookAction.content_id).where(FacebookAction.municipality_id == municipality_id,
                                                                  FacebookAction.kind == "reply")))
    rows = db.execute(select(ContentItem, ClaimGroup).join(Claim, Claim.content_id == ContentItem.id)
                      .join(ClaimGroup, ClaimGroup.id == Claim.group_id)
                      .where(ContentItem.municipality_id == municipality_id, ContentItem.kind == "comment",
                             ContentItem.source_id.in_(pages), ContentItem.posted_at >= now - dt.timedelta(days=7),
                             Claim.verdict == "contradicted", ClaimGroup.status != "dismissed",
                             ClaimGroup.verdict == "contradicted")
                      .order_by(ContentItem.posted_at)).all()
    sent = 0
    for item, group in rows:
        if sent >= AUTO_PER_RUN or item.id in done or item.author.is_official:
            continue
        text = claim_groups.reply_text(group)
        facts = group.sources or []
        if not text or not facts or not claim_groups.numbers_ok(text, facts, group.title):
            continue
        act = reply(db, item, text, None, origin="auto", group_id=group.id)
        done.add(item.id)
        if act and act.status == "sent":
            sent += 1
    return sent
