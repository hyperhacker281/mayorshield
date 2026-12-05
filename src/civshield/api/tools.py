"""What a mayor does after the flags: evidence files, answering a claim that is spreading,
and reading activity against the calendar of elections and council meetings."""
from __future__ import annotations

import datetime as dt
import re
from collections import Counter, defaultdict
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import audit, current_user, need_reviewer, tenant
from ..models import (Author, CalendarEvent, Claim, ContentAnalysis, Source, ContentItem, EvidencePackage, Flag,
                      KbChunk, Municipality, PatternAlert, User, utcnow)
from ..services import evidence
from ..textutil import norm
from . import serializers as ser

router = APIRouter(prefix="/api")


# ---------------------------------------------------------------- evidence files

def _package(p: EvidencePackage) -> dict:
    return {"id": p.id, "title": p.title, "sha256": p.sha256, "items": len(p.content_ids or []),
            "created_at": ser.iso(p.created_at), "created_by": p.created_by,
            "pdf": (p.file_path or "").endswith(".pdf")}


@router.post("/flags/{flag_id}/evidence", status_code=201, tags=["evidence"])
def make_evidence(flag_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """Build an evidence file for one flagged item: the saved text and picture, where and when, the thread,
    the reason, the decision, and other flagged items by the same account. Returned as one HTML page."""
    need_reviewer(user)
    flag = db.get(Flag, flag_id)
    if flag is None or flag.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    pkg = evidence.build(db, flag, muni, user)
    audit(db, user, "export_evidence", muni.id, "flag", flag.id, {"package": pkg.id, "sha256": pkg.sha256})
    db.commit()
    return {**_package(pkg), "html": evidence.read(pkg)}


@router.get("/evidence", tags=["evidence"])
def list_evidence(muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    need_reviewer(user)
    return [_package(p) for p in db.scalars(select(EvidencePackage).where(EvidencePackage.municipality_id == muni.id)
                                            .order_by(EvidencePackage.id.desc()))]


@router.delete("/evidence/{package_id}", tags=["evidence"])
def delete_evidence(package_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """Remove an evidence file from the server, for example one made by mistake or one holding a real name
    that is no longer needed. Mayor only. The audit log keeps the fact that it existed, with its checksum."""
    from pathlib import Path
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor can delete an evidence file")
    pkg = db.get(EvidencePackage, package_id)
    if pkg is None or pkg.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    if pkg.file_path and Path(pkg.file_path).is_file() and Path(pkg.file_path).parent.name == "evidence":
        Path(pkg.file_path).unlink()
    audit(db, user, "delete_evidence", muni.id, "evidence_package", pkg.id, {"sha256": pkg.sha256})
    db.delete(pkg)
    db.commit()
    return {"ok": True}


@router.get("/evidence/{package_id}", tags=["evidence"])
def get_evidence(package_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    need_reviewer(user)
    pkg = db.get(EvidencePackage, package_id)
    if pkg is None or pkg.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    if (pkg.file_path or "").endswith(".pdf"):
        return {**_package(pkg), "html": None}
    page = evidence.read(pkg)
    if page is None:
        raise HTTPException(410, "The file of this evidence package is no longer on the server")
    audit(db, user, "open_evidence", muni.id, "evidence_package", pkg.id)
    db.commit()
    return {**_package(pkg), "html": page}


# ---------------------------------------------------------------- claims that are spreading

def _fact_card(muni: Municipality, claim: str, title: str, quote: str, link: Optional[str], public: bool) -> str:
    """A short public notice. Facts and their source only: no names, no judgement of anyone, no campaigning."""
    if not public:
        return (f"Na pravou míru: v diskusích se objevuje tvrzení „{claim}“. Podle záznamů obce tento údaj neodpovídá "
                f"skutečnosti. Správné údaje rádi sdělíme na úřadě.\n{muni.name}")
    where = f"Celý dokument: {link}" if link else "Dokument je veřejný a je k nahlédnutí na úřadě."
    return (f"Na pravou míru: v diskusích se objevuje tvrzení „{claim}“.\n"
            f"V dokumentu „{title}“ je uvedeno: „{quote}“\n{where}\n{muni.name}")


@router.get("/rumours", tags=["rapid response"])
def rumours(days: int = Query(60, ge=1, le=365), muni: Municipality = Depends(tenant),
            user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Claims that keep being repeated: how many posts carry each one, from how many accounts, how fast,
    and a draft notice the municipality can publish. The system publishes nothing."""
    need_reviewer(user)
    now = utcnow()
    since = now - dt.timedelta(days=days)
    rows = db.execute(select(Flag, Claim, ContentItem).join(Claim, Flag.claim_id == Claim.id)
                      .join(ContentItem, Flag.content_id == ContentItem.id)
                      .where(Flag.municipality_id == muni.id, Flag.status != "dismissed",
                             Flag.flag_type.in_(("contradicts_official_data", "no_source")),
                             ContentItem.posted_at >= since).order_by(ContentItem.posted_at)).all()
    groups: dict[tuple, list] = defaultdict(list)
    for flag, claim, item in rows:
        ev = next((e for e in claim.evidence if e.relation == "contradicts"), None)
        # the same claim: against the same document, or word for word the same where no document covers it
        key = ("doc", ev.document_title) if ev is not None else ("text", " ".join(re.findall(r"\w+", norm(claim.claim_text))))
        groups[key].append((flag, claim, item, ev))
    out = []
    for key, members in groups.items():
        # the wording and the passage seen most often stand for the group
        _, claim, _, ev = max(members, key=lambda m: sum(1 for x in members if x[3] is not None and m[3] is not None
                                                          and x[3].quote == m[3].quote))
        times = [i.posted_at for _, _, i, _ in members]
        accounts = {i.author_id for _, _, i, _ in members}
        chunk = db.get(KbChunk, ev.kb_chunk_id) if ev is not None and ev.kb_chunk_id else None
        link = chunk.document.url if chunk is not None and chunk.document.url else None
        public = ev is not None and ev.document_visibility == "public"
        span_h = max((times[-1] - times[0]).total_seconds() / 3600, 1)
        out.append({
            "kind": "contradicts_records" if ev is not None else "no_source",
            "claim": claim.quote or claim.claim_text, "items": len(members), "accounts": len(accounts),
            "first_at": ser.iso(times[0]), "last_at": ser.iso(times[-1]),
            "last_24h": sum(1 for t in times if t >= now - dt.timedelta(hours=24)),
            "last_7d": sum(1 for t in times if t >= now - dt.timedelta(days=7)),
            "per_day": round(len(members) / (span_h / 24), 1) if len(members) > 1 else None,
            "sources": sorted({i.source.name for _, _, i, _ in members}),
            "content_ids": [i.id for _, _, i, _ in members][-6:],
            "document": ({"title": ev.document_title, "quote": ev.quote, "public": public, "url": link} if ev else None),
            "fact_card": (_fact_card(muni, claim.quote or claim.claim_text, ev.document_title, ev.quote, link, public)
                          if ev is not None else None),
        })
    out.sort(key=lambda r: (-r["last_24h"], -r["last_7d"], -r["items"], r["first_at"]))
    return {"days": days, "claims": out}


# ---------------------------------------------------------------- calendar

KINDS = Literal["election", "council", "other"]
# dates published by the Ministry of the Interior; later elections are added once their dates are announced
KNOWN_EVENTS = [
    {"kind": "election", "title": "Volby do zastupitelstev obcí a 1. kolo voleb do Senátu", "date": dt.date(2026, 10, 9),
     "end_date": dt.date(2026, 10, 10), "source_url": "https://mv.gov.cz/volby/"},
]


class EventIn(BaseModel):
    kind: KINDS
    title: str = Field(min_length=2, max_length=300)
    date: dt.date
    end_date: Optional[dt.date] = None
    source_url: Optional[str] = Field(None, max_length=500)


def _event(e: CalendarEvent) -> dict:
    return {"id": e.id, "kind": e.kind, "title": e.title, "date": e.date.isoformat(),
            "end_date": e.end_date.isoformat() if e.end_date else None, "source_url": e.source_url,
            "national": e.municipality_id is None}


def _events(db: Session, muni: Municipality) -> list[CalendarEvent]:
    if not db.scalar(select(CalendarEvent.id).where(CalendarEvent.municipality_id.is_(None)).limit(1)):
        for known in KNOWN_EVENTS:
            db.add(CalendarEvent(municipality_id=None, **known))
        db.commit()
    return list(db.scalars(select(CalendarEvent).where(
        (CalendarEvent.municipality_id == muni.id) | CalendarEvent.municipality_id.is_(None)).order_by(CalendarEvent.date)))


@router.get("/calendar", tags=["trends"])
def calendar(muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    return [_event(e) for e in _events(db, muni)]


@router.post("/calendar", status_code=201, tags=["trends"])
def add_event(body: EventIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    need_reviewer(user)
    if body.end_date and body.end_date < body.date:
        raise HTTPException(422, "The end date is before the start date")
    e = CalendarEvent(municipality_id=muni.id, kind=body.kind, title=body.title.strip(), date=body.date,
                      end_date=body.end_date, source_url=body.source_url, created_by=user.id)
    db.add(e)
    db.commit()
    return _event(e)


@router.delete("/calendar/{event_id}", tags=["trends"])
def remove_event(event_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    need_reviewer(user)
    e = db.get(CalendarEvent, event_id)
    if e is None or e.municipality_id != muni.id:
        raise HTTPException(404, "Only an event your municipality added can be removed")
    db.delete(e)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- activity over time

def _monday(d: dt.date) -> dt.date:
    return d - dt.timedelta(days=d.weekday())


@router.get("/trends", tags=["trends"])
def trends(weeks: int = Query(12, ge=1, le=260), since: Optional[dt.date] = None, until: Optional[dt.date] = None,
           muni: Municipality = Depends(tenant), db: Session = Depends(get_db)):
    """Activity per week, set against elections and council meetings. Counts only: nothing here says how
    anyone votes or which side a person or a group is on."""
    today = utcnow().date()
    last = min(until or today, today) if until else today
    if since:
        start = _monday(min(since, last))
        weeks = min(260, (_monday(last) - start).days // 7 + 1)
    else:
        start = _monday(last) - dt.timedelta(weeks=weeks - 1)
    since = dt.datetime.combine(start, dt.time())
    end = dt.datetime.combine(last + dt.timedelta(days=1), dt.time())
    official = set(db.scalars(select(Author.id).where(Author.municipality_id == muni.id, Author.is_official.is_(True))))
    items = [r for r in db.execute(select(ContentItem.id, ContentItem.kind, ContentItem.author_id, ContentItem.posted_at)
                                   .where(ContentItem.municipality_id == muni.id, ContentItem.posted_at >= since,
                                          ContentItem.posted_at < end))
             if r[2] not in official]
    ids = [r[0] for r in items]
    tone: dict[int, int] = {}
    topic: dict[int, str] = {}
    flagged: set[int] = set()
    if ids:
        for cid, level, top in db.execute(select(ContentAnalysis.content_id, ContentAnalysis.tone_level, ContentAnalysis.topic)
                                          .where(ContentAnalysis.content_id.in_(ids)).order_by(ContentAnalysis.id)):
            tone[cid] = level
            topic[cid] = (top or "").strip()
        flagged = set(db.scalars(select(Flag.content_id).where(Flag.content_id.in_(ids), Flag.status != "dismissed")))
    first_seen = dict(db.execute(select(Author.id, Author.first_seen_at).where(Author.municipality_id == muni.id)).all())

    week_rows: dict[dt.date, dict] = {start + dt.timedelta(weeks=n): {"posts": 0, "comments": 0, "people": set(),
                                                                       "analysed": 0, "hostile": 0, "flagged": 0}
                                      for n in range(weeks)}
    for cid, kind, author_id, at in items:
        w = week_rows.get(_monday(at.date()))
        if w is None:
            continue
        w["posts" if kind == "post" else "comments"] += 1
        w["people"].add(author_id)
        if cid in tone:
            w["analysed"] += 1
            w["hostile"] += tone[cid] >= 2
        w["flagged"] += cid in flagged
    # A fetched group brings a handful of older posts with it. Weeks from before the first fetch therefore hold
    # only a sample, and are shown but never compared with anything.
    first_fetch = db.scalar(select(func.min(ContentItem.fetched_at)).join(Source, ContentItem.source_id == Source.id)
                            .where(ContentItem.municipality_id == muni.id,
                                   Source.access_mode.in_(("scraper", "page_api"))))
    complete_from = _monday(first_fetch.date()) if first_fetch else None
    series = []
    for monday, w in week_rows.items():
        new = sum(1 for a in w["people"] if first_seen.get(a) and _monday(first_seen[a].date()) == monday)
        series.append({"week": monday.isoformat(), "posts": w["posts"], "comments": w["comments"],
                       "items": w["posts"] + w["comments"], "people": len(w["people"]), "new_people": new,
                       "hostile_share": round(w["hostile"] / w["analysed"], 3) if w["analysed"] else None,
                       "flagged": w["flagged"], "partial": bool(complete_from and monday < complete_from)})
    with_data = [s for s in series if s["items"]]
    usable = {s["week"]: s for s in with_data if not s["partial"]}

    # each event: the four weeks before it against the weeks that are neither just before nor just after any event
    events = _events(db, muni)
    marks = [(e, _monday(e.date)) for e in events]

    def near(week: dt.date) -> bool:
        return any(m - dt.timedelta(weeks=4) <= week <= m + dt.timedelta(weeks=2) for _, m in marks)

    calm = [s["items"] for s in usable.values() if not near(dt.date.fromisoformat(s["week"]))]
    baseline = sum(calm) / len(calm) if calm else None
    by_week = usable
    event_rows = []
    multipliers = []
    for e, monday in marks:
        before = [by_week[w.isoformat()]["items"] for n in range(1, 5)
                  if (w := monday - dt.timedelta(weeks=n)).isoformat() in by_week]
        after = [by_week[w.isoformat()]["items"] for n in range(1, 3)
                 if (w := monday + dt.timedelta(weeks=n)).isoformat() in by_week]
        # a comparison needs at least two full weeks before the date and two calm weeks to compare with
        ratio = round((sum(before) / len(before)) / baseline, 1) if len(before) >= 2 and len(calm) >= 2 else None
        if ratio and e.kind == "election" and monday <= _monday(today):
            multipliers.append(ratio)
        event_rows.append({**_event(e), "days_away": (e.date - today).days,
                           "weeks_before_with_data": len(before), "weeks_after_with_data": len(after),
                           "avg_before": round(sum(before) / len(before), 1) if before else None,
                           "avg_after": round(sum(after) / len(after), 1) if after else None,
                           "times_normal": ratio})
    upcoming = next((r for r in event_rows if r["kind"] == "election" and r["days_away"] >= 0), None)
    expectation = {
        "baseline_per_week": round(baseline, 1) if baseline else None,
        "times_normal": round(sum(multipliers) / len(multipliers), 1) if multipliers else None,
        "based_on_elections": len(multipliers),
        "next_election": upcoming,
        "enough_data": bool(multipliers),
    }

    # subjects: the last two weeks against the two before
    cut = dt.datetime.combine(today - dt.timedelta(days=14), dt.time())
    older = dt.datetime.combine(today - dt.timedelta(days=28), dt.time())
    recent, prev = Counter(), Counter()
    for cid, _, _, at in items:
        t = topic.get(cid)
        if not t or at < older or t.lower() in ("empty post", "none", "n/a"):
            continue
        (recent if at >= cut else prev)[t.lower()] += 1
    topics = [{"topic": t, "recent": n, "before": prev.get(t, 0)} for t, n in recent.most_common(40)]
    topics.sort(key=lambda r: (-(r["recent"] - r["before"]), -r["recent"]))

    alerts = Counter(db.scalars(select(PatternAlert.alert_type).where(PatternAlert.municipality_id == muni.id,
                                                                      PatternAlert.status == "open")))
    return {"weeks": weeks, "since": start.isoformat(), "until": last.isoformat(), "series": series, "weeks_with_data": len(with_data),
            "complete_from": complete_from.isoformat() if complete_from else None, "events": event_rows,
            "expectation": expectation, "topics": topics[:8],
            "warnings": {"open_alerts": dict(alerts)}}
