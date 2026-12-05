"""Proof files: chosen comments as one PDF for the police or a lawyer.

Every comment gets its own SHA-256 fingerprint of what was captured (where, who, when, the exact text, the
link), so each one can be checked on its own later. The file lists the comments as a timeline, then each in
full, and the PDF's own SHA-256 is kept with the package.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ContentAnalysis, ContentItem, EvidencePackage, Flag, Municipality, User, utcnow
from . import masking
from .evidence import EVIDENCE_DIR, _who

FONT_DIRS = ("/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/dejavu")
CATEGORY_CS = {"criticism": "Kritika", "rude_political": "Hrubá politická debata", "personal_insult": "Osobní urážka",
               "false_or_repeated_claim": "Nepravdivé nebo opakované tvrzení", "threat": "Výhrůžka",
               "private_info": "Soukromé údaje", "spam": "Spam"}


def fingerprint(item: ContentItem, author_name: str) -> tuple[str, str]:
    """The canonical record of one captured comment and its SHA-256."""
    record = {"id": item.id, "kind": item.kind, "source": item.source.name, "author": author_name,
              "posted_at": item.posted_at.isoformat(timespec="seconds"),
              "captured_at": item.fetched_at.isoformat(timespec="seconds") if item.fetched_at else None,
              "link": item.permalink, "text": item.text}
    canon = json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return canon, hashlib.sha256(canon.encode("utf8")).hexdigest()


def _font(pdf) -> str:
    for d in FONT_DIRS:
        regular, bold = Path(d) / "DejaVuSans.ttf", Path(d) / "DejaVuSans-Bold.ttf"
        if regular.is_file():
            pdf.add_font("dv", "", str(regular))
            pdf.add_font("dv", "B", str(bold if bold.is_file() else regular))
            return "dv"
    return "helvetica"                      # no Czech letters without the font, but the file still builds


def build(db: Session, muni: Municipality, user: User, content_ids: list[int], title: str) -> EvidencePackage:
    from fpdf import FPDF

    items = db.scalars(select(ContentItem).where(ContentItem.municipality_id == muni.id,
                                                 ContentItem.id.in_(content_ids))
                       .order_by(ContentItem.posted_at)).all()
    if not items:
        raise ValueError("None of the chosen comments belong to this municipality.")
    rows = []
    for it in items:
        name = _who(it.author, user)[0]
        _, digest = fingerprint(it, name)
        flag = db.scalar(select(Flag).where(Flag.content_id == it.id).order_by(Flag.urgent.desc(), Flag.id).limit(1))
        an = db.scalar(select(ContentAnalysis).where(ContentAnalysis.content_id == it.id)
                       .order_by(ContentAnalysis.id.desc()).limit(1))
        cat = (flag.category if flag and flag.category else None) or (an.category if an else None)
        reason = masking.mask_text(db, muni.id, flag.reason, user) if flag else (an.rationale if an else "")
        rows.append({"item": it, "name": name, "sha": digest, "category": CATEGORY_CS.get(cat or "", "–"),
                     "reason": reason or "", "triggers": (flag.triggers if flag else None) or (an.triggers if an else None) or [],
                     "status": flag.status if flag else "–"})

    pdf = FPDF(format="A4")
    pdf.set_auto_page_break(True, margin=15)
    pdf.add_page()
    f = _font(pdf)
    now = utcnow()

    def line(text: str, size: float = 10, style: str = "", h: float = 5.2):
        pdf.set_font(f, style, size)
        pdf.multi_cell(0, h, text if f == "dv" else text.encode("latin-1", "replace").decode("latin-1"),
                       new_x="LMARGIN", new_y="NEXT")

    line("Důkazní soubor", 18, "B", 9)
    line(title, 12, "B", 7)
    line(f"{muni.name} · vytvořeno {now:%d.%m.%Y %H:%M} UTC · vytvořil(a) {user.full_name} · "
         f"počet položek: {len(rows)}", 9)
    pdf.ln(3)
    line("Každá položka má vlastní otisk SHA-256 ze zachyceného záznamu (zdroj, autor, čas zveřejnění, čas zachycení, "
         "odkaz a přesné znění). Otisk lze kdykoli znovu spočítat a porovnat; jakákoli změna záznamu otisk změní.", 8.5)
    pdf.ln(2)
    line("Časová osa", 13, "B", 8)
    for i, r in enumerate(rows, 1):
        it = r["item"]
        line(f"{i}. {it.posted_at:%d.%m.%Y %H:%M} · {r['category']} · {r['name']} · {it.source.name}", 9.5)
    for i, r in enumerate(rows, 1):
        it = r["item"]
        pdf.ln(4)
        line(f"{i}. {r['category']} – {'komentář' if it.kind == 'comment' else 'příspěvek'}", 12, "B", 7)
        line(f"Autor: {r['name']}    Kde: {it.source.name}", 9.5)
        line(f"Zveřejněno: {it.posted_at:%d.%m.%Y %H:%M} UTC    Zachyceno: "
             f"{it.fetched_at:%d.%m.%Y %H:%M} UTC" if it.fetched_at else f"Zveřejněno: {it.posted_at:%d.%m.%Y %H:%M} UTC", 9.5)
        if it.permalink:
            line(f"Odkaz: {it.permalink}", 8.5)
        pdf.set_fill_color(242, 242, 242)
        pdf.set_font(f, "", 10.5)
        text = masking.mask_text(db, muni.id, it.text, user) or ""
        pdf.multi_cell(0, 5.6, text if f == "dv" else text.encode("latin-1", "replace").decode("latin-1"),
                       fill=True, new_x="LMARGIN", new_y="NEXT")
        if r["triggers"]:
            line("Spouštěcí slova: " + "; ".join(f"„{t}“" for t in r["triggers"]), 9)
        if r["reason"]:
            line(f"Důvod označení: {r['reason']}", 9)
        line(f"SHA-256: {r['sha']}", 8)
    pdf.ln(5)
    line("Záznam obsahuje jen to, co bylo veřejně viditelné v okamžiku zachycení. Označení je podnětem pro člověka, nikoli "
         "rozhodnutím o vině. Dokument je určen policii nebo právnímu zástupci, obsahuje osobní údaje a nesmí být zveřejněn.", 8)
    data = bytes(pdf.output())
    digest = hashlib.sha256(data).hexdigest()
    pkg = EvidencePackage(municipality_id=muni.id, title=title[:300], content_ids=[r["item"].id for r in rows],
                          sha256=digest, created_by=user.id)
    db.add(pkg)
    db.flush()
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    path = EVIDENCE_DIR / f"{pkg.id:05d}-{digest[:12]}.pdf"
    path.write_bytes(data)
    pkg.file_path = str(path)
    return pkg
