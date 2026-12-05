"""The hourly analysis run: tone, claims, fact check, flags, then account and pattern checks."""
from __future__ import annotations

from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..analyzers.base import CATEGORIES, HARMS, URGENT, category_from_tone, tier_for_category
from ..analyzers.base import (REPLY_STANCES, STANCES, TONE_LABELS, Analyzer, AnalyzerRefusal, ChunkInput, ItemInput,
                              ItemResult)
from ..config import get_settings
from ..textutil import full_text, is_czech
from ..models import (AnalysisRun, Claim, ClaimEvidence, ContentAnalysis, ContentItem, Flag, KbChunk, Municipality,
                      Source, utcnow)
from . import accounts, claim_groups, images, kb, patterns, protect


ANALYZERS = {
    "rules": "Keyword baseline. Offline, free, explainable; reads word lists, not meaning.",
    "claude": "Claude through the Anthropic API. Needs ANTHROPIC_API_KEY.",
    "openai": "Any OpenAI-compatible service or local server. Needs CIVSHIELD_OPENAI_MODEL and, for OpenAI "
              "itself, OPENAI_API_KEY.",
    "gemini": "Google Gemini. Needs CIVSHIELD_GEMINI_MODEL and GEMINI_API_KEY.",
    "claude-cli": "The Claude Code command-line tool, using the Claude subscription signed in on this computer. "
                  "For trying things out; slow.",
}


def get_analyzer(name: Optional[str] = None) -> Analyzer:
    name = name or get_settings().analyzer
    if name == "rules":
        from ..analyzers.rules import RuleAnalyzer
        return RuleAnalyzer()
    if name == "claude":
        from ..analyzers.claude import ClaudeAnalyzer
        return ClaudeAnalyzer()
    if name == "openai":
        from ..analyzers.providers import OpenAICompatAnalyzer
        return OpenAICompatAnalyzer()
    if name == "gemini":
        from ..analyzers.providers import GeminiAnalyzer
        return GeminiAnalyzer()
    if name == "claude-cli":
        from ..analyzers.providers import ClaudeCliAnalyzer
        return ClaudeCliAnalyzer()
    raise ValueError(f"Unknown analyzer '{name}'. Choose one of: {', '.join(ANALYZERS)}")


def available_analyzers() -> list[dict]:
    """Which analyzers can start with the current settings. Keys are checked for presence, never shown."""
    import os
    import shutil

    s = get_settings()
    ready = {
        "rules": True,
        "claude": bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN")),
        "openai": bool(s.openai_model) and bool(os.getenv("CIVSHIELD_OPENAI_API_KEY") or os.getenv("OPENAI_API_KEY")
                                                or "api.openai.com" not in s.openai_base_url),
        "gemini": bool(s.gemini_model) and bool(os.getenv("CIVSHIELD_GEMINI_API_KEY") or os.getenv("GEMINI_API_KEY")
                                                or os.getenv("GOOGLE_API_KEY")),
        "claude-cli": bool(s.claude_cli_path or shutil.which("claude")),
    }
    return [{"name": n, "description": d, "configured": ready[n], "default": n == s.analyzer}
            for n, d in ANALYZERS.items()]


def reset_for_reanalysis(db: Session, municipality_id: int) -> int:
    """Queue everything again, for example after switching analyzer.

    Flags nobody has reviewed are removed so they are not raised twice. Flags a person
    confirmed, escalated or dismissed stay as they are.
    """
    for flag in db.scalars(select(Flag).where(Flag.municipality_id == municipality_id, Flag.origin == "ai",
                                              Flag.status == "open")):
        db.delete(flag)
    items = db.scalars(select(ContentItem).where(ContentItem.municipality_id == municipality_id,
                                                 ContentItem.analysis_status.in_(("done", "error")))).all()
    for item in items:
        item.analysis_status = "pending"
    db.commit()
    return len(items)


FLAG_TYPE = {"threat": "threat", "personal_insult": "offensive", "private_info": "private_info", "spam": "spam"}


def _add_flag(db: Session, item: ContentItem, flag_type: str, tier: str, severity: int, reason: str,
              claim: Optional[Claim] = None, category: str = "false_or_repeated_claim",
              triggers: Optional[list] = None) -> bool:
    exists = db.scalar(select(Flag.id).where(Flag.content_id == item.id, Flag.flag_type == flag_type))
    if exists:
        return False
    db.add(Flag(municipality_id=item.municipality_id, content_id=item.id, claim_id=claim.id if claim else None,
                flag_type=flag_type, tier=tier, severity=severity, reason=reason, origin="ai",
                category=category, urgent=category in URGENT, triggers=triggers or []))
    return True


def _store_result(db: Session, run: AnalysisRun, analyzer: Analyzer, item: ContentItem, res: ItemResult,
                  protected_id: Optional[int] = None, on_official_channel: bool = False) -> bool:
    """Write one item's analysis, claims and flags. Returns True when the item was flagged."""
    s = get_settings()
    level = max(0, min(4, int(res.tone_level)))
    category = res.category if res.category in CATEGORIES else category_from_tone(level)
    if level == 4:
        category = "threat"                 # a threat is never filed under anything milder
    triggers = list(res.triggers or [])
    analysis = ContentAnalysis(content_id=item.id, run_id=run.id, tone_level=level, tone_label=TONE_LABELS[level],
                               target=res.target, is_municipal_topic=res.is_municipal_topic, topic=res.topic,
                               rationale=res.rationale, confidence=res.confidence,
                               stance=res.stance if res.stance in STANCES else "neutral",
                               reply_stance=res.reply_stance if res.reply_stance in REPLY_STANCES else "not_a_reply",
                               harm=res.harm if res.harm in HARMS else "none", protected_person_id=protected_id,
                               category=category, urgent=category in URGENT, triggers=triggers)
    db.add(analysis)
    db.flush()
    flagged = False
    confident = res.confidence >= s.low_confidence      # low confidence goes to a person without a flag

    # Abuse is flagged only when it concerns the municipality: aimed at a representative, their family or
    # the municipality, naming a protected person, written on an official channel, or about a municipal
    # matter. Residents insulting each other is not this tool's business; the category is still recorded.
    # Threats and private details are always flagged, whoever they concern. Criticism and rude political
    # talk are protected speech: labelled, never flagged.
    concerns_municipality = (res.target in ("mayor", "official", "municipality", "family")
                             or protected_id is not None or on_official_channel or res.is_municipal_topic)
    if category in FLAG_TYPE and confident and (category in URGENT or concerns_municipality):
        tier = tier_for_category(category, level, res.target, res.harm, protected=protected_id is not None)
        label = {"threat": TONE_LABELS[4], "personal_insult": TONE_LABELS[max(2, min(level, 3))],
                 "private_info": "Reveals private details", "spam": "Spam or a scam"}[category]
        reason = f"{label}. {res.rationale}"
        if protected_id is not None:
            reason += " Names a person on the list of protected people."
        if any(isinstance(m, dict) and m.get("text") for m in (item.media or [])):
            reason += " The words inside the attached picture were read as well."
        flagged |= _add_flag(db, item, FLAG_TYPE[category], tier, 4 if category in URGENT else max(level, 2), reason,
                             category=category, triggers=triggers)

    # fact check: only for items about the municipality
    if res.is_municipal_topic:
        for c in res.claims:
            hits = kb.search(db, item.municipality_id, c.claim_text, s.kb_top_k, on_date=item.posted_at.date())
            chunks = [ChunkInput(ch.id, ch.document.title, ch.heading, ch.text) for ch, _ in hits]
            verdict = analyzer.judge_claim(c, chunks)
            claim = Claim(content_id=item.id, analysis_id=analysis.id, claim_text=c.claim_text, quote=c.quote,
                          is_specific=c.is_specific, verdict=verdict.verdict, explanation=verdict.explanation,
                          confidence=verdict.confidence)
            db.add(claim)
            db.flush()
            first_quote, first_title = None, None
            for ev in verdict.evidence:
                chunk = db.get(KbChunk, ev.chunk_id)
                if chunk is None or chunk.municipality_id != item.municipality_id:
                    continue
                db.add(ClaimEvidence(claim_id=claim.id, kb_chunk_id=chunk.id, relation=ev.relation, quote=ev.quote,
                                     document_title=chunk.document.title,
                                     document_visibility=chunk.document.visibility))
                if first_quote is None:
                    first_quote, first_title = ev.quote, chunk.document.title
            if verdict.verdict in ("contradicted", "no_source") and (c.is_specific or verdict.verdict == "contradicted"):
                try:
                    claim_groups.assign(db, claim)      # the same rumour in other words joins one group
                except Exception:
                    import logging; logging.getLogger("civshield").exception("claim grouping failed")
            if verdict.confidence < s.low_confidence:
                continue
            words = [c.quote] if c.quote and c.quote.lower() in (item.text or "").lower() else []
            if verdict.verdict == "contradicted" and first_quote:
                flagged |= _add_flag(
                    db, item, "contradicts_official_data", "blue", 2,
                    f"The claim “{c.claim_text}” does not match “{first_title}”, which says: "
                    f"“{first_quote}”. {verdict.explanation}", claim, triggers=words)
            elif verdict.verdict == "no_source" and c.is_specific:
                flagged |= _add_flag(
                    db, item, "no_source", "blue", 1,
                    f"No source in the knowledge base for the specific claim “{c.claim_text}”. "
                    "This is a gap in the documents, not proof that the claim is false.", claim, triggers=words)
            if verdict.verdict in ("contradicted", "no_source") and analysis.category in ("criticism", "rude_political"):
                analysis.category = "false_or_repeated_claim"
    return flagged


def run_analysis(db: Session, municipality_id: int, trigger: str = "manual",
                 analyzer: Optional[Analyzer] = None, limit: int = 2000) -> AnalysisRun:
    """Analyse every pending item of one municipality and refresh the derived tables."""
    s = get_settings()
    analyzer = analyzer or get_analyzer()
    # the town page's and the mayor's own posts become evidence for checking claims
    from . import official_posts
    try:
        official_posts.sync(db, municipality_id)
    except Exception:
        import logging; logging.getLogger("civshield").exception("official posts sync failed")
    run = AnalysisRun(municipality_id=municipality_id, trigger=trigger, analyzer=analyzer.name,
                      model=analyzer.model, prompt_version=analyzer.prompt_version)
    db.add(run)
    db.commit()

    items = db.scalars(select(ContentItem).where(ContentItem.municipality_id == municipality_id,
                                                 ContentItem.analysis_status == "pending")
                       .order_by(ContentItem.posted_at).limit(limit)).all()
    official_sources = set(db.scalars(select(Source.id).where(Source.municipality_id == municipality_id,
                                                              Source.is_official.is_(True))))
    errors: list[str] = []
    flagged_items = 0
    protected = protect.matcher_for(db, municipality_id)
    profile_owner = dict(db.execute(select(Source.id, Source.protected_person_id).where(
        Source.municipality_id == municipality_id, Source.protected_person_id.is_not(None))).all())
    touched_authors: set[int] = set()

    # The analyzers read Czech only. Anything else is set aside for a person and never flagged.
    images.read_missing(db, items)                      # words inside pictures count as part of the item
    foreign = [it for it in items if not is_czech(full_text(it.text, it.media))]
    if foreign:
        for it in foreign:
            it.analysis_status = "not_czech"
        db.commit()
        items = [it for it in items if it.analysis_status == "pending"]

    for start in range(0, len(items), s.classify_batch):
        batch = items[start:start + s.classify_batch]
        inputs = []
        for it in batch:
            parent = db.get(ContentItem, it.parent_id) if it.parent_id else None
            root = db.get(ContentItem, it.root_post_id) if it.root_post_id else None
            inputs.append(ItemInput(id=it.id, kind=it.kind, text=full_text(it.text, it.media),
                                    parent_text=parent.text if parent and parent.kind == "comment" else None,
                                    post_text=root.text if root else None,
                                    on_official_channel=it.source_id in official_sources))
        try:
            results = {r.item_id: r for r in analyzer.classify(inputs)}
        except AnalyzerRefusal as exc:
            results = {}
            errors.append(str(exc))
        except Exception as exc:  # one failed batch must not lose the whole run
            db.rollback()
            errors.append(f"{exc.__class__.__name__}: {exc}"[:300])
            for it in batch:
                it.analysis_status = "error"
            db.commit()
            continue
        for it in batch:
            res = results.get(it.id)
            if res is None:
                it.analysis_status = "error"      # declined or missing: left for a person
                continue
            try:
                # a comment on a protected person's own profile concerns that person, named or not
                who = protected.find(full_text(it.text, it.media)) or profile_owner.get(it.source_id)
                if _store_result(db, run, analyzer, it, res, who, it.source_id in official_sources):
                    flagged_items += 1
                    touched_authors.add(it.author_id)
                it.analysis_status = "done"
                run.items_scanned += 1
                db.commit()
            except Exception as exc:
                db.rollback()
                errors.append(f"item {it.id}: {exc.__class__.__name__}: {exc}"[:300])
                it.analysis_status = "error"
                db.commit()

    accounts.recompute_stats(db, municipality_id)
    accounts.open_reviews(db, municipality_id)
    patterns.detect(db, municipality_id)
    try:                                       # drafts for new rumours, then any automatic replies
        claim_groups.refresh_drafts(db, municipality_id)
        from . import fb_actions
        fb_actions.auto_reply(db, municipality_id)
    except Exception:
        import logging; logging.getLogger("civshield").exception("drafts or automatic replies failed")

    run.items_flagged = flagged_items
    run.input_tokens, run.output_tokens = analyzer.input_tokens, analyzer.output_tokens
    run.finished_at = utcnow()
    if errors:
        run.status = "partial" if run.items_scanned else "error"
        run.error = "; ".join(errors)[:2000]
    else:
        run.status = "ok"
    db.commit()
    return run


def run_all(db: Session, trigger: str = "hourly") -> list[AnalysisRun]:
    ids = db.scalars(select(Municipality.id).where(Municipality.status == "active")).all()
    return [run_analysis(db, mid, trigger) for mid in ids]
