"""Protected people: the names the mayor asked the system to look out for.

Matching is by name only, in the sources the municipality already watches. Czech changes the
endings of names (Nováková, Novákové, Novákovou), so a name matches when every word of it
appears in the text with the same beginning.
"""
from __future__ import annotations

import re
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ProtectedPerson
from ..textutil import norm


def _stem(word: str) -> str:
    """The part of a name that survives Czech declension: 'novakova' -> 'novakov', 'klara' -> 'klar'."""
    if len(word) <= 4:
        return word
    return word[:-2] if len(word) >= 7 else word[:-1]


def _pattern(name: str) -> Optional[re.Pattern]:
    words = [w for w in re.findall(r"[a-z0-9]+", norm(name)) if len(w) >= 3]
    if not words:
        return None
    # every word of the name, in any order, close together
    parts = [rf"\b{re.escape(_stem(w))}\w*" for w in words]
    if len(parts) == 1:
        return re.compile(parts[0])
    return re.compile("|".join(rf"{a}\W+(?:\w+\W+)?{b}" for a in parts for b in parts if a != b))


class Matcher:
    """Finds which protected person, if any, a text names."""

    def __init__(self, people: list[ProtectedPerson]):
        self.rules: list[tuple[int, re.Pattern]] = []
        for p in people:
            for name in [p.name, *(p.aliases or [])]:
                pattern = _pattern(name)
                if pattern is not None:
                    self.rules.append((p.id, pattern))

    def find(self, text: str) -> Optional[int]:
        n = norm(text)
        for person_id, pattern in self.rules:
            if pattern.search(n):
                return person_id
        return None


def matcher_for(db: Session, municipality_id: int) -> Matcher:
    return Matcher(db.scalars(select(ProtectedPerson).where(ProtectedPerson.municipality_id == municipality_id,
                                                           ProtectedPerson.is_active.is_(True))).all())
