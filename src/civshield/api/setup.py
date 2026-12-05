"""What a mayor sets up: the people to look out for, official websites, and Facebook page connections."""
from __future__ import annotations

import datetime as dt

from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import audit, current_user, tenant
from ..models import Municipality, ProtectedPerson, User
from . import serializers as ser

router = APIRouter(prefix="/api")

RELATIONS = Literal["self", "family", "official", "other"]


def _mayor_only(user: User) -> None:
    if user.role not in ("mayor", "admin"):
        raise HTTPException(403, "Only the mayor can change this")


# ---------------------------------------------------------------- protected people

class ProtectedIn(BaseModel):
    name: str = Field(min_length=3, max_length=200)
    relation: RELATIONS = "family"
    aliases: list[str] = Field(default_factory=list, max_length=10)
    note: Optional[str] = Field(None, max_length=1000)
    profile_url: Optional[str] = Field(None, max_length=500)


class ProtectedPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=3, max_length=200)
    relation: Optional[RELATIONS] = None
    aliases: Optional[list[str]] = Field(None, max_length=10)
    note: Optional[str] = Field(None, max_length=1000)
    is_active: Optional[bool] = None
    profile_url: Optional[str] = Field(None, max_length=500)


def _fb_url(url: str) -> tuple[str, str]:
    """A Facebook address -> (clean url, external id); same rule as the watch list."""
    import re
    from urllib.parse import urlparse
    parsed = urlparse(url.strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not (host == "facebook.com" or host.endswith(".facebook.com")):
        raise HTTPException(422, "The profile address must be a Facebook address starting with https://")
    ext = "fb:" + re.sub(r"[^A-Za-z0-9._-]+", "-", (parsed.path.strip("/") + ("-" + parsed.query if "id=" in parsed.query else "")))[:110]
    return url.strip(), ext


def _profile_source(db: Session, p: ProtectedPerson):
    from ..models import Source
    return db.scalar(select(Source).where(Source.protected_person_id == p.id, Source.kind == "profile"))


def _set_profile(db: Session, muni: Municipality, user: User, p: ProtectedPerson, url: Optional[str]) -> None:
    """The person's own Facebook profile on the watch list (read via Apify every 24 h, only with signed consent).
    An empty address takes it off the list."""
    from ..models import Source, utcnow
    src = _profile_source(db, p)
    if not url:
        if src is not None:
            src.status = "paused"
        return
    clean, ext = _fb_url(url)
    clash = db.scalar(select(Source).where(Source.municipality_id == muni.id, Source.platform == "facebook",
                                           Source.external_id == ext))
    if clash is not None and (src is None or clash.id != src.id):
        raise HTTPException(409, "This Facebook address is already on the watch list")
    if src is None:
        src = Source(municipality_id=muni.id, kind="profile", platform="facebook", access_mode="scraper",
                     scraper_provider="apify", fetch_limit=5, fetch_comments=True, comments_limit=50,
                     fetch_every_hours=24, recheck_posts=5, added_by=user.id, protected_person_id=p.id,
                     fetch_from=utcnow().date() - dt.timedelta(days=365))
        db.add(src)
    src.name, src.url, src.external_id, src.status = p.name, clean, ext, "active"
    src.consent_confirmed_at = utcnow() if p.consent_file else None
    src.consent_confirmed_by = p.consent_uploaded_by if p.consent_file else None


def _protected(p: ProtectedPerson) -> dict:
    return {"id": p.id, "name": p.name, "relation": p.relation, "aliases": p.aliases or [], "note": p.note,
            "is_active": p.is_active, "created_at": ser.iso(p.created_at),
            "consent": {"uploaded_at": ser.iso(p.consent_uploaded_at), "sha256": p.consent_sha256} if p.consent_file else None,
            "profile": _profile_info(p)}


def _profile_info(p: ProtectedPerson):
    from sqlalchemy.orm import object_session
    from ..models import Source
    db = object_session(p)
    src = db.scalar(select(Source).where(Source.protected_person_id == p.id, Source.kind == "profile")) if db else None
    if src is None or src.status == "paused" and not src.url:
        return None
    from ..scrapers import why_not
    return {"url": src.url, "status": src.status, "last_synced_at": ser.iso(src.last_synced_at),
            "every_hours": src.fetch_every_hours, "blocked": why_not(db, src) if src.status == "active" else "paused"}


def _clean(aliases: list[str]) -> list[str]:
    return [a.strip()[:200] for a in aliases if a and len(a.strip()) >= 3]


@router.get("/protected-people", tags=["protected people"])
def list_protected(muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """The people this municipality asked to look out for. Assistants see the list; the mayor changes it."""
    rows = db.scalars(select(ProtectedPerson).where(ProtectedPerson.municipality_id == muni.id)
                      .order_by(ProtectedPerson.relation != "self", ProtectedPerson.id)).all()
    return [_protected(p) for p in rows]


@router.post("/protected-people", status_code=201, tags=["protected people"])
def add_protected(body: ProtectedIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """Name a person to look out for. Only the name is stored; no profile is read."""
    _mayor_only(user)
    p = ProtectedPerson(municipality_id=muni.id, name=body.name.strip(), relation=body.relation,
                        aliases=_clean(body.aliases), note=body.note, created_by=user.id)
    db.add(p)
    db.flush()
    if body.profile_url:
        _set_profile(db, muni, user, p, body.profile_url)
    audit(db, user, "add_protected_person", muni.id, "protected_person", p.id, {"relation": p.relation})
    db.commit()
    return _protected(p)


@router.patch("/protected-people/{person_id}", tags=["protected people"])
def update_protected(person_id: int, body: ProtectedPatch, muni: Municipality = Depends(tenant),
                     user: User = Depends(current_user), db: Session = Depends(get_db)):
    _mayor_only(user)
    p = db.get(ProtectedPerson, person_id)
    if p is None or p.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    changes = body.model_dump(exclude_unset=True)
    if "aliases" in changes:
        changes["aliases"] = _clean(changes["aliases"] or [])
    if "name" in changes:
        changes["name"] = changes["name"].strip()
    if "profile_url" in changes:
        _set_profile(db, muni, user, p, changes.pop("profile_url"))
    for k, v in changes.items():
        setattr(p, k, v)
    audit(db, user, "update_protected_person", muni.id, "protected_person", p.id, {"fields": sorted(changes)})
    db.commit()
    return _protected(p)


CONSENT_MAX = 10 * 1024 * 1024


def _consent_dir(muni_id: int):
    from ..services.images import MEDIA_DIR
    d = MEDIA_DIR / "consents" / str(muni_id)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _person_or_404(db: Session, muni: Municipality, person_id: int) -> ProtectedPerson:
    p = db.get(ProtectedPerson, person_id)
    if p is None or p.municipality_id != muni.id:
        raise HTTPException(404, "Person not found")
    return p


def _set_profile_consent(db: Session, p: ProtectedPerson, user_id: Optional[int]) -> int:
    """Every profile source of this person follows the consent document: on with it, stopped without it."""
    from ..models import Source, utcnow
    rows = db.scalars(select(Source).where(Source.protected_person_id == p.id, Source.kind == "profile")).all()
    for s in rows:
        s.consent_confirmed_at = utcnow() if user_id else None
        s.consent_confirmed_by = user_id
    return len(rows)


@router.post("/protected-people/{person_id}/consent", tags=["protected people"])
async def upload_consent(person_id: int, file: UploadFile = File(...), muni: Municipality = Depends(tenant),
                         user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The person's signed written consent (PDF) to have their own Facebook profile watched for abuse.
    Until it is uploaded, a profile of this person can be on the watch list but is never fetched."""
    import hashlib
    from ..models import utcnow
    _mayor_only(user)
    p = _person_or_404(db, muni, person_id)
    data = await file.read(CONSENT_MAX + 1)
    if len(data) > CONSENT_MAX:
        raise HTTPException(413, "The PDF is larger than 10 MB")
    if not data.startswith(b"%PDF"):
        raise HTTPException(422, "Upload the signed consent as a PDF file")
    sha = hashlib.sha256(data).hexdigest()
    path = _consent_dir(muni.id) / f"person-{p.id}-{sha[:16]}.pdf"
    path.write_bytes(data)
    if p.consent_file and p.consent_file != str(path):
        try:
            __import__("os").remove(p.consent_file)
        except OSError:
            pass
    p.consent_file, p.consent_sha256, p.consent_uploaded_at, p.consent_uploaded_by = str(path), sha, utcnow(), user.id
    n = _set_profile_consent(db, p, user.id)
    audit(db, user, "upload_consent", muni.id, "protected_person", p.id, {"sha256": sha, "profiles": n})
    db.commit()
    return _protected(p)


@router.get("/protected-people/{person_id}/consent", tags=["protected people"])
def download_consent(person_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    _mayor_only(user)
    p = _person_or_404(db, muni, person_id)
    if not p.consent_file:
        raise HTTPException(404, "No consent has been uploaded for this person")
    audit(db, user, "view_consent", muni.id, "protected_person", p.id, {})
    db.commit()
    return FileResponse(p.consent_file, media_type="application/pdf", filename=f"souhlas-{p.id}.pdf")


@router.delete("/protected-people/{person_id}/consent", tags=["protected people"])
def withdraw_consent(person_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    """The person withdrew consent: the document is deleted and their profile is not fetched any more."""
    _mayor_only(user)
    p = _person_or_404(db, muni, person_id)
    if p.consent_file:
        try:
            __import__("os").remove(p.consent_file)
        except OSError:
            pass
    p.consent_file = p.consent_sha256 = p.consent_uploaded_at = p.consent_uploaded_by = None
    n = _set_profile_consent(db, p, None)
    audit(db, user, "withdraw_consent", muni.id, "protected_person", p.id, {"profiles": n})
    db.commit()
    return _protected(p)


@router.delete("/protected-people/{person_id}", tags=["protected people"])
def delete_protected(person_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    _mayor_only(user)
    p = db.get(ProtectedPerson, person_id)
    if p is None or p.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    from ..models import ContentAnalysis
    for a in db.scalars(select(ContentAnalysis).where(ContentAnalysis.protected_person_id == p.id)):
        a.protected_person_id = None
    audit(db, user, "delete_protected_person", muni.id, "protected_person", p.id)
    db.delete(p)
    db.commit()
    return {"deleted": True, "id": person_id}


# ---------------------------------------------------------------- official websites

class SiteIn(BaseModel):
    url: str = Field(min_length=8, max_length=600, pattern=r"^https?://")
    title: Optional[str] = Field(None, max_length=300)
    refresh_hours: int = Field(24, ge=1, le=24 * 30)
    trust: Literal["official", "trusted"] = "official"


def _site(s) -> dict:
    return {"id": s.id, "url": s.url, "title": s.title, "refresh_hours": s.refresh_hours, "status": s.status,
            "trust": s.trust or "official",
            "last_error": s.last_error, "last_fetched_at": ser.iso(s.last_fetched_at),
            "kb_document_id": s.kb_document_id, "created_at": ser.iso(s.created_at)}


@router.get("/official-sites", tags=["official websites"])
def list_sites(muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    from ..models import OfficialSite
    return [_site(s) for s in db.scalars(select(OfficialSite).where(OfficialSite.municipality_id == muni.id)
                                         .order_by(OfficialSite.id))]


@router.post("/official-sites", status_code=201, tags=["official websites"])
def add_site(body: SiteIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    """Add a page of the municipality's own website. It is read at once and again every `refresh_hours`."""
    from ..deps import need_perm
    from ..models import OfficialSite
    from ..services import kb, sites
    need_perm(user, "can_manage_kb")
    url = body.url.strip()
    if db.scalar(select(OfficialSite.id).where(OfficialSite.municipality_id == muni.id, OfficialSite.url == url)):
        raise HTTPException(409, "This address is already on the list")
    # an address on this machine or a private network is refused before anything is stored;
    # the full check, with name resolution, runs again when the page is read
    import ipaddress
    from urllib.parse import urlparse
    host = urlparse(url).hostname or ""
    try:
        local = not ipaddress.ip_address(host).is_global
    except ValueError:
        local = host == "localhost" or host.endswith((".localhost", ".local", ".internal"))
    if not host or local:
        raise HTTPException(422, "Addresses on private or local networks cannot be added")
    site = OfficialSite(municipality_id=muni.id, trust=body.trust, url=url, title=(body.title or "").strip() or None,
                        refresh_hours=body.refresh_hours, added_by=user.id)
    db.add(site)
    db.flush()
    audit(db, user, "add_official_site", muni.id, "official_site", site.id, {"url": url})
    db.commit()
    return _site(sites.refresh(db, site))


def _own_site(db: Session, muni: Municipality, site_id: int):
    from ..models import OfficialSite
    site = db.get(OfficialSite, site_id)
    if site is None or site.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    return site


@router.post("/official-sites/{site_id}/refresh", tags=["official websites"])
def refresh_site(site_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    """Read the page again now."""
    from ..deps import need_perm
    from ..services import sites
    need_perm(user, "can_manage_kb")
    return _site(sites.refresh(db, _own_site(db, muni, site_id)))


@router.delete("/official-sites/{site_id}", tags=["official websites"])
def delete_site(site_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """Take the page off the list and remove its text from the knowledge base."""
    from ..deps import need_perm
    from ..models import KbDocument
    from ..services import kb
    need_perm(user, "can_manage_kb")
    site = _own_site(db, muni, site_id)
    doc = db.get(KbDocument, site.kb_document_id) if site.kb_document_id else None
    audit(db, user, "delete_official_site", muni.id, "official_site", site.id, {"url": site.url})
    db.delete(site)
    db.flush()
    if doc is not None:
        kb.delete_document(db, doc)
    db.commit()
    return {"deleted": True, "id": site_id}


# ---------------------------------------------------------------- a reply a person may post

@router.get("/flags/{flag_id}/suggested-reply", tags=["flags"])
def suggested_reply(flag_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """A draft answer to a comment whose claim contradicts a municipal document.

    The system never posts anything. A person reads the draft, changes it and posts it themself.
    A private document may be the reason for the draft, but it is never quoted in it.
    """
    from ..deps import need_reviewer
    from ..models import Flag, KbChunk
    need_reviewer(user)
    flag = db.get(Flag, flag_id)
    if flag is None or flag.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    if flag.flag_type != "contradicts_official_data" or flag.claim is None:
        return {"available": False, "reason": "A reply is drafted only for a claim that contradicts a document."}
    evidence = [e for e in flag.claim.evidence if e.relation == "contradicts"] or list(flag.claim.evidence)
    public = [e for e in evidence if e.document_visibility == "public"]
    sign = muni.name
    if public:
        e = public[0]
        chunk = db.get(KbChunk, e.kb_chunk_id) if e.kb_chunk_id else None
        link = chunk.document.url if chunk is not None and chunk.document.url else None
        text = (f"Dobrý den, tento údaj neodpovídá záznamům obce. V dokumentu „{e.document_title}“ je uvedeno: "
                f"„{e.quote}“" + (f" Celý dokument najdete zde: {link}" if link else
                                  " Dokument je veřejný a rádi vám ho na úřadě ukážeme.") + f"\n{sign}")
        return {"available": True, "text": text, "quotes_private_document": False, "rests_on_private_document": False,
                "sources": [{"title": x.document_title, "visibility": x.document_visibility} for x in evidence]}
    text = ("Dobrý den, tento údaj neodpovídá záznamům obce. Správné údaje vám rádi sdělíme na úřadě nebo "
            f"na oficiálních stránkách obce.\n{sign}")
    return {"available": True, "text": text, "quotes_private_document": False, "rests_on_private_document": True,
            "sources": [{"title": x.document_title, "visibility": x.document_visibility} for x in evidence]}


# ---------------------------------------------------------------- Facebook pages the municipality runs

class ConnectionIn(BaseModel):
    page_id: str = Field(min_length=2, max_length=120, pattern=r"^[A-Za-z0-9._-]+$")
    page_name: Optional[str] = Field(None, max_length=300)
    access_token: str = Field(min_length=20, max_length=2000)


class ConnectionPatch(BaseModel):
    page_name: Optional[str] = Field(None, max_length=300)
    auto_reply: Optional[bool] = None
    access_token: Optional[str] = Field(None, min_length=20, max_length=2000)


def _connection(c) -> dict:
    """What the browser may know about a connection. The key itself never leaves the server."""
    return {"id": c.id, "platform": c.platform, "page_id": c.page_id, "page_name": c.page_name,
            "key_ends_with": c.token_hint, "status": c.status, "last_error": c.last_error,
            "last_checked_at": ser.iso(c.last_checked_at), "source_id": c.source_id, "created_at": ser.iso(c.created_at),
            "auto_reply": bool(c.auto_reply) if c.platform == "facebook" else None}


def _own_connection(db: Session, muni: Municipality, connection_id: int):
    from ..models import PlatformConnection
    c = db.get(PlatformConnection, connection_id)
    if c is None or c.municipality_id != muni.id:
        raise HTTPException(404, "Not found")
    return c


def _test(db: Session, c) -> None:
    from ..connectors import ConnectorError, graph_get
    from ..models import utcnow
    from ..services import secretbox
    c.last_checked_at = utcnow()
    try:
        page = graph_get(c.page_id, secretbox.open_(c.token_encrypted), {"fields": "id,name"})
        c.status, c.last_error = "ok", None
        c.page_name = c.page_name or page.get("name")
    except (ConnectorError, secretbox.SecretError) as exc:
        c.status, c.last_error = "error", str(exc)[:300]
    except Exception as exc:                      # no network, a timeout
        c.status, c.last_error = "error", f"Facebook could not be reached: {exc.__class__.__name__}"
    db.commit()


@router.get("/connections", tags=["connections"])
def list_connections(muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    """The Facebook pages this municipality connected. Keys are never returned."""
    from ..models import PlatformConnection
    from ..services import secretbox
    _mayor_only(user)
    rows = db.scalars(select(PlatformConnection).where(PlatformConnection.municipality_id == muni.id)
                      .order_by(PlatformConnection.id)).all()
    return {"can_store_keys": secretbox.available(), "items": [_connection(c) for c in rows]}


@router.post("/connections", status_code=201, tags=["connections"])
def add_connection(body: ConnectionIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """Connect a Facebook page the municipality runs. The key is encrypted, tested at once, and never shown again.

    A municipality may connect several pages, each with its own key. Fetching starts only after a
    successful test.
    """
    from ..models import PlatformConnection, Source
    from ..services import secretbox
    _mayor_only(user)
    if db.scalar(select(PlatformConnection.id).where(PlatformConnection.municipality_id == muni.id,
                                                     PlatformConnection.page_id == body.page_id)):
        raise HTTPException(409, "This page is already connected")
    try:
        sealed = secretbox.seal(body.access_token.strip())
    except secretbox.SecretError as exc:
        raise HTTPException(503, str(exc))
    source = db.scalar(select(Source).where(Source.municipality_id == muni.id, Source.platform == "facebook",
                                            Source.external_id == body.page_id))
    if source is None:
        source = Source(municipality_id=muni.id, kind="page", name=(body.page_name or body.page_id).strip(),
                        external_id=body.page_id, url=f"https://www.facebook.com/{body.page_id}", is_official=True,
                        municipality_is_admin=True, access_mode="page_api", added_by=user.id)
        db.add(source)
        db.flush()
    elif source.access_mode == "mock":
        raise HTTPException(409, "A synthetic source already uses this id")
    else:
        source.access_mode, source.is_official, source.municipality_is_admin = "page_api", True, True
    c = PlatformConnection(municipality_id=muni.id, page_id=body.page_id, page_name=(body.page_name or "").strip() or None,
                           token_encrypted=sealed, token_hint=body.access_token.strip()[-4:], source_id=source.id,
                           added_by=user.id)
    db.add(c)
    db.flush()
    audit(db, user, "add_connection", muni.id, "platform_connection", c.id, {"page_id": c.page_id})
    db.commit()
    _test(db, c)
    return _connection(c)


@router.patch("/connections/{connection_id}", tags=["connections"])
def update_connection(connection_id: int, body: ConnectionPatch, muni: Municipality = Depends(tenant),
                      user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Rename the page or replace its key. A new key is tested at once."""
    from ..services import secretbox
    _mayor_only(user)
    c = _own_connection(db, muni, connection_id)
    if body.page_name is not None:
        c.page_name = body.page_name.strip() or None
    if body.auto_reply is not None:
        c.auto_reply = body.auto_reply
    if body.access_token:
        try:
            c.token_encrypted = secretbox.seal(body.access_token.strip())
        except secretbox.SecretError as exc:
            raise HTTPException(503, str(exc))
        c.token_hint, c.status = body.access_token.strip()[-4:], "untested"
    audit(db, user, "update_connection", muni.id, "platform_connection", c.id,
          {"key_replaced": bool(body.access_token), "auto_reply": body.auto_reply})
    db.commit()
    if body.access_token:
        _test(db, c)
    return _connection(c)


@router.post("/connections/{connection_id}/test", tags=["connections"])
def test_connection(connection_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """Ask Facebook whether the saved key still opens the page."""
    _mayor_only(user)
    c = _own_connection(db, muni, connection_id)
    _test(db, c)
    return _connection(c)


@router.delete("/connections/{connection_id}", tags=["connections"])
def delete_connection(connection_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    """Forget the key. The page stays on the watch list, paused, with what was already fetched."""
    from ..models import Source
    _mayor_only(user)
    c = _own_connection(db, muni, connection_id)
    source = db.get(Source, c.source_id) if c.source_id else None
    if source is not None:
        source.status = "paused"
    audit(db, user, "delete_connection", muni.id, "platform_connection", c.id, {"page_id": c.page_id})
    db.delete(c)
    db.commit()
    return {"deleted": True, "id": connection_id}


# ---------------------------------------------------------------- scraping service (Apify)

class ScraperIn(BaseModel):
    access_token: str = Field(min_length=20, max_length=400)
    monthly_cap: int = Field(2000, ge=10, le=20000)
    monthly_budget_usd: float = Field(5.0, ge=0.1, le=500)


class ScraperPatch(BaseModel):
    monthly_cap: Optional[int] = Field(None, ge=10, le=20000)
    monthly_budget_usd: Optional[float] = Field(None, ge=0.1, le=500)
    permission_confirmed: Optional[bool] = None


def _scraper(db: Session, muni: Municipality) -> dict:
    from .. import scrapers
    from ..services import secretbox
    c = scrapers.connection_for(db, muni.id)
    out = {"can_store_keys": secretbox.available(), "connection": None,
           "limits": {"posts_per_run": scrapers.MAX_POSTS_PER_RUN, "comments_per_run": scrapers.MAX_COMMENTS_PER_RUN}}
    if c is not None:
        out["connection"] = {"provider": "apify", "account": c.page_name, "key_ends_with": c.token_hint,
                             "status": c.status, "last_error": c.last_error,
                             "last_checked_at": ser.iso(c.last_checked_at),
                             "permission_confirmed_at": ser.iso(c.permission_confirmed_at),
                             "monthly_cap": c.monthly_cap, "used_this_month": scrapers.used_this_month(db, muni.id),
                             "monthly_budget_usd": c.monthly_budget_usd,
                             "spent_this_month_usd": round(scrapers.spent_this_month(db, muni.id), 3),
                             "prices_usd": scrapers.PRICE_USD}
    return out


def _test_scraper(db: Session, c) -> None:
    from .. import scrapers
    from ..connectors import ConnectorError
    from ..models import utcnow
    from ..services import secretbox
    c.last_checked_at = utcnow()
    try:
        c.page_name = scrapers.check_token(secretbox.open_(c.token_encrypted))
        c.status, c.last_error = "ok", None
    except (ConnectorError, secretbox.SecretError) as exc:
        c.status, c.last_error = "error", str(exc)[:300]
    except Exception as exc:
        c.status, c.last_error = "error", f"Apify could not be reached: {exc.__class__.__name__}"
    db.commit()


@router.get("/scraper", tags=["scraping service"])
def get_scraper(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The municipality's Apify connection, its monthly cap and how much of it is used. The token is never returned."""
    _mayor_only(user)
    return _scraper(db, muni)


@router.put("/scraper", tags=["scraping service"])
def save_scraper(body: ScraperIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    """Save or replace the Apify token. It is encrypted and tested at once with a call that costs nothing."""
    from .. import scrapers
    from ..models import PlatformConnection
    from ..services import secretbox
    _mayor_only(user)
    try:
        sealed = secretbox.seal(body.access_token.strip())
    except secretbox.SecretError as exc:
        raise HTTPException(503, str(exc))
    c = scrapers.connection_for(db, muni.id)
    if c is None:
        c = PlatformConnection(municipality_id=muni.id, platform="apify", page_id="apify", token_encrypted=sealed,
                               added_by=user.id)
        db.add(c)
    c.token_encrypted, c.token_hint, c.monthly_cap, c.status = sealed, body.access_token.strip()[-4:], body.monthly_cap, "untested"
    c.monthly_budget_usd = body.monthly_budget_usd
    db.flush()
    audit(db, user, "save_scraper_token", muni.id, "platform_connection", c.id, {"provider": "apify"})
    db.commit()
    _test_scraper(db, c)
    return _scraper(db, muni)


@router.patch("/scraper", tags=["scraping service"])
def update_scraper(body: ScraperPatch, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """Change the monthly cap, or record that Meta's permission to collect this way is in place (or withdraw it)."""
    from .. import scrapers
    from ..models import utcnow
    _mayor_only(user)
    if user.role != "mayor" and body.permission_confirmed is not None:
        raise HTTPException(403, "Only the mayor can confirm Meta's permission")
    c = scrapers.connection_for(db, muni.id)
    if c is None:
        raise HTTPException(404, "Save an Apify token first")
    if body.monthly_cap is not None:
        c.monthly_cap = body.monthly_cap
    if body.monthly_budget_usd is not None:
        c.monthly_budget_usd = body.monthly_budget_usd
    if body.permission_confirmed is not None:
        c.permission_confirmed_at = utcnow() if body.permission_confirmed else None
        c.permission_confirmed_by = user.id if body.permission_confirmed else None
        audit(db, user, "confirm_scraping_permission" if body.permission_confirmed else "withdraw_scraping_permission",
              muni.id, "platform_connection", c.id)
    db.commit()
    return _scraper(db, muni)


@router.delete("/scraper", tags=["scraping service"])
def delete_scraper(muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """Forget the token. Scraped sources stay, with what was already fetched, and stop being fetched."""
    from .. import scrapers
    _mayor_only(user)
    c = scrapers.connection_for(db, muni.id)
    if c is None:
        raise HTTPException(404, "Not found")
    audit(db, user, "delete_scraper_token", muni.id, "platform_connection", c.id)
    db.delete(c)
    db.commit()
    return _scraper(db, muni)


class ScrapedSourceIn(BaseModel):
    fetch_history: bool = True                       # read older posts too, from fetch_from (default a year back)
    kind: Literal["group", "page", "profile"]
    name: str = Field(min_length=1, max_length=300)
    url: str = Field(min_length=20, max_length=500)
    fetch_limit: int = Field(5, ge=1, le=25)
    fetch_comments: bool = True
    comments_limit: int = Field(30, ge=0, le=200)
    fetch_every_hours: Optional[int] = Field(None, ge=1, le=24 * 30)
    recheck_posts: int = Field(5, ge=0, le=25)
    fetch_from: Optional[dt.date] = None
    fetch_until: Optional[dt.date] = None
    protected_person_id: Optional[int] = None
    consent_confirmed: bool = False


@router.post("/scraped-sources", status_code=201, tags=["scraping service"])
def add_scraped_source(body: ScrapedSourceIn, muni: Municipality = Depends(tenant),
                       user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Put a public group, a page or a protected person's profile on the watch list, to be read through Apify.

    Nothing is fetched by adding it. A profile needs the person it belongs to and a confirmation that
    the person agreed.
    """
    import re
    from urllib.parse import urlparse

    from ..models import Source, utcnow
    _mayor_only(user)
    parsed = urlparse(body.url.strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not (host == "facebook.com" or host.endswith(".facebook.com")):
        raise HTTPException(422, "The address must be a Facebook address starting with https://")
    external_id = "fb:" + re.sub(r"[^A-Za-z0-9._-]+", "-", (parsed.path.strip("/") + ("-" + parsed.query if "id=" in parsed.query else "")))[:110]
    if db.scalar(select(Source.id).where(Source.municipality_id == muni.id, Source.platform == "facebook",
                                         Source.external_id == external_id)):
        raise HTTPException(409, "This source is already on the watch list")
    person = None
    if body.kind == "profile":
        person = db.get(ProtectedPerson, body.protected_person_id) if body.protected_person_id else None
        if person is None or person.municipality_id != muni.id:
            raise HTTPException(422, "A profile must belong to someone on the list of protected people")
        # it may be added before the signed consent arrives, but it is fetched only once the PDF is uploaded
    source = Source(municipality_id=muni.id, kind=body.kind, name=body.name.strip(), external_id=external_id,
                    url=body.url.strip(), access_mode="scraper", scraper_provider="apify", fetch_limit=body.fetch_limit,
                    fetch_comments=body.fetch_comments, comments_limit=body.comments_limit,
                    fetch_every_hours=body.fetch_every_hours or 24,
                    recheck_posts=body.recheck_posts, added_by=user.id,
                    fetch_from=(body.fetch_from or utcnow().date() - dt.timedelta(days=365)) if body.fetch_history else None,
                    fetch_until=body.fetch_until,
                    protected_person_id=person.id if person else None,
                    consent_confirmed_by=person.consent_uploaded_by if person and person.consent_file else None,
                    consent_confirmed_at=utcnow() if person and person.consent_file else None)
    db.add(source)
    db.flush()
    audit(db, user, "add_scraped_source", muni.id, "source", source.id, {"kind": body.kind, "name": source.name})
    db.commit()
    return ser.source(source)
