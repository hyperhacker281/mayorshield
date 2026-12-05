"""Name masking: nobody sees who wrote a post unless they deliberately lift the mask.

While masking is on (the default), every account that is not the municipality's own is shown
under a generated stand-in name, without its profile link, and its name is replaced inside
other people's texts as well. The mayor can lift the mask for one account for a few minutes,
after giving a reason; every such override is written to the audit log.

The real names stay in the database, because the override and a later police report need
them. Masking limits who sees a name. It does not change what is stored.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import re
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session, object_session

from ..config import get_settings
from ..deps import audit
from ..models import Author, Municipality, NameReveal, User, utcnow

REVEAL_MINUTES = 15
MIN_REASON = 10

# Common Czech names. A stand-in can by chance equal a real person's name, which is why the
# interface marks every masked name as a stand-in.
_MEN = ["Jan", "Petr", "Pavel", "Tomáš", "Martin", "Jiří", "Josef", "Milan", "Karel", "Lukáš", "Jakub", "David",
        "Ondřej", "Marek", "Michal", "Václav", "Roman", "Aleš", "Radek", "Zdeněk"]
_WOMEN = ["Jana", "Eva", "Hana", "Lenka", "Petra", "Lucie", "Kateřina", "Alena", "Věra", "Marie", "Monika", "Tereza",
          "Markéta", "Ivana", "Dana", "Zuzana", "Jitka", "Šárka", "Veronika", "Klára"]
_SURNAMES = [("Novák", "Nováková"), ("Svoboda", "Svobodová"), ("Dvořák", "Dvořáková"), ("Černý", "Černá"),
             ("Procházka", "Procházková"), ("Kučera", "Kučerová"), ("Veselý", "Veselá"), ("Horák", "Horáková"),
             ("Němec", "Němcová"), ("Marek", "Marková"), ("Pospíšil", "Pospíšilová"), ("Hájek", "Hájková"),
             ("Jelínek", "Jelínková"), ("Král", "Králová"), ("Růžička", "Růžičková"), ("Beneš", "Benešová"),
             ("Fiala", "Fialová"), ("Sedláček", "Sedláčková"), ("Doležal", "Doležalová"), ("Zeman", "Zemanová"),
             ("Kolář", "Kolářová"), ("Navrátil", "Navrátilová"), ("Čermák", "Čermáková"), ("Urban", "Urbanová"),
             ("Vaněk", "Vaňková"), ("Blažek", "Blažková"), ("Kříž", "Křížová"), ("Kopecký", "Kopecká"),
             ("Konečný", "Konečná"), ("Malý", "Malá")]


def masking_on(db: Optional[Session] = None, municipality_id: Optional[int] = None) -> bool:
    """On when the server allows it and the municipality has not switched it off."""
    if not get_settings().mask_names:
        return False
    if db is None or municipality_id is None:
        return True
    key = ("mask", municipality_id)
    if key not in db.info:
        value = db.scalar(select(Municipality.mask_names).where(Municipality.id == municipality_id))
        db.info[key] = True if value is None else bool(value)
    return db.info[key]


def set_masking(db: Session, municipality: Municipality, viewer: User, on: bool, reason: Optional[str]) -> None:
    municipality.mask_names = on
    audit(db, viewer, "masking_on" if on else "masking_off", municipality.id, "municipality", municipality.id,
          {"reason": (reason or "").strip()} if not on else None)
    db.commit()
    db.info.pop(("mask", municipality.id), None)


def stand_in(author: Author) -> str:
    """The generated name for an account. Always the same for the same account, never stored."""
    digest = hmac.new(get_settings().secret_key.encode(), f"mask:{author.municipality_id}:{author.id}".encode(),
                      hashlib.sha256).digest()
    woman = digest[0] % 2 == 1
    first = (_WOMEN if woman else _MEN)[digest[1] % 20]
    surname = _SURNAMES[digest[2] % len(_SURNAMES)][1 if woman else 0]
    return f"{first} {surname}"


def _revealed(db: Session, viewer: User) -> set[int]:
    key = ("revealed", viewer.id)
    if key not in db.info:
        db.info[key] = set(db.scalars(select(NameReveal.author_id).where(NameReveal.user_id == viewer.id,
                                                                         NameReveal.expires_at > utcnow())))
    return db.info[key]


def sees_name(author: Author, viewer: User) -> bool:
    """Whether this viewer is shown the account's real name right now."""
    if author.is_official:
        return True            # the municipality's own page is not a private person
    db = object_session(author)
    return db is not None and author.id in _revealed(db, viewer)


def reveal_expires(author: Author, viewer: User) -> Optional[dt.datetime]:
    db = object_session(author)
    return db.scalar(select(NameReveal.expires_at).where(
        NameReveal.user_id == viewer.id, NameReveal.author_id == author.id, NameReveal.expires_at > utcnow())
        .order_by(NameReveal.expires_at.desc()).limit(1)) if db is not None else None


def _names(db: Session, municipality_id: int):
    key = ("names", municipality_id)
    if key not in db.info:
        pairs = {}
        for a in db.scalars(select(Author).where(Author.municipality_id == municipality_id,
                                                 Author.is_official.is_(False))):
            name = (a.display_name or "").strip()
            if len(name) >= 5 and " " in name:          # single words are too likely to be ordinary words
                pairs[name.lower()] = (a.id, stand_in(a))
        pattern = None
        if pairs:
            alternatives = "|".join(re.escape(n) for n in sorted(pairs, key=len, reverse=True))
            pattern = re.compile(rf"(?<!\w)(?:{alternatives})(?!\w)", re.I)
        db.info[key] = (pattern, pairs)
    return db.info[key]


def mask_text(db: Session, municipality_id: int, text: Optional[str], viewer: User) -> Optional[str]:
    """Replace the names of stored accounts inside a text. Names the system has never seen, nicknames
    and declined forms are not caught: free text cannot be masked completely."""
    if not text or not masking_on(db, municipality_id):
        return text
    pattern, pairs = _names(db, municipality_id)
    if pattern is None:
        return text
    shown = _revealed(db, viewer)

    def swap(match: re.Match) -> str:
        author_id, alias = pairs[match.group(0).lower()]
        return match.group(0) if author_id in shown else alias

    return pattern.sub(swap, text)


def reveal(db: Session, author: Author, viewer: User, reason: str) -> NameReveal:
    """Lift the mask on one account for this viewer for a few minutes, and record why."""
    grant = NameReveal(municipality_id=author.municipality_id, author_id=author.id, user_id=viewer.id,
                       reason=reason.strip(), expires_at=utcnow() + dt.timedelta(minutes=REVEAL_MINUTES))
    db.add(grant)
    audit(db, viewer, "reveal_name", author.municipality_id, "author", author.id,
          {"reason": reason.strip(), "minutes": REVEAL_MINUTES})
    db.commit()
    db.info.pop(("revealed", viewer.id), None)
    return grant
