"""§ 11a evidence sheet (from MayorDesk): 7 day window, indicators for and against, a person's decision.

Evidence only: no score, nothing is refused automatically. Tone, capitals and the number of requests never
create an indicator (§ 11a odst. 2). Every FOR indicator names its ground: a) pressure on a natural person,
b) undue burden on the office.
"""
from __future__ import annotations

import datetime as dt
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...models import InfoRequest, MisuseDecision, MisuseIndicator, QuestionMatch, RequestQuestion, utcnow
from . import rules

REPEAT_MIN_OTHERS = 3
REPEAT_DAYS = 60
REPEAT_SIMILARITY = 0.6
MANY_QUESTIONS = 15
LONG_BODY = 3000
PRESSURE_RE = re.compile(r"\b(?:plat|platu|platy|platem|platove|mzda|mzdy|mzdu|mzdou|mzdove|osobni udaje"
                         r"|manzel\w*|manzelk\w*|rodin\w*|bydli\w*|bydlist\w*|adres\w*|zdravot\w*|trestn\w*|soukrom\w*)\b")
PERSON_RE = re.compile(r"\b(?:\w*starost\w*|zastupitel\w*|tajemn\w*|zamestnan\w*|manzel\w*|jeho|jeji|pan|pani)\b")
PRIVATE_WORDS = ("osobni udaje", "soukrom", "rodin", "bydlist", "adres", "zdravot", "trestn")
ROLE_WORDS = ("verejn", "funkc", "zarazen", "pracovni pozic")
MONEY_WORDS = ("smlouv", "dotac", "rozpocet", "zakazk", "faktur", "verejn")
SENTENCES = re.compile(r"(?<=[.!?])\s+|\n+")
YEAR = re.compile(r"(?<!\d)(20\d{2})(?!\d)")
LAW = [("§ 11a odst. 1 písm. a)", "Úřad může žádost odmítnout, pokud žadatel zjevně míří na nátlak na fyzickou osobu, jíž se informace týká."),
       ("§ 11a odst. 1 písm. b)", "Úřad může žádost odmítnout, pokud zjevně míří na nepřiměřené zatížení úřadu, například opakovanou žádostí o totéž, zvlášť po odmítnutí."),
       ("§ 11a odst. 2", "Rozsah požadovaných informací nebo počet žádostí není bez dalšího důvodem pro odmítnutí."),
       ("§ 11a odst. 1", "Odmítnout lze do 7 kalendářních dnů od přijetí žádosti. Lhůta je prekluzivní, potom už § 11a použít nelze."),
       ("§ 8a, § 9", "Nejdřív ověřte běžné důvody odmítnutí – osobní údaje a soukromí (§ 8a), obchodní tajemství (§ 9) a další – teprve potom zneužití práva."),
       ("Metodika MV, 3. 10. 2024", "Podle metodiky MV je obvykle potřeba více indicií; v pochybnostech se informace poskytne.")]
NOTICE = ("Rozhoduje člověk. Rozsah ani počet žádostí samy o sobě nestačí (§ 11a odst. 2). Odmítnout lze jen do 7 dnů "
          "od přijetí. V pochybnostech se informace poskytne.")


class MisuseError(Exception):
    pass


def _cut(text: str, n: int = 200) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


def _qs(db: Session, request_id: int) -> list[RequestQuestion]:
    return list(db.scalars(select(RequestQuestion).where(RequestQuestion.request_id == request_id)))


def _candidates(db: Session, r: InfoRequest) -> list[dict]:
    found: list[dict] = []
    mine = _qs(db, r.id)

    def add(rule, side, text, excerpt, ground=None):
        found.append({"rule": rule, "side": side, "text": text, "source_excerpt": excerpt, "ground": ground,
                      "legal_basis": f"§ 11a odst. 1 písm. {ground})" if ground else None})

    def similar(theirs):
        return next((m for m in mine for t in theirs if rules.jaccard(m.text, t.text) >= REPEAT_SIMILARITY), None)

    if r.requester_email and mine:
        same = select(InfoRequest).where(InfoRequest.municipality_id == r.municipality_id,
                                         InfoRequest.requester_email == r.requester_email, InfoRequest.id != r.id)
        repeated, excerpt = 0, None
        for o in db.scalars(same.where(InfoRequest.received_on >= r.received_on - dt.timedelta(days=REPEAT_DAYS))):
            q = similar(_qs(db, o.id))
            if q is not None:
                repeated += 1
                excerpt = excerpt or _cut(q.text)
        if repeated >= REPEAT_MIN_OTHERS:
            add("repeated", "for", f"Stejnou otázku poslal tentýž žadatel {repeated}× za poslední 2 měsíce.", excerpt, "b")
        for o in db.scalars(same.where(InfoRequest.status == "refused")):
            q = similar(_qs(db, o.id))
            if q is not None:
                add("repeated_after_refusal", "for", f"Na stejnou otázku už úřad dříve žádost odmítl ({o.reference}).", _cut(q.text), "b")
                break
    for sentence in SENTENCES.split(r.body or ""):
        n = rules.fold(sentence)
        if not PRESSURE_RE.search(n) or not PERSON_RE.search(n):
            continue
        if any(w in n for w in ROLE_WORDS) and not any(w in n for w in PRIVATE_WORDS):
            continue
        add("personal_pressure", "for", "Žádost se ptá na osobní poměry konkrétní osoby. Zvažte, zda nejde o nátlak "
            "(§ 11a odst. 1 písm. a)). Údaje o veřejné funkci a pracovním zařazení se zpravidla poskytují.", _cut(sentence), "a")
        break
    for q in mine:
        if q.finding in ("new", "uncertain") and q.finding_manual:
            add(f"finding_{q.finding}", "against", f"Otázka {q.number} se týká nového období nebo na ni zatím není odpověď.", _cut(q.text))
    text = f"{r.subject}\n{r.body}"
    for m in YEAR.finditer(text):
        if int(m.group(1)) >= utcnow().year:
            add("new_period", "against", f"Žádost se týká nového období (rok {m.group(1)}).",
                _cut(text[max(0, m.start() - 60):m.end() + 60]))
            break
    sentence = next((s for s in SENTENCES.split(text) if s.strip() and any(w in rules.fold(s) for w in MONEY_WORDS)), None)
    if sentence:
        add("public_money", "against", "Žádost se týká hospodaření s veřejnými prostředky – silný veřejný zájem na informaci.", _cut(sentence))
    return found


def refresh(db: Session, r: InfoRequest) -> list[MisuseIndicator]:
    wanted = _candidates(db, r)
    existing = list(db.scalars(select(MisuseIndicator).where(MisuseIndicator.request_id == r.id)))
    by_key = {(i.rule, i.text): i for i in existing}
    rows = []
    for item in wanted:
        row = by_key.get((item["rule"], item["text"]))
        if row is None:
            row = MisuseIndicator(request_id=r.id, status="suggested", **item)
            db.add(row)
        else:
            row.source_excerpt, row.ground, row.legal_basis = item["source_excerpt"], item["ground"], item["legal_basis"]
        rows.append(row)
    for row in existing:
        if row not in rows:
            db.delete(row)
    db.flush()
    return sorted(rows, key=lambda x: x.side != "for")


def has_open_for_indicator(db: Session, r: InfoRequest) -> bool:
    return any(i.side == "for" and i.status != "rejected" for i in refresh(db, r))


def _alternatives(db: Session, r: InfoRequest) -> list[dict]:
    week = r.received_on + dt.timedelta(days=7)
    out = [{"key": "clarify", "legal_basis": "§ 14 odst. 5 písm. b)", "deadline": week, "title": "Vyžádat upřesnění",
            "text": "Požádejte žadatele o upřesnění žádosti do 7 dnů od přijetí."}]
    qs = _qs(db, r.id)
    if any(q.finding == "already_answered" for q in qs) or db.scalar(select(QuestionMatch.id).where(
            QuestionMatch.question_id.in_([q.id for q in qs] or [0]), QuestionMatch.url.is_not(None))):
        out.append({"key": "refer_published", "legal_basis": "§ 6 odst. 1", "deadline": week, "title": "Odkázat na zveřejněné informace",
                    "text": "Na otázku už existuje zveřejněná odpověď nebo zdroj. Do 7 dnů od přijetí žadatele odkažte na zveřejněnou informaci."})
    if len(qs) >= MANY_QUESTIONS or len(r.body or "") > LONG_BODY:
        out.append({"key": "extend", "legal_basis": "§ 14 odst. 6", "deadline": r.answer_deadline + dt.timedelta(days=10),
                    "title": "Prodloužit lhůtu", "text": "Z vážných důvodů, například velkého množství samostatných informací, lze lhůtu 15 dnů prodloužit nejvýše o 10 dnů."})
        out.append({"key": "fee", "legal_basis": "§ 17", "deadline": None, "title": "Požadovat úhradu",
                    "text": "Za mimořádně rozsáhlé vyhledání informací lze požadovat úhradu nákladů."})
    return out


def sheet(db: Session, r: InfoRequest) -> dict:
    rows = refresh(db, r)
    db.commit()
    left = (r.misuse_window_ends - utcnow().date()).days
    dec = db.scalar(select(MisuseDecision).where(MisuseDecision.request_id == r.id))
    return {"window_ends": r.misuse_window_ends.isoformat(), "days_left": left, "can_refuse": left >= 0,
            "indicators": [{"id": i.id, "rule": i.rule, "side": i.side, "ground": i.ground, "legal_basis": i.legal_basis,
                            "text": i.text, "source_excerpt": i.source_excerpt, "status": i.status} for i in rows],
            "decision": None if dec is None else {"decision": dec.decision, "note": dec.note, "ground": dec.ground,
                                                  "letter": dec.letter, "decided_at": dec.decided_at.isoformat()},
            "markers_note": "Jazykové znaky (výhrůžky, urážky, výzvy k odstoupení, obvinění) jsou jen podklad k přečtení. "
                            "Nejsou ukazatelem pro odmítnutí ani důvodem podle § 11a.",
            "law": [{"legal_basis": b, "text": t} for b, t in LAW],
            "alternatives": [{**a, "deadline": a["deadline"].isoformat() if a["deadline"] else None} for a in _alternatives(db, r)],
            "notice": NOTICE}


def set_status(db: Session, r: InfoRequest, indicator_id: int, status: str) -> None:
    i = db.get(MisuseIndicator, indicator_id)
    if i is None or i.request_id != r.id:
        raise MisuseError("Indicator not found.")
    i.status = status
    db.commit()


def decide(db: Session, r: InfoRequest, decision: str, note: str | None, user_id: int | None) -> MisuseDecision:
    note = (note or "").strip() or None
    letter = ground = None
    if decision in ("refuse", "refuse_part"):
        if utcnow().date() > r.misuse_window_ends:
            raise MisuseError("Lhůta 7 dnů podle § 11a už uplynula, žádost nelze odmítnout.")
        if note is None:
            raise MisuseError("Odmítnutí musí mít odůvodnění v poznámce.")
        confirmed = [i for i in refresh(db, r) if i.side == "for" and i.status == "confirmed"]
        if not confirmed:
            raise MisuseError("Nejdřív potvrďte alespoň jeden důvod pro odmítnutí.")
        ground = ", ".join(sorted({i.ground for i in confirmed if i.ground}))
        verb = "odmítá" if decision == "refuse" else "v části, která je vymezena v odůvodnění, odmítá"
        letter = ("Návrh – zkontroluje právník.\n\nRozhodnutí o odmítnutí žádosti\n\n"
                  f"Č. j.: {r.reference}\nŽádost doručena dne: {r.received_on.day}. {r.received_on.month}. {r.received_on.year}\n\n"
                  f"Povinný subjekt podle § 15 odst. 1 ve spojení s § 11a odst. 1 písm. {ground}) zákona č. 106/1999 Sb., "
                  f"o svobodném přístupu k informacím, žádost {verb}.\n\nOdůvodnění\n"
                  + "\n".join(f"- {i.text}" for i in confirmed) + f"\n{note}\n"
                  "Rozhodnutí se neopírá o rozsah požadovaných informací ani o počet podaných žádostí samy o sobě "
                  "(§ 11a odst. 2 zákona č. 106/1999 Sb.).\n\nPoučení\nProti tomuto rozhodnutí lze podat odvolání do 15 dnů "
                  "ode dne jeho doručení, a to u povinného subjektu.")
    row = db.scalar(select(MisuseDecision).where(MisuseDecision.request_id == r.id))
    if row is None:
        row = MisuseDecision(request_id=r.id, decision=decision)
        db.add(row)
    row.decision, row.note, row.ground, row.letter, row.decided_by, row.decided_at = decision, note, ground, letter, user_id, utcnow()
    if decision == "refuse":
        r.status = "refused"
    db.commit()
    return row


def pdf(db: Session, r: InfoRequest, municipality_name: str) -> bytes:
    """The evidence sheet as a PDF for the lawyer."""
    from fpdf import FPDF
    from ..proof_pack import _font
    data = sheet(db, r)
    p = FPDF(format="A4")
    p.set_auto_page_break(True, margin=15)
    p.add_page()
    f = _font(p)

    def line(text, size=10, style="", h=5.4):
        p.set_font(f, style, size)
        p.multi_cell(0, h, text if f == "dv" else text.encode("latin-1", "replace").decode("latin-1"), new_x="LMARGIN", new_y="NEXT")
    line("Podklad k posouzení podle § 11a zákona č. 106/1999 Sb.", 15, "B", 8)
    line(f"{municipality_name} · žádost č. {r.reference} · doručena {r.received_on:%d.%m.%Y} · lhůta § 11a do {r.misuse_window_ends:%d.%m.%Y}", 9.5)
    p.ln(2)
    line(data["notice"], 9)
    for side, title in (("for", "Ukazatele pro odmítnutí"), ("against", "Ukazatele proti odmítnutí")):
        p.ln(3)
        line(title, 12, "B", 7)
        rows = [i for i in data["indicators"] if i["side"] == side]
        for i in rows:
            line(f"• {i['text']} {('[' + i['legal_basis'] + ']') if i['legal_basis'] else ''} – stav: {i['status']}", 9.5)
            if i["source_excerpt"]:
                line(f"   „{i['source_excerpt']}“", 8.5)
        if not rows:
            line("Žádné.", 9.5)
    p.ln(3)
    line("Mírnější postupy", 12, "B", 7)
    for a in data["alternatives"]:
        line(f"• {a['title']} ({a['legal_basis']}): {a['text']}", 9.5)
    p.ln(3)
    line("Právní rámec", 12, "B", 7)
    for row in data["law"]:
        line(f"• {row['legal_basis']}: {row['text']}", 9)
    if data["decision"]:
        p.ln(3)
        line("Rozhodnutí", 12, "B", 7)
        line(f"{data['decision']['decision']} · {data['decision']['note'] or ''}", 9.5)
        if data["decision"]["letter"]:
            line(data["decision"]["letter"], 9)
    p.ln(3)
    line("Žádost", 12, "B", 7)
    line(r.body or "", 9)
    return bytes(p.output())
