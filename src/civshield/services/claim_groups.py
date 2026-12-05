"""Claim groups: comments repeating the same claim, grouped by meaning, so the rumour is answered once.

A claim joins the group whose vector is closest when the cosine similarity is at least 0.82. Vectors come
from the multilingual sentence model in the MayorDesk API next door. When that service cannot be reached,
a hashed bag of word stems stands in (stricter wording overlap, own threshold), so grouping keeps working.

Each group gets a reply drafted from the town's own facts in three tones: neutral (věcně), warm (vlídně)
and brief (stručně), always with a link to the source.
"""
from __future__ import annotations

import hashlib
import logging
import math
import os
import re
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Claim, ClaimEvidence, ClaimGroup, ContentItem, KbChunk, KbDocument, utcnow
from ..textutil import quantities, stems

log = logging.getLogger("civshield")
THRESHOLD = 0.82            # sentence model
THRESHOLD_HASHED = 0.6      # fallback: share of the same word stems
TONES = ("neutral", "warm", "brief")
TONE_CS = {"neutral": "věcně", "warm": "vlídně", "brief": "stručně"}


# ---------------------------------------------------------------- vectors

def _hashed(text: str, dim: int = 256) -> list[float]:
    v = [0.0] * dim
    for s in stems(text):
        h = int(hashlib.md5(s.encode()).hexdigest(), 16)
        v[h % dim] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def embed(texts: list[str]) -> tuple[list[list[float]], str]:
    url, key = os.getenv("CIVSHIELD_EMBED_URL", ""), os.getenv("CIVSHIELD_EMBED_KEY", "")
    if url and key:
        try:
            import httpx
            r = httpx.post(url, json={"texts": texts}, headers={"X-Internal-Key": key}, timeout=60)
            r.raise_for_status()
            data = r.json()
            if data.get("kind") == "model":
                return data["vectors"], "model"
        except Exception as exc:
            log.warning("embedding service unavailable, using word overlap: %s", exc)
    return [_hashed(t) for t in texts], "hashed"


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


# ---------------------------------------------------------------- grouping

def assign(db: Session, claim: Claim) -> ClaimGroup:
    item = db.get(ContentItem, claim.content_id)
    mid = item.municipality_id
    [vec], kind = embed([claim.claim_text])
    groups = db.scalars(select(ClaimGroup).where(ClaimGroup.municipality_id == mid, ClaimGroup.status != "dismissed")
                        .order_by(ClaimGroup.last_at.desc()).limit(400)).all()
    best, score = None, 0.0
    for g in groups:
        if g.embed_kind != kind or not g.embedding:
            continue
        sim = cosine(vec, g.embedding)
        if sim > score:
            best, score = g, sim
    if best is None or score < (THRESHOLD if kind == "model" else THRESHOLD_HASHED):
        best = ClaimGroup(municipality_id=mid, title=claim.claim_text[:1000], embedding=vec, embed_kind=kind,
                          verdict=claim.verdict, members=0, first_at=item.posted_at, last_at=item.posted_at)
        db.add(best)
        db.flush()
    else:
        n = best.members or 1
        best.embedding = [(x * n + y) / (n + 1) for x, y in zip(best.embedding, vec)]
    best.members = (best.members or 0) + 1
    best.last_at = max(best.last_at or item.posted_at, item.posted_at)
    best.first_at = min(best.first_at or item.posted_at, item.posted_at)
    if claim.verdict == "contradicted":
        if best.verdict != "contradicted":
            best.drafts = None               # a document now speaks to it: draft again
        best.verdict = "contradicted"
    claim.group_id = best.id
    return best


# ---------------------------------------------------------------- facts and drafts

def facts(db: Session, group: ClaimGroup) -> list[dict]:
    """Public passages that contradict or support the group's claims, with a link where there is one."""
    rows = db.execute(select(ClaimEvidence, KbDocument).join(Claim, Claim.id == ClaimEvidence.claim_id)
                      .join(KbChunk, KbChunk.id == ClaimEvidence.kb_chunk_id)
                      .join(KbDocument, KbDocument.id == KbChunk.document_id)
                      .where(Claim.group_id == group.id, KbDocument.visibility == "public")
                      .order_by(ClaimEvidence.relation.desc())).all()
    out, seen = [], set()
    for ev, doc in rows:
        if ev.quote in seen:
            continue
        seen.add(ev.quote)
        out.append({"title": doc.title, "url": doc.url, "quote": ev.quote, "relation": ev.relation})
    return out[:4]


def numbers_ok(draft: str, facts_: list[dict], claim: str = "") -> bool:
    """A draft may only use amounts that appear in the facts it was written from (or in the claim it answers)."""
    allowed: set[float] = set()
    for f in facts_:
        allowed |= quantities(f["quote"])
    allowed |= quantities(claim)
    return quantities(draft) <= allowed


def _link(f: dict) -> str:
    return f["url"] or f["title"]


def template(tone: str, group: ClaimGroup, facts_: list[dict]) -> str:
    if not facts_:
        base = ("k tomuto tvrzení zatím nemáme v dokumentech obce podklad. Ověřujeme ho; pokud k němu máte "
                "doklady, pošlete je prosím na obecní úřad.")
        return {"neutral": f"Dobrý den, {base}", "warm": f"Dobrý den, děkujeme za podnět. {base} Rádi vše vysvětlíme.",
                "brief": "Toto tvrzení ověřujeme, zatím k němu nemáme podklad."}[tone]
    f = facts_[0]
    fact = f["quote"].strip().rstrip(".") + "."
    src = _link(f)
    return {"neutral": f"Dobrý den, podle dokumentu „{f['title']}“: {fact} Zdroj: {src}",
            "warm": (f"Dobrý den, děkujeme, že se o dění v obci zajímáte. Rádi uvádíme fakta: {fact} "
                     f"Vše si můžete ověřit zde: {src} Kdybyste měli další otázky, napište nám."),
            "brief": f"{fact} Zdroj: {src}"}[tone]


TONE_HINT = {
    "neutral": "Tone: matter-of-fact (věcně). Plain statement of the facts, polite greeting, no emotion.",
    "warm": "Tone: friendly (vlídně). Thank the person for their interest, explain kindly, invite questions.",
    "brief": "Tone: short (stručně). One or two sentences, at most 200 characters, still polite.",
}
SYSTEM_DRAFT = """You write a public reply from a Czech municipality to comments that repeat a claim. Write in \
Czech. Use ONLY the facts given; never add a number, date or name that is not in them. Never accuse, never \
name or mention the commenters, never discuss motives or politics. End with the source link exactly as given. \
Return only the reply text."""


def _llm(tone: str, group: ClaimGroup, facts_: list[dict]) -> Optional[str]:
    s = get_settings()
    if s.analyzer != "openai" or not s.openai_model:
        return None
    key = os.getenv("CIVSHIELD_OPENAI_API_KEY") or os.getenv("OPENAI_API_KEY") or "none"
    facts_text = "\n".join(f"- {f['quote']} (source: {_link(f)})" for f in facts_)
    try:
        import httpx
        r = httpx.post(s.openai_base_url.rstrip("/") + "/chat/completions", timeout=60,
                       headers={"Authorization": f"Bearer {key}"},
                       json={"model": s.openai_model, "temperature": 0.3, "max_tokens": 300, "messages": [
                           {"role": "system", "content": SYSTEM_DRAFT + "\n" + TONE_HINT[tone]},
                           {"role": "user", "content": f"Claim people repeat: {group.title}\nFacts:\n{facts_text}"}]})
        r.raise_for_status()
        text = (r.json()["choices"][0]["message"]["content"] or "").strip().strip('"')
        text = re.sub(r"^```\w*\s*|\s*```$", "", text).strip()
        return text or None
    except Exception as exc:
        log.warning("reply draft by the model failed: %s", exc)
        return None


def draft(db: Session, group: ClaimGroup, tone: str) -> str:
    facts_ = facts(db, group)
    text = _llm(tone, group, facts_) if facts_ else None
    if text and facts_:
        src = _link(facts_[0])
        if src not in text:
            text = f"{text.rstrip()} Zdroj: {src}"
        if not numbers_ok(text, facts_, group.title) or len(text) > 1200:
            text = None
    return text or template(tone, group, facts_)


def refresh_drafts(db: Session, municipality_id: int, limit: int = 10) -> int:
    groups = db.scalars(select(ClaimGroup).where(ClaimGroup.municipality_id == municipality_id,
                                                 ClaimGroup.status == "open", ClaimGroup.drafts.is_(None))
                        .order_by(ClaimGroup.last_at.desc()).limit(limit)).all()
    for g in groups:
        g.sources = [{"title": f["title"], "url": f["url"], "quote": f["quote"]} for f in facts(db, g)]
        g.drafts = {t: draft(db, g, t) for t in TONES}
        db.commit()
    return len(groups)


def reply_text(group: ClaimGroup) -> Optional[str]:
    """What gets posted: the text a person approved, otherwise the draft in the chosen tone."""
    return group.answer or (group.drafts or {}).get(group.tone or "neutral")


def touch(group: ClaimGroup) -> None:
    group.last_at = group.last_at or utcnow()
