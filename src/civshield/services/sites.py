"""Official websites: pages of the municipality that are read again on a schedule.

Each page becomes a public document in the knowledge base, so claims in comments are checked
against it the same way as against an uploaded document. When the page changes, the old
text is replaced.
"""
from __future__ import annotations

import datetime as dt
import hashlib
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import KbDocument, OfficialSite, utcnow
from . import kb


def refresh(db: Session, site: OfficialSite) -> OfficialSite:
    """Read the page now. Keeps the previous text when the page cannot be read."""
    site.last_fetched_at = utcnow()
    try:
        title, text = kb.fetch_url_text(site.url)
        text = (text or "").strip()
        if not text:
            raise kb.KbError("The page has no readable text")
    except Exception as exc:          # a site that is down must not stop the others
        site.status, site.last_error = "error", str(exc)[:300]
        db.commit()
        return site
    old = db.get(KbDocument, site.kb_document_id) if site.kb_document_id else None
    digest = hashlib.sha256(text.encode()).hexdigest()
    if old is None or old.content_hash != digest:
        if old is not None:
            site.kb_document_id = None
            db.flush()
            kb.delete_document(db, old)
        doc = kb.add_document(db, site.municipality_id, site.title or title or site.url, text, source_type="url",
                              url=site.url, visibility="public",
                              doc_type="website" if (site.trust or "official") == "official" else "trusted", user_id=site.added_by)
        site.kb_document_id = doc.id
    site.title = site.title or title
    site.status, site.last_error = "ok", None
    db.commit()
    return site


def refresh_due(db: Session, now: Optional[dt.datetime] = None) -> int:
    """Called by the background job: read every site whose turn has come."""
    now = now or utcnow()
    done = 0
    for site in db.scalars(select(OfficialSite)).all():
        last = site.last_fetched_at
        if last is None or now - last >= dt.timedelta(hours=max(1, site.refresh_hours)):
            refresh(db, site)
            done += 1
    return done
