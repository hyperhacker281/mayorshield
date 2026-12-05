"""What the municipality itself said on Facebook counts as evidence when claims are checked.

Before each analysis, posts and comments written by an official account (the town's own page) and posts on the
mayor's own profile (a protected person of relation "self", read with signed consent) are copied into the
knowledge base as "statement" documents. Claims in other people's comments are then compared with them, just
like documents and websites, and a verdict quotes the post it rests on."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Author, ContentItem, KbDocument, ProtectedPerson, Source
from . import kb


def _key(item: ContentItem) -> str:
    return item.permalink or f"item:{item.id}"


def sync(db: Session, municipality_id: int) -> int:
    official_authors = set(db.scalars(select(Author.id).where(Author.municipality_id == municipality_id,
                                                              Author.is_official.is_(True))))
    mayor_sources = {}
    for src, person in db.execute(select(Source, ProtectedPerson).join(ProtectedPerson, Source.protected_person_id == ProtectedPerson.id)
                                  .where(Source.municipality_id == municipality_id, Source.kind == "profile",
                                         ProtectedPerson.relation == "self")):
        mayor_sources[src.id] = person.name
    items = db.scalars(select(ContentItem).where(ContentItem.municipality_id == municipality_id,
                                                 ContentItem.is_deleted_upstream.is_(False))).all()
    have = set(db.scalars(select(KbDocument.url).where(KbDocument.municipality_id == municipality_id,
                                                       KbDocument.doc_type == "statement")))
    added = 0
    for it in items:
        if len((it.text or "").strip()) < 20:
            continue
        by_page = it.author_id in official_authors
        by_mayor = it.kind == "post" and it.source_id in mayor_sources
        if not (by_page or by_mayor) or _key(it) in have:
            continue
        who = "Oficiální stránka obce" if by_page else f"Starosta/ka ({mayor_sources[it.source_id]})"
        title = f"{who}, {it.posted_at:%d.%m.%Y}: {it.text.strip()[:70]}"
        try:
            kb.add_document(db, municipality_id, title, it.text, source_type="post", url=_key(it), visibility="public",
                            doc_type="statement", valid_from=it.posted_at.date())
            added += 1
        except kb.KbError:
            pass
    if added:
        db.commit()
    return added
