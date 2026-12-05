"""Write fetched posts and comments into the database."""
from __future__ import annotations

import datetime as dt
from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..connectors import ConnectorError, RawAuthor, RawItem, connector_for
from ..models import Author, ContentItem, IngestRun, Source, utcnow
from ..textutil import payload_hash, text_hash


def upsert_author(db: Session, source: Source, raw: RawAuthor, seen_at: dt.datetime) -> Author:
    author = db.scalar(select(Author).where(Author.municipality_id == source.municipality_id,
                                            Author.platform == source.platform,
                                            Author.external_id == raw.external_id))
    if author is None:
        n = db.scalar(select(func.count()).select_from(Author)
                      .where(Author.municipality_id == source.municipality_id)) or 0
        author = Author(municipality_id=source.municipality_id, platform=source.platform,
                        external_id=raw.external_id, display_name=raw.display_name,
                        profile_url=raw.profile_url, pseudonym=f"Account {n + 1}",
                        account_type=raw.account_type, is_official=raw.is_official,
                        first_seen_at=seen_at, last_seen_at=seen_at)
        db.add(author)
        db.flush()
    else:
        author.display_name = raw.display_name
        author.profile_url = raw.profile_url or author.profile_url
        author.is_official = author.is_official or raw.is_official
        author.first_seen_at = min(author.first_seen_at, seen_at)
        author.last_seen_at = max(author.last_seen_at, seen_at)
    return author


def store_item(db: Session, source: Source, raw: RawItem) -> tuple[ContentItem, bool]:
    """Insert one item, or update it if we already hold it. Returns (item, created)."""
    author = upsert_author(db, source, raw.author, raw.posted_at)
    existing = db.scalar(select(ContentItem).where(ContentItem.source_id == source.id,
                                                   ContentItem.external_id == raw.external_id))
    if existing is not None:
        existing.reactions_count = raw.reactions_count
        existing.shares_count = raw.shares_count
        if raw.comments_upstream is not None:
            existing.comments_upstream = raw.comments_upstream
        if raw.comments_seen is not None:
            existing.comments_seen = raw.comments_seen
        if existing.text != raw.text:                 # edited upstream: analyse the new wording
            existing.text = raw.text
            existing.text_hash = text_hash(raw.text)
            existing.analysis_status = "pending"
        return existing, False

    parent = None
    if raw.parent_external_id:
        parent = db.scalar(select(ContentItem).where(ContentItem.source_id == source.id,
                                                     ContentItem.external_id == raw.parent_external_id))
    payload = {"external_id": raw.external_id, "kind": raw.kind, "text": raw.text,
               "author": raw.author.external_id, "posted_at": raw.posted_at.isoformat(),
               "parent": raw.parent_external_id, "permalink": raw.permalink}
    item = ContentItem(
        municipality_id=source.municipality_id, source_id=source.id, kind=raw.kind,
        external_id=raw.external_id, parent_id=parent.id if parent else None,
        root_post_id=(parent.root_post_id or parent.id) if parent else None,
        author_id=author.id, text=raw.text, permalink=raw.permalink, media=raw.media or [],
        posted_at=raw.posted_at, reactions_count=raw.reactions_count, shares_count=raw.shares_count,
        comments_upstream=raw.comments_upstream, comments_seen=raw.comments_seen,
        text_hash=text_hash(raw.text), capture_hash=payload_hash(payload), raw=raw.raw or payload,
        # the municipality's own posts are context, not something to analyse
        analysis_status="skipped" if author.is_official else "pending",
    )
    db.add(item)
    db.flush()
    if parent is not None:
        root = db.get(ContentItem, item.root_post_id)
        if root is not None:
            root.comments_count = (root.comments_count or 0) + 1
    return item, True


def sync_source(db: Session, source: Source, now: Optional[dt.datetime] = None) -> IngestRun:
    """Pull whatever is new for one source and record the run."""
    now = now or utcnow()
    run = IngestRun(source_id=source.id, started_at=utcnow(), items_new=0, items_updated=0)
    db.add(run)
    try:
        connector = connector_for(source)
        items, cursor = connector.fetch_new(source, source.sync_cursor, now)
        run.paid_results = getattr(connector, "paid", 0)
        run.cost_usd = getattr(connector, "cost_usd", 0.0)
        run.events = getattr(connector, "events", None)
        for raw in items:
            _, created = store_item(db, source, raw)
            if created:
                run.items_new += 1
            else:
                run.items_updated += 1
        if source.access_mode in ("scraper", "page_api"):
            # the platform's picture addresses expire, so keep a copy while they still work
            from . import images
            db.flush()
            images.keep_copies(db, list(db.scalars(select(ContentItem).where(
                ContentItem.source_id == source.id, ContentItem.fetched_at >= run.started_at))))
        source.sync_cursor = cursor
        source.last_synced_at = utcnow()
        if source.status == "error":
            source.status = "active"
    except ConnectorError as exc:
        run.status, run.error = "error", str(exc)
        # what was charged before it failed still counts
        run.paid_results = getattr(connector, "paid", 0) if "connector" in locals() else 0
        run.cost_usd = getattr(connector, "cost_usd", 0.0) if "connector" in locals() else 0.0
        run.events = getattr(connector, "events", None) if "connector" in locals() else None
        source.status = "error"
    run.finished_at = utcnow()
    db.commit()
    return run


RUNNING: set[int] = set()          # sources being fetched in the background right now


def sync_in_background(source_id: int) -> bool:
    """A paid read can take many minutes, so it runs apart from the request. False if it already runs."""
    import threading

    from .. import db as database
    if source_id in RUNNING:
        return False
    RUNNING.add(source_id)

    def work():
        try:
            with database.SessionLocal() as db:
                src = db.get(Source, source_id)
                if src is not None:
                    sync_source(db, src)
                    from . import analysis
                    try:
                        analysis.run_analysis(db, src.municipality_id, trigger="manual")
                    except Exception:  # noqa: BLE001 - the hourly run picks it up
                        pass
        finally:
            RUNNING.discard(source_id)
    threading.Thread(target=work, daemon=True).start()
    return True


def sync_all(db: Session, municipality_id: Optional[int] = None, now: Optional[dt.datetime] = None) -> list[IngestRun]:
    q = select(Source).where(Source.status != "paused", Source.access_mode != "manual_capture")
    if municipality_id is not None:
        q = q.where(Source.municipality_id == municipality_id)
    # a real page is fetched only once its mayor has saved an access key and the key passed its test
    from ..models import PlatformConnection
    ready = set(db.scalars(select(PlatformConnection.source_id).where(PlatformConnection.status == "ok")))
    from .. import scrapers
    out = []
    for s in db.scalars(q).all():
        if s.id in RUNNING:
            continue
        if s.access_mode == "page_api" and s.id not in ready:
            continue
        if s.access_mode == "scraper":
            # paid: only on its own schedule, never just because the background job came round
            if not s.fetch_every_hours or scrapers.why_not(db, s):
                continue
            # a period with an end in the past is complete: no more automatic fetching
            if s.fetch_until and s.fetch_until < (now or utcnow()).date() and s.last_synced_at \
                    and s.last_synced_at.date() > s.fetch_until:
                continue
            if s.last_synced_at and (now or utcnow()) - s.last_synced_at < dt.timedelta(hours=s.fetch_every_hours):
                continue
        RUNNING.add(s.id)
        try:
            out.append(sync_source(db, s, now))
        finally:
            RUNNING.discard(s.id)
    return out
