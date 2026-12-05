"""Mock data: a made-up town that exercises every screen, kept apart from real data.

    python -m civshield.demo status   # is the mock data loaded?
    python -m civshield.demo load     # create the mock town, its posts and its review history
    python -m civshield.demo empty    # delete everything in the mock town

The sign-in page offers the same actions as buttons ("Try with mock data", "Delete mock data") when
CIVSHIELD_DEMO_TOOLS=1.

Everything goes into its own municipality, "Smyšlenkov (ukázka)", with its own two accounts. Real towns
(even one that is also called Smyšlenkov) are never read or changed, so `empty` can delete the whole
content of the mock town and still leave every real post, flag and account alone. The town itself and
its two accounts stay, so the audit log keeps who did what.

Analysis here always uses the keyword analyzer, so loading never calls a paid AI service. Form 106's
mock requests are added and removed through Form 106 itself (its /api/demo endpoints), so each app keeps
writing only to its own database.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from . import db as database
from .config import get_settings
from .connectors import load_feed
from .models import (AccountReview, AnalysisRun, AuthorStats, CalendarEvent, ContentAnalysis, ContentItem,
                     EvidencePackage, Flag, KbDocument, Municipality, NameReveal, OfficialSite, PatternAlert,
                     ProtectedPerson, Source, User, utcnow)
from .security import MIN_PASSWORD_LENGTH

TOWN = "Smyšlenkov (ukázka)"
MAYOR_EMAIL = "starostka@ukazka.test"
MANAGER_EMAIL = "asistent@ukazka.test"
SITE_URL = "https://smyslenkov.example/uredni-deska"


class DemoError(Exception):
    """Something the person can fix, said in plain words."""


def enabled() -> bool:
    return os.getenv("CIVSHIELD_DEMO_TOOLS", "0").strip().lower() in {"1", "true", "yes", "on"}


def _municipality(db: Session) -> Municipality | None:
    return db.scalar(select(Municipality).where(Municipality.name == TOWN))


def _sources(db: Session, municipality_id: int) -> list[int]:
    return list(db.scalars(select(Source.id).where(Source.municipality_id == municipality_id)))


# ---------------------------------------------------------------- status, load, empty

def status(db: Session) -> dict:
    muni = _municipality(db)
    out = {"loaded": False, "municipality": TOWN, "sources": 0, "items": 0, "flags": 0, "reviews": 0,
           "mayor": MAYOR_EMAIL, "manager": MANAGER_EMAIL}
    if muni is not None:
        sources = _sources(db, muni.id)
        out.update(
            sources=len(sources),
            items=db.scalar(select(func.count()).select_from(ContentItem).where(ContentItem.source_id.in_(sources))),
            flags=db.scalar(select(func.count()).select_from(Flag).where(Flag.municipality_id == muni.id)),
            reviews=db.scalar(select(func.count()).select_from(AccountReview)
                              .where(AccountReview.municipality_id == muni.id)))
        out["loaded"] = bool(sources)
    return out


def _accounts(db: Session, muni: Municipality) -> User:
    from . import seed
    mayor = db.scalar(select(User).where(User.municipality_id == muni.id, User.role == "mayor"))
    if mayor is None:
        password = os.getenv("CIVSHIELD_DEMO_PASSWORD", "")
        if len(password) < MIN_PASSWORD_LENGTH:
            raise DemoError("Set CIVSHIELD_DEMO_PASSWORD (in team.env or .env) before loading mock data.")
        mayor = seed.ensure_user(db, MAYOR_EMAIL, password, "Ukázková starostka", "mayor", muni.id)
        seed.ensure_user(db, MANAGER_EMAIL, password, "Ukázkový asistent", "manager", muni.id, can_manage_kb=True)
    return mayor


def load(db: Session) -> dict:
    """Create the mock town with its posts, analyse them, and play through a few weeks of reviewing."""
    from . import seed
    from .services import analysis
    feed = load_feed()
    if not feed["items"]:
        raise DemoError("No synthetic feed found. Run: python data/synthetic/generate.py")
    muni = _municipality(db)
    if muni is None:
        muni = Municipality(**{**feed["municipality"], "name": TOWN})
        db.add(muni)
        db.commit()
    mayor = _accounts(db, muni)
    if not _sources(db, muni.id):
        seed.load_demo_content(db, muni.id, mayor.id)
        analysis.run_analysis(db, muni.id, "manual", analyzer=analysis.get_analyzer("rules"))
        _history(db, muni, mayor)
    return status(db)


def _flags_of(db: Session, muni: Municipality, author_key: str | None = None, scenario: str | None = None):
    rows = db.execute(select(Flag, ContentItem).join(ContentItem, Flag.content_id == ContentItem.id)
                      .where(Flag.municipality_id == muni.id).order_by(ContentItem.posted_at)).all()
    out = []
    for flag, item in rows:
        raw = item.raw or {}
        if author_key and raw.get("author") != author_key:
            continue
        if scenario and not str((raw.get("expected") or {}).get("scenario") or "").startswith(scenario):
            continue
        out.append(flag)
    return out


def _decide(flags: list[Flag], status_: str, note: str, user: User, when: dt.datetime) -> None:
    for f in flags:
        f.status, f.review_note, f.reviewed_by, f.reviewed_at = status_, note, user.id, when


def _history(db: Session, muni: Municipality, mayor: User) -> None:
    """What a few weeks of use would leave behind, so every screen has something to show."""
    from .services import accounts, evidence, kb
    now = utcnow()
    manager = db.scalar(select(User).where(User.municipality_id == muni.id, User.role == "manager")) or mayor

    # flags in every state, with the reviewer's note
    _decide(_flags_of(db, muni, "x-threat"), "confirmed",
            "Výhrůžka konkrétní osobě, opakovaně. Uloženo jako důkaz.", mayor, now - dt.timedelta(hours=20))
    _decide(_flags_of(db, muni, "x-repeat"), "confirmed",
            "Číslo je nepravdivé: hřiště stálo 1,2 mil. Kč (závěrečný účet).", manager, now - dt.timedelta(days=2))
    _decide(_flags_of(db, muni, scenario="15"), "escalated", "Předáno policii, oddělení kybernetické kriminality.",
            mayor, now - dt.timedelta(hours=30))
    _decide(_flags_of(db, muni, scenario="11 replies"), "dismissed",
            "Planý poplach: komentář nepravdivé číslo naopak opravuje.", manager, now - dt.timedelta(days=3))
    _decide(_flags_of(db, muni, scenario="18 photo of graffiti"), "dismissed",
            "Občan hlásí poškození radnice, nejde o výhrůžku. Předáno technickým službám.", manager,
            now - dt.timedelta(hours=10))
    db.commit()

    # account reviews: the rule opens them; one stays waiting, one gets a recorded decision
    accounts.recompute_stats(db, muni.id)
    for review in accounts.open_reviews(db, muni.id):
        if review.suggested_action != "legal_referral":
            review.decision, review.status = "ask_group_admin", "actioned"
            review.decided_by, review.decided_at = mayor.id, now - dt.timedelta(days=1)
            review.note = "Požádali jsme správce skupiny o opravu nepravdivého čísla."
    db.commit()

    # an evidence file for the escalated threat
    escalated = db.scalar(select(Flag).where(Flag.municipality_id == muni.id, Flag.status == "escalated"))
    if escalated is not None:
        evidence.build(db, escalated, muni, mayor)
        db.commit()

    # posts that were deleted on Facebook after being saved here
    db.execute(update(ContentItem).where(ContentItem.source_id.in_(_sources(db, muni.id)),
                                         ContentItem.external_id.in_([i["id"] for i in load_feed()["items"]
                                                                      if i.get("deleted_upstream")]))
               .values(is_deleted_upstream=True))

    # the town's calendar and its official website
    today = dt.date.today()
    for kind, title, day in (("council", "Zasedání zastupitelstva: placené stání na náměstí", today - dt.timedelta(days=9)),
                             ("council", "Veřejné zasedání zastupitelstva", today + dt.timedelta(days=4)),
                             ("other", "Veřejné projednání parkoviště u polikliniky", today + dt.timedelta(days=11))):
        db.add(CalendarEvent(municipality_id=muni.id, kind=kind, title=title, date=day, created_by=mayor.id))
    doc = kb.add_document(db, muni.id, "Úřední deska města Smyšlenkov",
                          "Úřední deska. Poplatek za komunální odpad pro rok 2027 činí 780 Kč na osobu a rok. "
                          "Zastupitelstvo dne 9. 11. schválilo zónu placeného stání na náměstí Míru od 1. 1. 2027. "
                          "Náhradní parkoviště za kulturním domem bude mít 30 míst.",
                          source_type="url", url=SITE_URL, visibility="public", doc_type="website", user_id=mayor.id)
    db.add(OfficialSite(municipality_id=muni.id, url=SITE_URL, title="Úřední deska města Smyšlenkov",
                        refresh_hours=24 * 365, status="ok", last_fetched_at=now, kb_document_id=doc.id,
                        added_by=mayor.id))   # read once a year: the address is made up, so it is never fetched
    db.commit()


def empty(db: Session) -> dict:
    """Delete the content of the mock town. Nothing else."""
    from .services import kb
    muni = _municipality(db)
    if muni is not None:
        mid = muni.id
        for pkg in db.scalars(select(EvidencePackage).where(EvidencePackage.municipality_id == mid)).all():
            if pkg.file_path:
                try:
                    os.remove(pkg.file_path)
                except OSError:
                    pass
        for model in (EvidencePackage, NameReveal, AccountReview, AuthorStats, CalendarEvent):
            db.execute(delete(model).where(model.municipality_id == mid))
        db.execute(delete(OfficialSite).where(OfficialSite.municipality_id == mid))
        db.commit()
        remove_sources(db, mid, _sources(db, mid))
        for doc in db.scalars(select(KbDocument).where(KbDocument.municipality_id == mid)).all():
            kb.delete_document(db, doc)
        people = list(db.scalars(select(ProtectedPerson.id).where(ProtectedPerson.municipality_id == mid)))
        if people:
            db.execute(update(ContentAnalysis).where(ContentAnalysis.protected_person_id.in_(people))
                       .values(protected_person_id=None))
            db.execute(delete(ProtectedPerson).where(ProtectedPerson.id.in_(people)))
        db.execute(delete(PatternAlert).where(PatternAlert.municipality_id == mid))
        db.execute(delete(AnalysisRun).where(AnalysisRun.municipality_id == mid))
        db.commit()
    return status(db)


def enter(db: Session) -> dict:
    """Load the mock town if needed and sign in as its mayor. Only ever the mock town's own account."""
    from .deps import audit
    from .security import create_token
    if not status(db, {})["loaded"]:
        load(db)
    muni = _municipality(db)
    mayor = db.scalar(select(User).where(User.municipality_id == muni.id, User.role == "mayor"))
    mayor.last_login_at = utcnow()
    audit(db, mayor, "login_mock_data", muni.id)
    db.commit()
    from .api import serializers as ser
    return {"access_token": create_token(mayor.id), "token_type": "bearer",
            "expires_in_hours": get_settings().token_hours, "user": ser.user(mayor)}


def remove_sources(db: Session, municipality_id: int, sources: list[int]) -> dict:
    """Take sources off the watch list together with everything fetched from them. Cannot be undone."""
    if not sources:
        return {"sources": 0, "items": 0, "flags": 0}
    from .models import Author, Claim, ClaimEvidence, IngestRun
    from .services import images
    mine = ContentItem.source_id.in_(sources)
    items = select(ContentItem.id).where(mine)
    claims = select(Claim.id).where(Claim.content_id.in_(items))
    authors = set(db.scalars(select(ContentItem.author_id).where(mine)))
    n_items = db.scalar(select(func.count()).select_from(ContentItem).where(mine)) or 0
    n_flags = db.scalar(select(func.count()).select_from(Flag).where(Flag.content_id.in_(items))) or 0
    pictures = [images.local_path(m) for media in db.scalars(select(ContentItem.media).where(mine))
                for m in (media or []) if isinstance(m, dict)]
    db.execute(delete(Flag).where(Flag.content_id.in_(items)))
    db.execute(delete(ClaimEvidence).where(ClaimEvidence.claim_id.in_(claims)))
    db.execute(delete(Claim).where(Claim.content_id.in_(items)))
    db.execute(delete(ContentAnalysis).where(ContentAnalysis.content_id.in_(items)))
    db.execute(update(ContentItem).where(mine).values(parent_id=None, root_post_id=None))
    db.execute(delete(ContentItem).where(mine))
    db.execute(delete(IngestRun).where(IngestRun.source_id.in_(sources)))
    # alerts are worked out again by the next analysis from whatever is left
    db.execute(delete(PatternAlert).where(PatternAlert.municipality_id == municipality_id))
    # accounts that wrote nothing anywhere else
    still = set(db.scalars(select(ContentItem.author_id).where(ContentItem.author_id.in_(authors))))
    gone = authors - still
    if gone:
        db.execute(delete(AccountReview).where(AccountReview.author_id.in_(gone)))
        db.execute(delete(AuthorStats).where(AuthorStats.author_id.in_(gone)))
        db.execute(delete(NameReveal).where(NameReveal.author_id.in_(gone)))
        db.execute(delete(Author).where(Author.id.in_(gone)))
    db.execute(delete(AnalysisRun).where(AnalysisRun.municipality_id == municipality_id,
                                         AnalysisRun.id.not_in(select(ContentAnalysis.run_id))))
    db.execute(delete(Source).where(Source.id.in_(sources)))
    db.commit()
    for path in pictures:                      # the saved copies of their pictures go too
        if path is not None:
            path.unlink(missing_ok=True)
    return {"sources": len(sources), "items": n_items, "flags": n_flags}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=["status", "load", "empty"])
    args = parser.parse_args()
    database.init_engine(get_settings().database_url)
    database.create_all()
    with database.SessionLocal() as db:
        try:
            result = {"status": status, "load": load, "empty": empty}[args.what](db)
        except DemoError as exc:
            raise SystemExit(str(exc))
    if result["loaded"]:
        print(f"mock data is loaded in {result['municipality']}: {result['sources']} sources, "
              f"{result['items']} posts and comments, {result['flags']} flags, {result['reviews']} account reviews")
    else:
        print("mock data is not loaded")


if __name__ == "__main__":
    main()
