"""Deadlines, sorting of incoming mail and language markers. Rules only (from MayorDesk)."""
from __future__ import annotations

import datetime as dt
import re
import unicodedata

ANSWER_DAYS = 15
MISUSE_DAYS = 7

SPAM_PATTERNS = [r"vyhr(?:a|u|y|e|ou|ali)\b", r"slev(?:a|u|y|e|ou)\b", r"bitcoin\w*", r"kliknete\b", r"kasin\w*",
                 r"pujcka bez registrace", r"crypto\w*", r"viagra"]
FOLLOW_UP_MARKERS = ("urgence", "pripominam", "stiznost na vyrizeni")
INFO_REQUEST_MARKERS = ("106/1999", "106/99", "zakona o svobodnem pristupu", "zadam o poskytnuti", "zadost o informace",
                        "zadam o informac", "zadost o poskytnuti informac", "svobodnem pristupu k informacim")
MARKER_PATTERNS = {
    "threat": [r"zabiju", r"podpalim", r"ublizim", r"pomstim", r"uvidite co se stane", r"zastrelim"],
    "family": [r"vase deti", r"vase zena", r"vas manzel", r"vase rodina", r"kde bydlite"],
    "insult": [r"tlust\w*", r"zlodej\w*", r"debil\w*", r"idiot\w*", r"blbec\w*", r"kreten\w*", r"hovad\w*",
               r"banda neschopn\w*", r"zkurv\w*"],
    "resignation": [r"odstup\w*", r"odstoup\w*", r"rezign\w*"],
    "accusation": [r"ukradl\w*", r"do kapsy", r"korupc\w*", r"uplat\w*"],
}
SUMMARY_MAX = 160


def answer_deadline(received: dt.date) -> dt.date:
    due = received + dt.timedelta(days=ANSWER_DAYS)
    if due.weekday() >= 5:
        due += dt.timedelta(days=7 - due.weekday())
    return due


def misuse_window_end(received: dt.date) -> dt.date:
    return received + dt.timedelta(days=MISUSE_DAYS)


def fold(text: str) -> str:
    """Lower case without diacritics, one character for one character, so positions match the original."""
    out = []
    for ch in text or "":
        base = "".join(c for c in unicodedata.normalize("NFKD", ch) if not unicodedata.combining(c))
        out.append((base or ch).lower()[:1])
    return "".join(out)


def categorize(subject: str, body: str) -> str:
    s = fold(subject or "")
    text = f"{s} {fold(body or '')}"
    if any(re.search(rf"(?<!\w){p}", text) for p in SPAM_PATTERNS):
        return "spam"
    if any(m in text for m in INFO_REQUEST_MARKERS):
        return "info_request"
    if s.startswith(("re:", "odp:", "fw:")) or any(m in text for m in FOLLOW_UP_MARKERS):
        return "follow_up"
    return "other"


def markers(body: str) -> list[dict]:
    folded = fold(body)
    found = []
    for label, patterns in MARKER_PATTERNS.items():
        for p in patterns:
            for m in re.finditer(rf"(?<!\w){p}", folded):
                found.append({"label": label, "start": m.start(), "end": m.end(), "text": body[m.start():m.end()]})
    return sorted(found, key=lambda m: m["start"])


def summarize(body: str) -> str:
    text = re.sub(r"\s+", " ", body or "").strip()
    m = re.search(r"[.!?](?:\s|$)", text)
    sentence = text[: m.end()].strip() if m else text
    return sentence if len(sentence) <= SUMMARY_MAX else sentence[: SUMMARY_MAX - 1].rstrip() + "…"


def _days(n: int) -> str:
    return "1 den" if n == 1 else f"{n} dny" if 2 <= n <= 4 else f"{n} dnů"


def pile(category: str, marks: list[dict], today: dt.date, deadline: dt.date | None = None,
         window: dt.date | None = None, done: bool = False) -> tuple[str, str]:
    """Which pile and why, in Czech. The pile describes the email and its deadline, never the sender."""
    if done:
        return "done", "Vyřízeno."
    if any(m["label"] == "threat" for m in marks):
        return "today", "V textu je výhrůžka."
    if any(m["label"] == "family" for m in marks):
        return "today", "V textu je zmínka o rodině nebo bydlišti."
    if category in ("info_request", "follow_up") and deadline is not None:
        left = (deadline - today).days
        if left < 0:
            return "today", "Lhůta na odpověď už uplynula."
        if left == 0:
            return "today", "Lhůta na odpověď končí dnes."
        if left <= 2:
            return "today", f"Lhůta na odpověď končí za {_days(left)}."
        if window is not None and 0 <= (window - today).days <= 2:
            w = (window - today).days
            return "today", "Lhůta pro posouzení § 11a končí dnes." if w == 0 else f"Lhůta pro posouzení § 11a končí za {_days(w)}."
        if left <= 7:
            return "this_week", f"Lhůta na odpověď končí za {_days(left)}."
        return ("this_week", "Žádost o informace podle zákona 106/1999.") if category == "info_request" \
            else ("can_wait", "Navazuje na dřívější zprávu nebo žádost.")
    if category == "info_request":
        return "this_week", "Žádost o informace podle zákona 106/1999."
    if category == "follow_up":
        return "can_wait", "Navazuje na dřívější zprávu nebo žádost."
    if category == "spam":
        return "can_wait", "Reklama nebo podvod."
    return "can_wait", "Běžná pošta, nástroj ji nechává být."


# ---------------------------------------------------------------- splitting a request into questions

GREETING = re.compile(r"^\s*(?:Dobrý\s+(?:den|večer)|Vážení[^,.!?\n]*|Vážený[^,.!?\n]*|Vážená[^,.!?\n]*)\s*[,.!:]?\s*", re.I)
SIGNATURE = re.compile(r"(?:^|(?<=\s))(?:S\s+pozdravem|S\s+úctou|Děkuji\s+za\s+odpověď)\b.*", re.I | re.S)
MARKER = re.compile(r"^\s*(?:\d{1,2}[.)]|[a-zA-Z]\)|[-•*–])\s+(?P<text>\S.*)$")
DATE_LINE = re.compile(r"^\s*\d{1,2}\.\s*\d{1,2}\.")
CLOSING = re.compile(r"^\s*(?:Děkuj|Díky|Předem\s+děkuj)", re.I)
REQUEST_START = re.compile(r"^(?:Žádám|Prosím\s+o|Požaduji|Chtěl\s+bych|Chtěla\s+bych|Sdělte|Zašlete|Poskytněte)\b", re.I)
SENTENCE_BREAK = re.compile(r"[.?!]\s+")
ABBREVIATIONS = frozenset({"č.", "ul.", "tzv.", "atd.", "např.", "kč.", "tj.", "str.", "p.", "sl.", "mj.", "resp.", "apod."})
MAX_QUESTIONS = 30


def _tidy(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def clean(body: str) -> str:
    return GREETING.sub("", SIGNATURE.sub("", body or "").strip(), count=1).strip()


def sentences(text: str) -> list[str]:
    parts, start = [], 0
    for m in SENTENCE_BREAK.finditer(text):
        end = m.start() + 1
        if text[m.start()] == ".":
            words = text[start:end].split()
            previous = words[-1] if words else ""
            if re.fullmatch(r"\d{1,2}\.", previous) or previous.lower() in ABBREVIATIONS:
                continue
            if m.end() >= len(text) or not text[m.end()].isupper():
                continue
        parts.append(text[start:end].strip())
        start = m.end()
    if text[start:].strip():
        parts.append(text[start:].strip())
    return [p for p in parts if p]


def split_rules(body: str) -> list[str]:
    text = clean(body)
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if any(not DATE_LINE.match(ln) and MARKER.match(ln) for ln in lines):
        items: list[str] = []
        for ln in lines:
            mk = None if DATE_LINE.match(ln) else MARKER.match(ln)
            if mk:
                items.append(_tidy(mk.group("text")))
            elif not items:
                continue
            elif CLOSING.match(ln):
                break
            elif items[-1].endswith("?"):
                if ln.strip().endswith("?"):
                    items.append(_tidy(ln))
            else:
                items[-1] = _tidy(f"{items[-1]} {ln}")
        if items:
            return items[:MAX_QUESTIONS]
    parts = sentences(_tidy(text))
    asked = [s for s in parts if s.endswith("?")]
    if asked:
        return asked[:MAX_QUESTIONS]
    requested = [s for s in parts if REQUEST_START.match(s)]
    if requested:
        return requested[:MAX_QUESTIONS]
    return [_tidy(text)] if text else []


def looks_meaningless(text: str) -> bool:
    """Not a real question: too short, no letters, or a row of the same characters."""
    words = re.findall(r"[^\W\d_]{2,}", text or "")
    if len(words) < 2:
        return True
    letters = re.sub(r"[^\w]", "", fold(text))
    if len(set(letters)) <= 3:
        return True
    # no question mark, no "I ask for…" and only a few words: not a request for information
    asks = "?" in text or REQUEST_START.search(text) or re.search(r"(?i)\b(kolik|kdy|kdo|proč|jak|jaký|jaká|jaké|který|která|které|zda|žádám|prosím|sdělte|zašlete|poskytněte)\b", text)
    return not asks and len(words) < 6


def word_set(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]{3,}", fold(text)) if w not in {"jak", "kdy", "kde", "pro", "jake", "ktery", "ktera", "ktere", "zda", "obec", "obce", "mesto", "mesta"}}


def jaccard(a: str, b: str) -> float:
    x, y = word_set(a), word_set(b)
    return len(x & y) / len(x | y) if x and y else 0.0
