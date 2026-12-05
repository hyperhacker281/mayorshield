"""Watch list, ingest, the content feed, authors and the knowledge base."""
from __future__ import annotations

import datetime as dt
import hashlib
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..connectors import RawAuthor, RawItem, mock_catalog
from ..db import get_db
from ..deps import audit, current_user, has_perm, need_perm, tenant
from ..models import (AccountReview, Author, AuthorStats, Claim, ContentAnalysis, ContentItem, Flag, IngestRun,
                      KbChunk, KbDocument, Municipality, Source, User, utcnow)
from ..services import ingest, kb, patterns
from . import serializers as ser

router = APIRouter(prefix="/api")


# ---------------------------------------------------------------- sources

class SourceIn(BaseModel):
    kind: Literal["page", "group"]
    name: str = Field(min_length=1, max_length=300)
    external_id: str = Field(min_length=1, max_length=120)
    url: Optional[str] = Field(None, max_length=500)
    is_official: bool = False
    municipality_is_admin: bool = False
    access_mode: Literal["mock", "page_api", "manual_capture"] = "mock"


class SourcePatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=300)
    url: Optional[str] = Field(None, max_length=500)
    is_official: Optional[bool] = None
    municipality_is_admin: Optional[bool] = None
    status: Optional[Literal["active", "paused"]] = None
    # limits of a scraped source
    fetch_limit: Optional[int] = Field(None, ge=1, le=25)
    fetch_comments: Optional[bool] = None
    comments_limit: Optional[int] = Field(None, ge=0, le=200)
    fetch_every_hours: Optional[int] = Field(None, ge=0, le=24 * 30)
    recheck_posts: Optional[int] = Field(None, ge=0, le=25)
    fetch_from: Optional[dt.date] = None
    fetch_until: Optional[dt.date] = None


def _source(db: Session, muni: Municipality, source_id: int) -> Source:
    source = db.get(Source, source_id)
    if source is None or source.municipality_id != muni.id:
        raise HTTPException(404, "Source not found")
    return source


@router.get("/sources/mock-catalog", tags=["sources"])
def get_mock_catalog(user: User = Depends(current_user)):
    """Synthetic Facebook pages and groups that can be added to a watch list in the prototype."""
    return mock_catalog()


@router.get("/sources", tags=["sources"])
def list_sources(muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    counts = dict(db.execute(select(ContentItem.source_id, func.count())
                             .where(ContentItem.municipality_id == muni.id)
                             .group_by(ContentItem.source_id)).all())
    rows = db.scalars(select(Source).where(Source.municipality_id == muni.id)
                      .order_by(Source.is_official.desc(), Source.name)).all()
    return [{**ser.source(s), "items": counts.get(s.id, 0)} for s in rows]


@router.post("/sources", status_code=201, tags=["sources"])
def add_source(body: SourceIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    need_perm(user, "can_manage_sources")
    if db.scalar(select(Source.id).where(Source.municipality_id == muni.id, Source.platform == "facebook",
                                         Source.external_id == body.external_id)):
        raise HTTPException(409, "This source is already on the watch list")
    source = Source(municipality_id=muni.id, added_by=user.id,
                    # the municipality runs its own official channel
                    **{**body.model_dump(), "municipality_is_admin": body.municipality_is_admin or body.is_official})
    db.add(source)
    db.flush()
    audit(db, user, "add_source", muni.id, "source", source.id, {"name": source.name})
    db.commit()
    run = ingest.sync_source(db, source) if source.access_mode == "mock" else None
    patterns.detect(db, muni.id)        # a lookalike name is worth knowing at once
    return {**ser.source(source), "items": run.items_new if run else 0}


@router.get("/sources/{source_id}", tags=["sources"])
def get_source(source_id: int, muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    source = _source(db, muni, source_id)
    items = db.scalar(select(func.count()).select_from(ContentItem).where(ContentItem.source_id == source.id)) or 0
    return {**ser.source(source), "items": items}


@router.patch("/sources/{source_id}", tags=["sources"])
def update_source(source_id: int, body: SourcePatch, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_perm(user, "can_manage_sources")
    source = _source(db, muni, source_id)
    changes = body.model_dump(exclude_unset=True)
    start, end = changes.get("fetch_from", source.fetch_from), changes.get("fetch_until", source.fetch_until)
    if start and end and start > end:
        raise HTTPException(422, "The start of the period is after its end")
    if "fetch_from" in changes and changes["fetch_from"] != source.fetch_from:
        source.backfill_state = None              # a new start date: read the history again
    for key, value in changes.items():
        if key == "fetch_every_hours" and not value:
            value = None                      # 0 means: only when someone presses the button
        setattr(source, key, value)
    audit(db, user, "update_source", muni.id, "source", source.id, {k: str(v) for k, v in changes.items()})
    db.commit()
    patterns.detect(db, muni.id)
    return ser.source(source)


@router.delete("/sources/{source_id}", tags=["sources"])
def remove_source(source_id: int, with_content: bool = False, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Take a source off the watch list.

    A source that already holds posts is removed only with `with_content=true`, by the mayor: its posts,
    comments, flags and saved pictures are deleted with it and cannot be brought back.
    """
    need_perm(user, "can_manage_sources")
    source = _source(db, muni, source_id)
    if db.scalar(select(ContentItem.id).where(ContentItem.source_id == source.id).limit(1)):
        if not with_content:
            raise HTTPException(409, "This source already holds posts or comments. Pause it instead of removing it")
        if user.role not in ("mayor", "admin"):
            raise HTTPException(403, "Only the mayor can remove a source together with what was fetched from it")
        from .. import demo
        from ..services import accounts
        name = source.name
        removed = demo.remove_sources(db, muni.id, [source.id])
        audit(db, user, "remove_source_with_content", muni.id, "source", source_id, {"name": name, **removed})
        db.commit()
        accounts.recompute_stats(db, muni.id)
        return {"ok": True, **removed}
    for run in db.scalars(select(IngestRun).where(IngestRun.source_id == source.id)):
        db.delete(run)
    for alert in db.scalars(select(patterns.PatternAlert).where(patterns.PatternAlert.source_id == source.id)):
        db.delete(alert)
    audit(db, user, "remove_source", muni.id, "source", source.id, {"name": source.name})
    db.delete(source)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- ingest

class IngestIn(BaseModel):
    source_id: Optional[int] = None
    simulate_minutes_ahead: int = Field(0, ge=0, le=200_000,
                                        description="Mock sources only: fetch as if this many minutes had passed")


@router.post("/ingest/run", tags=["ingest"])
def run_ingest(body: IngestIn = IngestIn(), muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    need_perm(user, "can_manage_sources")
    now = utcnow() + dt.timedelta(minutes=body.simulate_minutes_ahead)
    if body.source_id is not None:
        source = _source(db, muni, body.source_id)
        if source.status == "paused":
            raise HTTPException(409, "This source is paused")
        if source.access_mode == "scraper":
            from .. import scrapers
            reason = scrapers.why_not(db, source)
            if reason:
                raise HTTPException(409, reason)
            started = ingest.sync_in_background(source.id)
            return {"runs": [], "items_new": 0, "background": True, "already_running": not started}
        runs = [ingest.sync_source(db, source, now)]
    else:
        runs = ingest.sync_all(db, muni.id, now)
    return {"runs": [ser.ingest_run(r) for r in runs], "items_new": sum(r.items_new for r in runs)}


@router.get("/ingest/runs", tags=["ingest"])
def list_ingest_runs(source_id: Optional[int] = None, limit: int = Query(50, ge=1, le=500),
                     muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    q = (select(IngestRun).join(Source, IngestRun.source_id == Source.id)
         .where(Source.municipality_id == muni.id).order_by(IngestRun.id.desc()).limit(limit))
    if source_id is not None:
        q = q.where(IngestRun.source_id == source_id)
    return [ser.ingest_run(r) for r in db.scalars(q)]


class CaptureAuthor(BaseModel):
    external_id: str = Field(min_length=1, max_length=120)
    display_name: str = Field(min_length=1, max_length=300)
    profile_url: Optional[str] = Field(None, max_length=500)
    account_type: Literal["person", "page", "unknown"] = "person"


class CaptureIn(BaseModel):
    source_id: int
    kind: Literal["post", "comment"]
    text: str = Field(min_length=1, max_length=20_000)
    author: CaptureAuthor
    posted_at: dt.datetime
    external_id: Optional[str] = Field(None, max_length=160)
    parent_external_id: Optional[str] = Field(None, max_length=160)
    permalink: Optional[str] = Field(None, max_length=600)


@router.post("/content/capture", status_code=201, tags=["ingest"])
def capture(body: CaptureIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    """Store one public post or comment a staff member captured by hand.

    This is the path for Facebook groups, which have no API.
    """
    if user.role not in ("mayor", "manager"):
        raise HTTPException(403, "Only the municipality's own staff can capture content")
    source = _source(db, muni, body.source_id)
    if source.access_mode != "manual_capture":
        raise HTTPException(409, "This source is filled automatically. Manual capture is for manual_capture sources")
    posted = body.posted_at
    if posted.tzinfo is not None:
        posted = posted.astimezone(dt.timezone.utc).replace(tzinfo=None)
    if posted > utcnow() + dt.timedelta(minutes=5):
        raise HTTPException(422, "posted_at is in the future")
    if body.kind == "comment":
        if not body.parent_external_id:
            raise HTTPException(422, "A comment needs parent_external_id")
        if not db.scalar(select(ContentItem.id).where(ContentItem.source_id == source.id,
                                                      ContentItem.external_id == body.parent_external_id)):
            raise HTTPException(404, "The parent post or comment has not been captured yet")
    external_id = body.external_id or "cap-" + hashlib.sha256(
        f"{body.author.external_id}|{posted.isoformat()}|{body.text}".encode()).hexdigest()[:24]
    raw = RawItem(external_id=external_id, kind=body.kind, text=body.text, posted_at=posted,
                  parent_external_id=body.parent_external_id if body.kind == "comment" else None,
                  permalink=body.permalink,
                  author=RawAuthor(**body.author.model_dump()),
                  raw={"captured_by": user.id, "captured_at": utcnow().isoformat()})
    item, created = ingest.store_item(db, source, raw)
    source.last_synced_at = utcnow()
    audit(db, user, "capture_content", muni.id, "content", item.id)
    db.commit()
    return {**ser.content(item, user), "created": created}


# ---------------------------------------------------------------- feed and content

def _item(db: Session, muni: Municipality, content_id: int) -> ContentItem:
    item = db.get(ContentItem, content_id)
    if item is None or item.municipality_id != muni.id:
        raise HTTPException(404, "Post or comment not found")
    return item


@router.get("/feed", tags=["content"])
def feed(source_id: Optional[int] = None, kind: Optional[Literal["post", "comment"]] = None,
         author_id: Optional[int] = None, flagged: Optional[bool] = None,
         tier: Optional[Literal["red", "orange", "yellow", "blue"]] = None,
         analysis_status: Optional[Literal["pending", "done", "skipped", "error", "not_czech"]] = None,
         low_confidence: Optional[bool] = None, q: Optional[str] = Query(None, max_length=200),
         since: Optional[dt.datetime] = None, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
         muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Newest posts and comments first, with their analysis and flags."""
    cond = [ContentItem.municipality_id == muni.id]
    if source_id is not None:
        cond.append(ContentItem.source_id == source_id)
    if kind:
        cond.append(ContentItem.kind == kind)
    if author_id is not None:
        cond.append(ContentItem.author_id == author_id)
    if analysis_status:
        cond.append(ContentItem.analysis_status == analysis_status)
    if q:
        cond.append(ContentItem.text.ilike(f"%{q}%"))
    if since is not None:
        if since.tzinfo is not None:
            since = since.astimezone(dt.timezone.utc).replace(tzinfo=None)
        cond.append(ContentItem.posted_at >= since)
    live = select(Flag.content_id).where(Flag.status != "dismissed")
    if tier:
        cond.append(ContentItem.id.in_(live.where(Flag.tier == tier)))
    if flagged is True:
        cond.append(ContentItem.id.in_(live))
    elif flagged is False:
        cond.append(ContentItem.id.not_in(live))
    if low_confidence:
        from ..config import get_settings
        cond.append(ContentItem.id.in_(select(ContentAnalysis.content_id)
                                       .where(ContentAnalysis.confidence < get_settings().low_confidence)))
    total = db.scalar(select(func.count()).select_from(ContentItem).where(*cond)) or 0
    items = db.scalars(select(ContentItem).where(*cond)
                       .order_by(ContentItem.posted_at.desc(), ContentItem.id.desc())
                       .limit(limit).offset(offset)).all()
    return {"total": total, "limit": limit, "offset": offset, "items": ser.content_bulk(db, items, user)}


def _naive_utc(value: Optional[dt.datetime]) -> Optional[dt.datetime]:
    if value is not None and value.tzinfo is not None:
        return value.astimezone(dt.timezone.utc).replace(tzinfo=None)
    return value


@router.get("/mirror", tags=["content"])
def mirror(since: Optional[dt.datetime] = None, until: Optional[dt.datetime] = None,
           source_id: Optional[int] = None, flagged: bool = False,
           posts_per_source: int = Query(30, ge=1, le=100),
           muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The watched sources laid out as they are on Facebook: each group, its posts, the comments under each post.

    With a time window, a post is shown when it was written in the window or when a comment was added
    to it in the window, however old the post is. Comments from the window are marked `is_new`.
    """
    since, until = _naive_utc(since), _naive_utc(until)
    window = []
    if since is not None:
        window.append(ContentItem.posted_at >= since)
    if until is not None:
        window.append(ContentItem.posted_at < until)
    sources = db.scalars(select(Source).where(Source.municipality_id == muni.id,
                                              *([Source.id == source_id] if source_id is not None else []))
                         .order_by(Source.is_official.desc(), Source.name)).all()
    live = select(Flag.content_id).where(Flag.status != "dismissed")
    groups = []
    totals = {"posts": 0, "comments": 0, "new_comments": 0, "flagged": 0}
    for s in sources:
        mine = [ContentItem.municipality_id == muni.id, ContentItem.source_id == s.id]
        # when each post was last touched inside the window: by itself or by a comment under it
        touched: dict[int, dt.datetime] = {}
        for pid, at in db.execute(select(ContentItem.id, ContentItem.posted_at)
                                  .where(*mine, ContentItem.kind == "post", *window)):
            touched[pid] = at
        for pid, at in db.execute(select(ContentItem.root_post_id, func.max(ContentItem.posted_at))
                                  .where(*mine, ContentItem.kind == "comment",
                                         ContentItem.root_post_id.is_not(None), *window)
                                  .group_by(ContentItem.root_post_id)):
            touched[pid] = max(touched.get(pid, at), at)
        if flagged and touched:
            hot = set(db.scalars(select(ContentItem.id).where(ContentItem.id.in_(touched), ContentItem.id.in_(live))))
            hot |= set(db.scalars(select(ContentItem.root_post_id).where(
                ContentItem.root_post_id.in_(touched), ContentItem.id.in_(live))))
            touched = {k: v for k, v in touched.items() if k in hot}
        order = sorted(touched, key=lambda k: (touched[k], k), reverse=True)
        shown = order[:posts_per_source]
        posts = {p.id: p for p in db.scalars(select(ContentItem).where(ContentItem.id.in_(shown)))} if shown else {}
        comments = (db.scalars(select(ContentItem).where(ContentItem.root_post_id.in_(shown),
                                                         ContentItem.kind == "comment")
                               .order_by(ContentItem.posted_at, ContentItem.id)).all() if shown else [])
        by_post: dict[int, list[dict]] = {pid: [] for pid in shown}
        for c in ser.content_bulk(db, comments, user):
            at = dt.datetime.fromisoformat(c["posted_at"].replace("Z", "+00:00")).replace(tzinfo=None)
            c["is_new"] = bool(window) and (since is None or at >= since) and (until is None or at < until)
            by_post[c["root_post_id"]].append(c)
        out_posts = []
        for body in ser.content_bulk(db, [posts[i] for i in shown if i in posts], user):
            at = posts[body["id"]].posted_at
            body["comments"] = by_post[body["id"]]
            body["is_new"] = bool(window) and (since is None or at >= since) and (until is None or at < until)
            body["new_comments"] = sum(1 for c in body["comments"] if c["is_new"])
            out_posts.append(body)
            totals["comments"] += len(body["comments"])
            totals["new_comments"] += body["new_comments"]
            totals["flagged"] += sum(1 for it in [body, *body["comments"]]
                                     if any(f["status"] != "dismissed" for f in it.get("flags") or []))
        totals["posts"] += len(out_posts)
        groups.append({"source": ser.source(s), "posts_total": len(order), "posts": out_posts})
    return {"since": ser.iso(since), "until": ser.iso(until), "totals": totals, "groups": groups}


@router.get("/content/{content_id}", tags=["content"])
def get_content(content_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """One item with its thread, analysis, checked claims and flags."""
    item = _item(db, muni, content_id)
    latest = db.scalar(select(ContentAnalysis).where(ContentAnalysis.content_id == item.id)
                       .order_by(ContentAnalysis.id.desc()).limit(1))
    flags = db.scalars(select(Flag).where(Flag.content_id == item.id).order_by(Flag.severity.desc())).all()
    out = ser.content(item, user, latest)
    out["flags"] = [ser.flag(f, user, with_content=False) for f in flags]
    out["claims"] = ([ser.claim(c) for c in db.scalars(select(Claim).where(Claim.analysis_id == latest.id))]
                     if latest else [])
    root_id = item.root_post_id or item.id
    thread = db.scalars(select(ContentItem).where((ContentItem.id == root_id) | (ContentItem.root_post_id == root_id))
                        .order_by(ContentItem.posted_at, ContentItem.id).limit(500)).all()
    out["thread"] = ser.content_bulk(db, thread, user)
    return out


# ---------------------------------------------------------------- authors

@router.get("/authors", tags=["content"])
def list_authors(min_flags: int = Query(0, ge=0), flagged_only: bool = True,
                 limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
                 muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    """Accounts with at least one flagged post or comment, most flagged first.

    People who only take part in the conversation are not listed one by one; `/community` counts them.
    Pass `flagged_only=false` for every account.
    """
    q = (select(Author, AuthorStats).outerjoin(AuthorStats, AuthorStats.author_id == Author.id)
         .where(Author.municipality_id == muni.id, Author.is_official.is_(False)))
    if flagged_only:
        q = q.where(Author.id.in_(select(ContentItem.author_id).join(Flag, Flag.content_id == ContentItem.id)
                                  .where(Flag.municipality_id == muni.id, Flag.status != "dismissed")))
    if min_flags:
        q = q.where(AuthorStats.flags_ai >= min_flags)
    rows = db.execute(q.order_by(func.coalesce(AuthorStats.flags_confirmed, 0).desc(),
                                 func.coalesce(AuthorStats.flags_ai, 0).desc(),
                                 func.coalesce(AuthorStats.items_total, 0).desc(), Author.id)
                      .limit(limit).offset(offset)).all()
    return [ser.author(a, user, st) for a, st in rows]


@router.get("/community", tags=["content"])
def community(days: int = Query(30, ge=1, le=365), muni: Municipality = Depends(tenant),
              db: Session = Depends(get_db)):
    """Everyone in the watched sources, in numbers only: how many people write, react and are new.

    No names. What Facebook does not give out for groups (how many people saw a post, member counts)
    is not here, because nothing that was fetched contains it.
    """
    now = utcnow()
    since = now - dt.timedelta(days=days)
    mine = [ContentItem.municipality_id == muni.id, ContentItem.posted_at >= since]
    official = select(Author.id).where(Author.municipality_id == muni.id, Author.is_official.is_(True))
    people = [ContentItem.author_id.not_in(official)]
    flagged = select(ContentItem.author_id).join(Flag, Flag.content_id == ContentItem.id).where(
        Flag.municipality_id == muni.id, Flag.status != "dismissed")

    def count_people(*cond):
        return db.scalar(select(func.count(func.distinct(ContentItem.author_id))).where(*mine, *people, *cond)) or 0

    def total(column, *cond):
        return db.scalar(select(func.coalesce(func.sum(column), 0)).where(*mine, *cond)) or 0

    post, comment = ContentItem.kind == "post", ContentItem.kind == "comment"
    per_day = dict(db.execute(select(func.date(ContentItem.posted_at), func.count(func.distinct(ContentItem.author_id)))
                              .where(*mine, *people).group_by(func.date(ContentItem.posted_at))).all())
    groups = []
    for s in db.scalars(select(Source).where(Source.municipality_id == muni.id).order_by(Source.name)):
        here = ContentItem.source_id == s.id
        top = db.execute(select(ContentItem.id, ContentItem.reactions_count,
                                func.coalesce(ContentItem.comments_upstream, ContentItem.comments_count),
                                ContentItem.shares_count)
                         .where(*mine, here, post)
                         .order_by((ContentItem.reactions_count + ContentItem.shares_count
                                    + func.coalesce(ContentItem.comments_upstream, ContentItem.comments_count)).desc())
                         .limit(1)).first()
        groups.append({
            "source_id": s.id, "name": s.name,
            "posts": db.scalar(select(func.count()).select_from(ContentItem).where(*mine, here, post)) or 0,
            "comments_stored": db.scalar(select(func.count()).select_from(ContentItem).where(*mine, here, comment)) or 0,
            "comments_on_facebook": total(func.coalesce(ContentItem.comments_upstream, ContentItem.comments_count), here, post),
            "reactions": total(ContentItem.reactions_count, here), "shares": total(ContentItem.shares_count, here, post),
            "people_writing": count_people(here),
            "most_active_post": ({"id": top[0], "reactions": top[1], "comments": top[2], "shares": top[3]} if top else None),
        })
    writing = count_people()
    with_flags = count_people(ContentItem.author_id.in_(flagged))
    return {
        "days": days,
        "people_writing": writing, "people_with_flags": with_flags, "people_without_flags": writing - with_flags,
        "people_posting": count_people(post), "people_commenting": count_people(comment),
        "people_new": db.scalar(select(func.count()).select_from(Author).where(
            Author.municipality_id == muni.id, Author.is_official.is_(False), Author.first_seen_at >= since)) or 0,
        "people_today": count_people(ContentItem.posted_at >= now.replace(hour=0, minute=0, second=0, microsecond=0)),
        "busiest_day": max(({"date": str(d), "people": n} for d, n in per_day.items()), key=lambda r: r["people"],
                           default=None),
        "posts": db.scalar(select(func.count()).select_from(ContentItem).where(*mine, post)) or 0,
        "comments_stored": db.scalar(select(func.count()).select_from(ContentItem).where(*mine, comment)) or 0,
        "comments_on_facebook": total(func.coalesce(ContentItem.comments_upstream, ContentItem.comments_count), post),
        "reactions": total(ContentItem.reactions_count), "shares": total(ContentItem.shares_count, post),
        "groups": groups,
        "not_available": ["views", "members", "followers"],
    }


def _history(h: dict) -> dict:
    return {**h, "first_item_at": ser.iso(h["first_item_at"]), "last_item_at": ser.iso(h["last_item_at"])}


@router.get("/authors/suggested", tags=["content"])
def suggested_authors(muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    """Accounts the analysis suggests a person looks at: a threat, or repeated abuse or unsupported claims.

    A suggestion, never an action. The counts include flags nobody has confirmed yet, and say so.
    """
    from ..services import accounts
    return [{**ser.author(a, user), "history": _history(h)} for a, h in accounts.suggested(db, muni.id)]


@router.get("/authors/{author_id}", tags=["content"])
def get_author(author_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    author = db.get(Author, author_id)
    if author is None or author.municipality_id != muni.id:
        raise HTTPException(404, "Account not found")
    stats = db.scalar(select(AuthorStats).where(AuthorStats.author_id == author.id))
    out = ser.author(author, user, stats)
    items = db.scalars(select(ContentItem).where(ContentItem.author_id == author.id)
                       .order_by(ContentItem.posted_at.desc()).limit(50)).all()
    from ..services import accounts
    out["history"] = _history(accounts.history(db, author))
    out["recent_items"] = ser.content_bulk(db, items, user)
    out["reviews"] = [ser.account_review(r, user) for r in db.scalars(
        select(AccountReview).where(AccountReview.author_id == author.id).order_by(AccountReview.id.desc()))]
    if not out["pseudonymised"] and not author.is_official:
        audit(db, user, "view_author", muni.id, "author", author.id)
        db.commit()
    return out


class RevealIn(BaseModel):
    reason: str = Field(min_length=10, max_length=500)


@router.post("/authors/{author_id}/reveal", tags=["content"])
def reveal_author(author_id: int, body: RevealIn, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Lift the name mask on one account for 15 minutes. Mayor only, with a reason, written to the audit log."""
    from ..services import masking
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can show a real name")
    author = db.get(Author, author_id)
    if author is None or author.municipality_id != muni.id:
        raise HTTPException(404, "Account not found")
    if not masking.masking_on(db, muni.id):
        raise HTTPException(409, "Name masking is switched off on this server")
    grant = masking.reveal(db, author, user, body.reason)
    return {**ser.author(author, user), "revealed_until": ser.iso(grant.expires_at)}


class MaskingIn(BaseModel):
    on: bool
    reason: Optional[str] = Field(None, max_length=500)


@router.get("/privacy/masking", tags=["content"])
def get_masking(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..services import masking
    allowed = masking.get_settings().mask_names
    return {"on": masking.masking_on(db, muni.id), "locked_on_server": False, "allowed_by_server": allowed,
            "can_change": user.role == "mayor"}


@router.post("/privacy/masking", tags=["content"])
def set_masking(body: MaskingIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """Switch name masking for the whole municipality. Mayor only. Switching it off needs a reason and
    shows every commenter's real name to everyone who may see names; both directions go to the audit log."""
    from ..services import masking
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can change name masking")
    if not body.on and len((body.reason or "").strip()) < 10:
        raise HTTPException(422, "Give a reason of at least 10 characters for switching masking off")
    masking.set_masking(db, muni, user, body.on, body.reason)
    return {"on": masking.masking_on(db, muni.id)}


# ---------------------------------------------------------------- knowledge base

DOC_TYPES = Literal["budget", "resolution", "notice", "contract", "website", "other"]
UPLOAD_SUFFIXES = (".txt", ".md", ".html", ".htm")
MAX_UPLOAD_BYTES = 2_000_000


class KbDocumentIn(BaseModel):
    title: Optional[str] = Field(None, max_length=300)
    source_type: Literal["text", "url"] = "text"
    text: Optional[str] = Field(None, max_length=2_000_000)
    url: Optional[str] = Field(None, max_length=600)
    visibility: Literal["public", "private"] = "public"
    doc_type: DOC_TYPES = "other"
    valid_from: Optional[dt.date] = None
    valid_to: Optional[dt.date] = None


def _document(db: Session, muni: Municipality, document_id: int) -> KbDocument:
    doc = db.get(KbDocument, document_id)
    if doc is None or doc.municipality_id != muni.id:
        raise HTTPException(404, "Document not found")
    return doc


def _check_dates(valid_from: Optional[dt.date], valid_to: Optional[dt.date]) -> None:
    if valid_from and valid_to and valid_to < valid_from:
        raise HTTPException(422, "valid_to is before valid_from")


@router.get("/kb/documents", tags=["knowledge base"])
def list_documents(muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    counts = dict(db.execute(select(KbChunk.document_id, func.count()).where(KbChunk.municipality_id == muni.id)
                             .group_by(KbChunk.document_id)).all())
    docs = db.scalars(select(KbDocument).where(KbDocument.municipality_id == muni.id)
                      .order_by(KbDocument.created_at.desc(), KbDocument.id.desc())).all()
    return [ser.kb_document(d, counts.get(d.id, 0)) for d in docs]


@router.post("/kb/documents", status_code=201, tags=["knowledge base"])
def add_document(body: KbDocumentIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    """Add a document as pasted text, or by the address of a public web page."""
    need_perm(user, "can_manage_kb")
    _check_dates(body.valid_from, body.valid_to)
    title, text = body.title, body.text
    try:
        if body.source_type == "url":
            if not body.url:
                raise HTTPException(422, "url is required when source_type is 'url'")
            page_title, text = kb.fetch_url_text(body.url)
            title = title or page_title or body.url
        elif not (text and text.strip()):
            raise HTTPException(422, "text is required when source_type is 'text'")
        if not title:
            raise HTTPException(422, "title is required")
        doc = kb.add_document(db, muni.id, title, text, source_type=body.source_type, url=body.url,
                              visibility=body.visibility, doc_type=body.doc_type, valid_from=body.valid_from,
                              valid_to=body.valid_to, user_id=user.id)
    except kb.KbError as exc:
        raise HTTPException(422, str(exc))
    audit(db, user, "add_kb_document", muni.id, "kb_document", doc.id, {"title": doc.title})
    db.commit()
    return ser.kb_document(doc, db.scalar(select(func.count()).select_from(KbChunk)
                                          .where(KbChunk.document_id == doc.id)))


@router.post("/kb/documents/upload", status_code=201, tags=["knowledge base"])
async def upload_document(file: UploadFile = File(...), title: Optional[str] = Form(None),
                          visibility: Literal["public", "private"] = Form("public"),
                          doc_type: DOC_TYPES = Form("other"), valid_from: Optional[dt.date] = Form(None),
                          valid_to: Optional[dt.date] = Form(None), muni: Municipality = Depends(tenant),
                          user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Upload a .txt, .md or .html file (up to 2 MB)."""
    need_perm(user, "can_manage_kb")
    _check_dates(valid_from, valid_to)
    name = (file.filename or "document").strip()
    if not name.lower().endswith(UPLOAD_SUFFIXES):
        raise HTTPException(415, "Upload a .txt, .md or .html file")
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "The file is larger than 2 MB")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("cp1250", errors="replace")
    page_title = None
    if name.lower().endswith((".html", ".htm")):
        page_title, text = kb.html_to_text(text)
    try:
        doc = kb.add_document(db, muni.id, title or page_title or name.rsplit(".", 1)[0], text, source_type="file",
                              file_path=name, visibility=visibility, doc_type=doc_type, valid_from=valid_from,
                              valid_to=valid_to, user_id=user.id)
    except kb.KbError as exc:
        raise HTTPException(422, str(exc))
    audit(db, user, "add_kb_document", muni.id, "kb_document", doc.id, {"title": doc.title, "file": name})
    db.commit()
    return ser.kb_document(doc, db.scalar(select(func.count()).select_from(KbChunk)
                                          .where(KbChunk.document_id == doc.id)))


@router.get("/kb/search", tags=["knowledge base"])
def search_kb(q: str = Query(min_length=2, max_length=300), k: int = Query(8, ge=1, le=30),
              on_date: Optional[dt.date] = None, muni: Municipality = Depends(tenant),
              db: Session = Depends(get_db)):
    hits = kb.search(db, muni.id, q, k, on_date)
    return [{"chunk_id": c.id, "document_id": c.document_id, "document_title": c.document.title,
             "visibility": c.document.visibility, "heading": c.heading, "text": c.text, "score": score}
            for c, score in hits]


@router.get("/kb/documents/{document_id}", tags=["knowledge base"])
def get_document(document_id: int, muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    doc = _document(db, muni, document_id)
    chunks = db.scalars(select(KbChunk).where(KbChunk.document_id == doc.id).order_by(KbChunk.chunk_index)).all()
    return {**ser.kb_document(doc, len(chunks)),
            "passages": [{"id": c.id, "index": c.chunk_index, "heading": c.heading, "text": c.text} for c in chunks]}


@router.delete("/kb/documents/{document_id}", tags=["knowledge base"])
def delete_document(document_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    need_perm(user, "can_manage_kb")
    doc = _document(db, muni, document_id)
    audit(db, user, "delete_kb_document", muni.id, "kb_document", doc.id, {"title": doc.title})
    kb.delete_document(db, doc)
    return {"ok": True}
