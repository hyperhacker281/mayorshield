"""Create the first accounts and load the synthetic demo town.

    python -m civshield.seed admin            # platform admin from CIVSHIELD_ADMIN_EMAIL / _PASSWORD
    python -m civshield.seed demo             # town of Smyšlenkov, its mayor, a manager, sources, documents
    python -m civshield.seed demo --analyze   # ...and run the first analysis

Credentials are read from the environment or a local .env file (see .env.example). They are
never written into the code.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import db as database
from .config import get_settings
from .connectors import load_feed
from .models import Municipality, Source, User
from .security import MIN_PASSWORD_LENGTH, hash_password
from .services import analysis, ingest, kb


def _need(name: str) -> str:
    value = os.getenv(name)
    if not value:
        sys.exit(f"Set {name} in the environment or in .env (see .env.example)")
    return value


def _password(name: str) -> str:
    value = _need(name)
    if len(value) < MIN_PASSWORD_LENGTH:
        sys.exit(f"{name} must be at least {MIN_PASSWORD_LENGTH} characters")
    return value


def ensure_user(db: Session, email: str, password: str, full_name: str, role: str,
                municipality_id: int | None = None, **perms) -> User:
    user = db.scalar(select(User).where(User.email == email.lower()))
    if user is None:
        user = User(email=email.lower(), password_hash=hash_password(password), full_name=full_name, role=role,
                    municipality_id=municipality_id, **perms)
        db.add(user)
        db.commit()
        print(f"created {role}: {email}")
    else:
        print(f"{role} already exists: {email}")
    return user


def load_demo_content(db: Session, municipality_id: int, user_id: int | None = None) -> dict:
    """Add the synthetic sources and documents to a municipality and pull the feed history."""
    feed = load_feed()
    added_sources = added_docs = 0
    for s in feed["sources"]:
        if db.scalar(select(Source.id).where(Source.municipality_id == municipality_id,
                                             Source.external_id == s["external_id"])):
            continue
        db.add(Source(municipality_id=municipality_id, kind=s["kind"], name=s["name"],
                      external_id=s["external_id"], url=s.get("url"), is_official=s.get("is_official", False),
                      municipality_is_admin=s.get("is_official", False), access_mode="mock", added_by=user_id))
        added_sources += 1
    db.commit()
    existing = set(db.scalars(select(kb.KbDocument.title).where(kb.KbDocument.municipality_id == municipality_id)))
    for d in feed["kb"]:
        if d["title"] in existing:
            continue
        kb.add_document(db, municipality_id, d["title"], d["text"], visibility=d["visibility"],
                        doc_type=d["doc_type"],
                        valid_from=dt.date.fromisoformat(d["valid_from"]) if d.get("valid_from") else None,
                        valid_to=dt.date.fromisoformat(d["valid_to"]) if d.get("valid_to") else None,
                        user_id=user_id)
        added_docs += 1
    from .models import ProtectedPerson
    have = set(db.scalars(select(ProtectedPerson.name).where(ProtectedPerson.municipality_id == municipality_id)))
    for p in feed.get("protected", []):
        if p["name"] not in have:
            db.add(ProtectedPerson(municipality_id=municipality_id, name=p["name"], relation=p["relation"],
                                   aliases=p.get("aliases", []), note=p.get("note"), created_by=user_id))
    db.commit()
    # only the demo sources: a real page costs money to fetch and keeps its own schedule
    runs = [ingest.sync_source(db, s) for s in db.scalars(select(Source).where(
        Source.municipality_id == municipality_id, Source.access_mode == "mock", Source.status != "paused")).all()]
    return {"sources": added_sources, "documents": added_docs, "items": sum(r.items_new for r in runs)}


def seed_admin(db: Session) -> User:
    return ensure_user(db, _need("CIVSHIELD_ADMIN_EMAIL"), _password("CIVSHIELD_ADMIN_PASSWORD"),
                       "Platform administrator", "admin")


def seed_demo(db: Session, analyze: bool) -> None:
    feed = load_feed()
    if not feed["items"]:
        sys.exit("No synthetic feed found. Run: python data/synthetic/generate.py")
    password = _password("CIVSHIELD_DEMO_PASSWORD")
    info = feed["municipality"]
    muni = db.scalar(select(Municipality).where(Municipality.name == info["name"]))
    if muni is None:
        muni = Municipality(**info)
        db.add(muni)
        db.commit()
        print(f"created municipality: {muni.name}")
    mayor = ensure_user(db, os.getenv("CIVSHIELD_DEMO_MAYOR_EMAIL", "starostka@smyslenkov.test"), password,
                        "Demo starostka", "mayor", muni.id)
    ensure_user(db, os.getenv("CIVSHIELD_DEMO_MANAGER_EMAIL", "asistent@smyslenkov.test"), password,
                "Demo asistent", "manager", muni.id, can_manage_kb=True)
    loaded = load_demo_content(db, muni.id, mayor.id)
    print(f"loaded {loaded['sources']} sources, {loaded['documents']} documents, {loaded['items']} posts and comments")
    if analyze:
        run = analysis.run_analysis(db, muni.id, "manual")
        print(f"analysis ({run.analyzer}): {run.items_scanned} items scanned, {run.items_flagged} flagged, "
              f"status {run.status}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=["admin", "demo"])
    parser.add_argument("--analyze", action="store_true", help="run the first analysis after loading the demo")
    args = parser.parse_args()
    database.init_engine(get_settings().database_url)
    database.create_all()
    with database.SessionLocal() as db:
        if args.what == "admin":
            seed_admin(db)
        else:
            seed_demo(db, args.analyze)


if __name__ == "__main__":
    main()
