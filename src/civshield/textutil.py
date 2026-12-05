"""Text helpers shared by ingest, knowledge-base search and the rule analyzer."""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata

STOPWORDS = {
    "a", "aby", "ale", "ani", "ano", "asi", "az", "bez", "bude", "budou", "by", "byl", "byla", "byli", "bylo",
    "byt", "co", "coz", "dal", "do", "ho", "i", "ja", "jak", "jako", "je", "jeho", "jej", "jeji", "jejich", "jen",
    "jeste", "ji", "jich", "jim", "jiz", "jsem", "jsme", "jsou", "jste", "k", "kam", "kde", "kdo", "kdy", "kdyz",
    "ke", "ktera", "ktere", "ktery", "ma", "maji", "mate", "me", "mezi", "mi", "mit", "mne", "mu", "my", "na",
    "nad", "nam", "nas", "nase", "ne", "nebo", "nej", "neni", "nez", "nic", "o", "od", "on", "ona", "oni", "ono",
    "pak", "po", "pod", "podle", "pokud", "pro", "proc", "proto", "protoze", "pred", "pri", "s", "se", "si",
    "sve", "svuj", "ta", "tak", "take", "takze", "tam", "te", "ten", "tento", "ti", "to", "tohle", "toho", "tom",
    "tomu", "tu", "tuto", "ty", "tyto", "u", "uz", "v", "vam", "vas", "vase", "ve", "vsak", "vse", "vsechno",
    "vy", "z", "za", "zda", "ze", "zase",
}


def full_text(text: str, media) -> str:
    """What an item says, including words that sit inside its pictures."""
    extra = []
    for m in media or []:
        if not isinstance(m, dict):
            continue
        if m.get("description"):
            warn = {"threat": " (obrázek může obsahovat výhrůžku)", "abuse": " (obrázek může být urážlivý)"}.get(m.get("concern"), "")
            extra.append(f"[Na obrázku{warn}: {m['description']}]")
        if m.get("text"):
            extra.append(m["text"])
    return "\n".join([text or "", *extra]).strip()


def strip_diacritics(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def norm(s: str) -> str:
    """Lower-case and remove diacritics: 'Rozpočet' -> 'rozpocet'."""
    return strip_diacritics(s or "").lower()


def tokens(s: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", norm(s))


def stem(token: str) -> str:
    """Crude Czech stemming by truncation: enough to match 'hřiště' with 'hřišti'."""
    return token[:5] if len(token) > 5 else token


def stems(s: str) -> set[str]:
    return {stem(t) for t in tokens(s) if len(t) >= 4 and t not in STOPWORDS and not t.isdigit()}


def text_hash(s: str) -> str:
    """Hash of the normalised text, so trivially edited copies of one message collide."""
    return hashlib.sha256(" ".join(tokens(s)).encode()).hexdigest()


def payload_hash(payload: dict) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


_ABBREVIATION = re.compile(r"\b(mil|tis|mld|c|p|ul|nam|napr|tzv|odst|pism|cca|tj|atd|apod|resp|vc|sb|zak|str|"
                           r"ing|mgr|bc|mudr|judr|phdr|rndr|doc|prof)\.$")


def sentences(s: str) -> list[str]:
    """Split into sentences without breaking at '2,4 mil. Kč', 'č. 14/2026' or '12. 3. 2026'."""
    out: list[str] = []
    for part in re.split(r"(?<=[.!?])\s+|\n+", s or ""):
        part = part.strip()
        if not part:
            continue
        if out:
            prev = norm(out[-1])
            mid_date = re.search(r"\d\.$", prev) and re.match(r"[\da-z]", strip_diacritics(part))
            if _ABBREVIATION.search(prev) or mid_date:
                out[-1] += " " + part
                continue
        out.append(part)
    return out


def fts_query(s: str, limit: int = 12) -> str:
    """Turn free text into an FTS5 query: prefix terms joined by OR."""
    seen: list[str] = []
    for t in tokens(s):
        if len(t) < 3 or t in STOPWORDS:
            continue
        st = stem(t)
        if st not in seen:
            seen.append(st)
    return " OR ".join(f'"{st}"*' for st in seen[:limit])


# ---------------------------------------------------------------- quantities

_UNIT = {"mil": 1e6, "mld": 1e9, "tis": 1e3}
_NUM = re.compile(r"(?<![\w/])(\d+(?:[.,]\d+)?)(?![\d/])(?!\s*/\s*\d)\s*(milion\w*|mil\b\.?|miliard\w*|mld\b\.?|tisic\w*|tis\b\.?)?")
_DATE = re.compile(r"\b\d{1,2}\.\s?\d{1,2}\.(\s?\d{4})?|\b(19|20)\d{2}\b|\b\d+\s*/\s*\d{2,4}\b|\bp\.?\s?c\.?\s*\d+(/\d+)?")


def quantities(s: str) -> set[float]:
    """Amounts mentioned in a text, in base units. Dates, years and reference numbers are ignored.

    '4 miliony' -> 4000000.0, '2,4 mil. Kč' -> 2400000.0, '4 000 000 Kč' -> 4000000.0, '720 Kč' -> 720.0
    """
    t = norm(s)
    t = re.sub(r"(?<=\d)[\s ](?=\d{3}\b)", "", t)   # 4 000 000 -> 4000000
    t = _DATE.sub(" ", t)
    out: set[float] = set()
    for m in _NUM.finditer(t):
        value = float(m.group(1).replace(",", "."))
        unit = (m.group(2) or "")[:3]
        if unit in _UNIT:
            value *= _UNIT[unit]
        elif value < 100:          # bare small numbers are counts or percentages, not amounts
            continue
        out.add(round(value, 2))
    return out


# ---------------------------------------------------------------- language check, no model involved

_CZECH_LETTERS = set("ěščřžýáíéůúťďňó")
_NOT_CZECH_LETTERS = set("ľĺŕôäąćęłńśźżßüöñçãõêâîûèàìòù")
_ENGLISH_WORDS = {
    "the", "and", "is", "are", "was", "were", "of", "in", "that", "we", "he", "she", "an", "at", "be", "does",
    "did", "out", "them", "some", "any", "here", "anyone", "again", "than", "then", "only", "very", "really", "this", "it", "for", "with", "you", "not",
    "have", "has", "they", "what", "who", "why", "how", "from", "will", "would", "should", "there", "their", "our",
    "your", "about", "but", "all", "can", "when", "which", "been", "more", "just", "like", "its", "his", "her",
}
_SLOVAK_WORDS = {"som", "sme", "ste", "nie", "ako", "ale", "alebo", "pretoze", "preco", "co", "kde", "ked",
                 "este", "uz", "sa", "si", "bol", "bola", "boli", "ma", "mam", "tiez", "len", "ktory", "ktora"}
_CZECH_ONLY_WORDS = STOPWORDS - _SLOVAK_WORDS - {"a", "i", "k", "o", "s", "u", "v", "z", "na", "do", "to", "je",
                                                   "po", "za", "ve", "ze", "by", "on", "my", "me", "mi", "ho", "pro",
                                                   "tu", "ta", "ten", "ti", "ty", "vy", "tam", "tak", "pod", "nad"}


def is_czech(text: str) -> bool:
    """True when a text reads as Czech. A word-list check, deliberately lenient.

    The analyzers are built for Czech only, so anything else is set aside and never flagged.
    Short or ambiguous texts count as Czech: wrongly setting a Czech comment aside would hide
    it from review, which is worse than analysing a stray foreign sentence.
    """
    raw = (text or "").lower()
    letters = [c for c in raw if c.isalpha()]
    if not letters:
        return True
    if sum(1 for c in letters if not ("a" <= c <= "z") and c not in _CZECH_LETTERS
           and c not in _NOT_CZECH_LETTERS) * 2 > len(letters):
        return False                                    # mostly another script (Cyrillic, Greek, ...)
    words = tokens(text)
    czech = sum(1 for w in words if w in _CZECH_ONLY_WORDS) + 2 * sum(1 for c in letters if c in "ěřů")
    if any(c in _NOT_CZECH_LETTERS for c in letters) and not czech:
        return False                                    # letters Czech does not use, and nothing Czech
    english = sum(1 for w in words if w in _ENGLISH_WORDS)
    if english >= 2 and english > czech and not any(c in _CZECH_LETTERS for c in letters):
        return False
    if english >= 3 and english > 2 * czech:            # English with a Czech street or person name in it
        return False
    return True
