"""Turn database rows into the JSON the API returns. Author names pass through one gate here."""
from __future__ import annotations

import datetime as dt
from typing import Iterable, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..deps import MANAGER_PERMISSIONS, has_perm
from ..models import (AccountReview, AnalysisRun, Author, AuthorStats, Claim, ContentAnalysis, ContentItem, Flag,
                      IngestRun, KbDocument, Municipality, PatternAlert, Source, User)


def iso(value) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, dt.datetime):
        return value.replace(microsecond=0).isoformat() + "Z"
    return value.isoformat()


def municipality(m: Municipality) -> dict:
    return {"id": m.id, "name": m.name, "region": m.region, "population": m.population,
            "office_size": m.office_size, "status": m.status, "created_at": iso(m.created_at)}


def user(u: User) -> dict:
    out = {"id": u.id, "email": u.email, "full_name": u.full_name, "role": u.role,
           "municipality_id": u.municipality_id, "is_active": u.is_active,
           "last_login_at": iso(u.last_login_at), "created_at": iso(u.created_at)}
    if u.role == "manager":
        out["permissions"] = {p: bool(getattr(u, p)) for p in MANAGER_PERMISSIONS}
    return out


def _fetching(source_id: int) -> bool:
    from ..services.ingest import RUNNING
    return source_id in RUNNING


def source(s: Source) -> dict:
    return {"id": s.id, "municipality_id": s.municipality_id, "platform": s.platform, "kind": s.kind,
            "is_official": s.is_official, "municipality_is_admin": s.municipality_is_admin,
            "external_id": s.external_id, "name": s.name, "url": s.url, "access_mode": s.access_mode,
            "status": s.status, "last_synced_at": iso(s.last_synced_at), "created_at": iso(s.created_at),
            "scraper_provider": s.scraper_provider, "fetch_limit": s.fetch_limit, "fetch_comments": s.fetch_comments,
            "comments_limit": s.comments_limit, "fetch_every_hours": s.fetch_every_hours,
            "recheck_posts": s.recheck_posts,
            "fetch_from": s.fetch_from.isoformat() if s.fetch_from else None,
            "fetch_until": s.fetch_until.isoformat() if s.fetch_until else None,
            "backfill_state": s.backfill_state, "fetching": _fetching(s.id),
            "protected_person_id": s.protected_person_id, "consent_confirmed_at": iso(s.consent_confirmed_at)}


def ingest_run(r: IngestRun) -> dict:
    return {"id": r.id, "source_id": r.source_id, "started_at": iso(r.started_at), "finished_at": iso(r.finished_at),
            "items_new": r.items_new, "items_updated": r.items_updated, "status": r.status, "error": r.error,
            "paid_results": r.paid_results, "cost_usd": round(r.cost_usd or 0.0, 4), "events": r.events}


def author(a: Author, viewer: User, stats: Optional[AuthorStats] = None) -> dict:
    """Managers without `can_view_authors` get a pseudonym. The municipality's own page is always named."""
    from sqlalchemy.orm import object_session

    from ..services import masking
    on = masking.masking_on(object_session(a), a.municipality_id)
    masked = on and not masking.sees_name(a, viewer)
    visible = not masked and (a.is_official or on or has_perm(viewer, "can_view_authors"))
    label = a.display_name if visible else (masking.stand_in(a) if masked else a.pseudonym)
    out = {"id": a.id, "label": label, "pseudonymised": not visible, "masked": masked,
           # only the mayor may lift the mask, one account at a time, with a reason
           "can_reveal": masked and viewer.role == "mayor",
           "revealed_until": iso(masking.reveal_expires(a, viewer)) if on and visible
           and not a.is_official else None,
           "account_type": a.account_type, "is_official": a.is_official,
           "first_seen_at": iso(a.first_seen_at), "last_seen_at": iso(a.last_seen_at)}
    if visible:
        from ..services.accounts import profile_link
        out["profile_url"] = profile_link(a)
    if stats is not None:
        out["stats"] = author_stats(stats)
    return out


def author_stats(s: AuthorStats) -> dict:
    return {"window_days": s.window_days, "items_total": s.items_total, "flags_ai": s.flags_ai,
            "flags_confirmed": s.flags_confirmed, "confirmed_red": s.confirmed_red,
            "confirmed_threats": s.confirmed_threats, "confirmed_contradicted": s.confirmed_contradicted,
            "active_days": s.active_days, "ai_threats": s.ai_threats, "ai_offensive": s.ai_offensive,
            "ai_contradicted": s.ai_contradicted, "ai_no_source": s.ai_no_source,
            "items_at_officials": s.items_at_officials,
            "stance": {"supportive": s.stance_supportive, "critical": s.stance_critical,
                       "hostile": s.stance_hostile, "neutral": s.stance_neutral},
            "backs_flagged": s.backs_flagged, "counters_flagged": s.counters_flagged,
            "updated_at": iso(s.updated_at)}


def analysis(a: ContentAnalysis) -> dict:
    return {"id": a.id, "run_id": a.run_id, "tone_level": a.tone_level, "tone_label": a.tone_label,
            "target": a.target, "is_municipal_topic": a.is_municipal_topic, "topic": a.topic,
            "rationale": a.rationale, "confidence": a.confidence, "stance": a.stance,
            "reply_stance": a.reply_stance, "harm": a.harm, "protected_person_id": a.protected_person_id,
            "category": a.category or _tone_category(a.tone_level), "urgent": bool(a.urgent) or a.tone_level == 4,
            "triggers": a.triggers or [], "created_at": iso(a.created_at)}


def _tone_category(level: int) -> str:
    from ..analyzers.base import category_from_tone
    return category_from_tone(level)


def claim(c: Claim) -> dict:
    return {"id": c.id, "content_id": c.content_id, "claim_text": c.claim_text, "quote": c.quote,
            "is_specific": c.is_specific, "verdict": c.verdict, "explanation": c.explanation,
            "confidence": c.confidence,
            "evidence": [{"id": e.id, "kb_chunk_id": e.kb_chunk_id, "relation": e.relation, "quote": e.quote,
                          "document_title": e.document_title, "document_visibility": e.document_visibility}
                         for e in c.evidence]}


def _masked(item: ContentItem, text, viewer: User):
    from sqlalchemy.orm import object_session

    from ..services import masking
    db = object_session(item)
    return masking.mask_text(db, item.municipality_id, text, viewer) if db is not None else text


def _pictures_hidden(item: ContentItem, viewer: User) -> bool:
    """Pictures can show names and faces, so they stay behind a click while the author is masked."""
    from ..services import masking
    from sqlalchemy.orm import object_session
    return (bool(item.media) and masking.masking_on(object_session(item), item.municipality_id)
            and not masking.sees_name(item.author, viewer))


def content(item: ContentItem, viewer: User, latest: Optional[ContentAnalysis] = None,
            flags: Optional[Iterable[Flag]] = None) -> dict:
    out = {"id": item.id, "kind": item.kind, "source": {"id": item.source.id, "name": item.source.name,
                                                         "kind": item.source.kind,
                                                         "is_official": item.source.is_official},
           "parent_id": item.parent_id, "root_post_id": item.root_post_id,
           "author": author(item.author, viewer), "text": _masked(item, item.text, viewer),
           "permalink": item.permalink, "pictures_hidden": _pictures_hidden(item, viewer),
           "posted_at": iso(item.posted_at), "fetched_at": iso(item.fetched_at),
           "reactions_count": item.reactions_count, "comments_count": item.comments_count,
           "shares_count": item.shares_count, "capture_hash": item.capture_hash,
           "is_deleted_upstream": item.is_deleted_upstream, "analysis_status": item.analysis_status,
           # a hand-written English version, present only in the synthetic demo feed
           "media": item.media or [],
           "text_en": item.raw.get("text_en") if isinstance(item.raw, dict) else None}
    if latest is not None:
        out["analysis"] = analysis(latest)
    if flags is not None:
        out["flags"] = [{"id": f.id, "flag_type": f.flag_type, "tier": f.tier, "severity": f.severity,
                         "status": f.status, "reason": _masked(item, f.reason, viewer), "origin": f.origin}
                        for f in flags]
    if "analysis" in out and out["analysis"].get("rationale"):
        out["analysis"]["rationale"] = _masked(item, out["analysis"]["rationale"], viewer)
    return out


def content_bulk(db: Session, items: list[ContentItem], viewer: User) -> list[dict]:
    """Serialise a page of items with their latest analysis and flags in two queries."""
    ids = [i.id for i in items]
    latest: dict[int, ContentAnalysis] = {}
    by_item: dict[int, list[Flag]] = {i: [] for i in ids}
    if ids:
        for a in db.scalars(select(ContentAnalysis).where(ContentAnalysis.content_id.in_(ids))
                            .order_by(ContentAnalysis.id)):
            latest[a.content_id] = a
        for f in db.scalars(select(Flag).where(Flag.content_id.in_(ids)).order_by(Flag.severity.desc())):
            by_item[f.content_id].append(f)
    return [content(i, viewer, latest.get(i.id), by_item[i.id]) for i in items]


_FLAG_CATEGORY = {"threat": "threat", "offensive": "personal_insult", "private_info": "private_info", "spam": "spam"}


def flag(f: Flag, viewer: User, with_content: bool = True) -> dict:
    out = {"id": f.id, "municipality_id": f.municipality_id, "content_id": f.content_id, "claim_id": f.claim_id,
           "flag_type": f.flag_type, "tier": f.tier, "severity": f.severity,
           "reason": _masked(f.content, f.reason, viewer),
           "origin": f.origin, "status": f.status, "reviewed_by": f.reviewed_by,
           "reviewed_at": iso(f.reviewed_at), "review_note": f.review_note, "created_at": iso(f.created_at),
           "category": f.category or _FLAG_CATEGORY.get(f.flag_type, "false_or_repeated_claim"),
           "urgent": bool(f.urgent) or f.flag_type == "threat", "triggers": f.triggers or [],
           "hide_status": f.hide_status or "none"}
    if with_content:
        out["content"] = content(f.content, viewer)
    if f.claim is not None:
        out["claim"] = claim(f.claim)
    return out


def kb_document(d: KbDocument, chunks: Optional[int] = None) -> dict:
    out = {"id": d.id, "municipality_id": d.municipality_id, "title": d.title, "source_type": d.source_type,
           "url": d.url, "visibility": d.visibility, "doc_type": d.doc_type, "valid_from": iso(d.valid_from),
           "valid_to": iso(d.valid_to), "status": d.status, "content_hash": d.content_hash,
           "uploaded_by": d.uploaded_by, "created_at": iso(d.created_at)}
    if chunks is not None:
        out["chunks"] = chunks
    return out


def analysis_run(r: AnalysisRun) -> dict:
    return {"id": r.id, "municipality_id": r.municipality_id, "trigger": r.trigger, "analyzer": r.analyzer,
            "model": r.model, "prompt_version": r.prompt_version, "started_at": iso(r.started_at),
            "finished_at": iso(r.finished_at), "items_scanned": r.items_scanned, "items_flagged": r.items_flagged,
            "input_tokens": r.input_tokens, "output_tokens": r.output_tokens, "status": r.status, "error": r.error}


def account_review(r: AccountReview, viewer: User) -> dict:
    return {"id": r.id, "municipality_id": r.municipality_id, "author": author(r.author, viewer),
            "trigger_rule": r.trigger_rule, "evidence": r.evidence, "suggested_action": r.suggested_action,
            "status": r.status, "decision": r.decision, "decided_by": r.decided_by, "decided_at": iso(r.decided_at),
            "note": r.note, "expires_at": iso(r.expires_at), "created_at": iso(r.created_at)}


def alert(a: PatternAlert) -> dict:
    return {"id": a.id, "municipality_id": a.municipality_id, "alert_type": a.alert_type, "source_id": a.source_id,
            "window_start": iso(a.window_start), "window_end": iso(a.window_end), "metrics": a.metrics,
            "content_ids": a.content_ids, "explanation": a.explanation, "status": a.status,
            "created_at": iso(a.created_at)}
