"""An evidence file for the police or a lawyer: one flagged post or comment as it was captured.

It is a single self-contained HTML page (print it to PDF from the browser): the text, who wrote it,
where and when, the saved picture, the thread it sits in, why it was flagged, what a person decided,
and other flagged items by the same account in date order. The page carries a SHA-256 checksum of
its own content, and a copy is kept on the server, so a later copy can be compared with the original.
"""
from __future__ import annotations

import base64
import hashlib
import html
import os
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session, object_session

from ..config import REPO_ROOT
from ..models import ContentItem, EvidencePackage, Flag, Municipality, User, utcnow
from . import images
from . import masking
from .accounts import profile_link

EVIDENCE_DIR = Path(os.getenv("CIVSHIELD_EVIDENCE_DIR", REPO_ROOT / "evidence"))
MIME = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif"}
FLAG_CS = {"threat": "Výhrůžka", "offensive": "Urážka", "contradicts_official_data": "Rozpor s úředními záznamy",
           "no_source": "Tvrzení bez zdroje"}
STATUS_CS = {"open": "čeká na posouzení", "confirmed": "potvrzeno člověkem", "dismissed": "zamítnuto",
             "escalated": "předáno k právnímu posouzení"}


def _e(value) -> str:
    return html.escape(str(value if value is not None else ""))


def _when(value) -> str:
    return value.strftime("%d.%m.%Y %H:%M UTC") if value else "–"


def _pictures(item: ContentItem) -> str:
    out = []
    for m in item.media or []:
        if not isinstance(m, dict) or m.get("kind") != "image":
            continue
        path = images.local_path(m)
        tag = ""
        if path is not None and path.stat().st_size <= 4_000_000:
            data = base64.b64encode(path.read_bytes()).decode()
            tag = f'<img src="data:{MIME.get(path.suffix, "image/jpeg")};base64,{data}" alt="">'
        notes = "".join(f"<div><b>{label}:</b> {_e(m[key])}</div>" for key, label in
                        (("description", "Co je na obrázku"), ("text", "Slova na obrázku")) if m.get(key))
        out.append(f'<figure>{tag or "<p><i>Kopie obrázku není uložena.</i></p>"}<figcaption>{notes}</figcaption></figure>')
    return "".join(out)


def _who(author, user: User) -> tuple[str, str | None, bool]:
    """Name and profile link as this user may see them, and whether the name is a stand-in."""
    if masking.masking_on(object_session(author), author.municipality_id) and not masking.sees_name(author, user):
        return masking.stand_in(author), None, True
    return author.display_name, profile_link(author), False


def _item_block(db: Session, item: ContentItem, title: str, user: User) -> str:
    name, link, masked = _who(item.author, user)
    text = masking.mask_text(db, item.municipality_id, item.text, user)
    return f"""<section class="item"><h3>{_e(title)}</h3>
<table>
<tr><th>Autor</th><td>{_e(name)}{' <i>(zástupné jméno, skutečné je skryto)</i>' if masked else ''}{f' · <a href="{_e(link)}">{_e(link)}</a>' if link else ''}</td></tr>
<tr><th>Kde</th><td>{_e(item.source.name)}{f' · <a href="{_e(item.source.url)}">{_e(item.source.url)}</a>' if item.source.url else ''}</td></tr>
<tr><th>Zveřejněno</th><td>{_when(item.posted_at)}</td></tr>
<tr><th>Zachyceno</th><td>{_when(item.fetched_at)}</td></tr>
<tr><th>Odkaz</th><td>{f'<a href="{_e(item.permalink)}">{_e(item.permalink)}</a>' if item.permalink else '–'}</td></tr>
<tr><th>Otisk zachyceného záznamu (SHA-256)</th><td class="mono">{_e(item.capture_hash)}</td></tr>
</table>
<blockquote>{_e(text)}</blockquote>{_pictures(item)}</section>"""


def build(db: Session, flag: Flag, muni: Municipality, user: User) -> EvidencePackage:
    item = flag.content
    root = db.get(ContentItem, item.root_post_id) if item.root_post_id else None
    parent = db.get(ContentItem, item.parent_id) if item.parent_id and item.parent_id != item.root_post_id else None
    others = db.execute(select(Flag, ContentItem).join(ContentItem, Flag.content_id == ContentItem.id)
                        .where(ContentItem.author_id == item.author_id, Flag.municipality_id == muni.id,
                               Flag.status != "dismissed", Flag.id != flag.id)
                        .order_by(ContentItem.posted_at)).all()
    now = utcnow()
    rows = "".join(
        f"<tr><td>{_when(c.posted_at)}</td><td>{_e(FLAG_CS.get(f.flag_type, f.flag_type))}</td>"
        f"<td>{_e(STATUS_CS.get(f.status, f.status))}</td><td>{_e(c.source.name)}</td>"
        f"<td>{_e((masking.mask_text(db, muni.id, c.text, user) or '')[:300])}</td><td>{f'<a href={chr(34)}{_e(c.permalink)}{chr(34)}>odkaz</a>' if c.permalink else ''}</td></tr>"
        for f, c in others)
    body = f"""<h1>Záznam o incidentu</h1>
<p class="sub">{_e(muni.name)} · vytvořeno {_when(now)} · vytvořil(a) {_e(user.full_name)}</p>
<table>
<tr><th>Druh</th><td>{_e(FLAG_CS.get(flag.flag_type, flag.flag_type))} (závažnost {flag.severity} ze 4)</td></tr>
<tr><th>Proč bylo označeno</th><td>{_e(masking.mask_text(db, muni.id, flag.reason, user))}</td></tr>
<tr><th>Stav</th><td>{_e(STATUS_CS.get(flag.status, flag.status))}{f' · {_when(flag.reviewed_at)}' if flag.reviewed_at else ''}</td></tr>
<tr><th>Poznámka posuzovatele</th><td>{_e(flag.review_note) or '–'}</td></tr>
</table>
<h2>Označený {'komentář' if item.kind == 'comment' else 'příspěvek'}</h2>{_item_block(db, item, 'Znění', user)}
{('<h2>Souvislosti</h2>' + (_item_block(db, root, 'Příspěvek, pod kterým komentář je', user) if root else '')
  + (_item_block(db, parent, 'Komentář, na který odpovídá', user) if parent else '')) if root or parent else ''}
<h2>Další označené položky téhož účtu ({len(others)})</h2>
{f'<table class="tl"><tr><th>Kdy</th><th>Druh</th><th>Stav</th><th>Kde</th><th>Znění</th><th></th></tr>{rows}</table>' if others else '<p>Žádné.</p>'}
{'<p class="note"><b>Jména jsou skryta.</b> Místo skutečných jmen jsou uvedena zástupná jména a odkazy na profily chybí. Odkaz na původní příspěvek zůstává, policie podle něj autora dohledá. Přiložené obrázky jsou snímky z původní stránky a mohou jména obsahovat. Záznam se skutečným jménem lze vytvořit jen po vědomém odkrytí jména starostou, které se zapisuje do protokolu.</p>' if _who(item.author, user)[2] else ''}
<p class="note">Záznam obsahuje jen to, co bylo veřejně viditelné na Facebooku v okamžiku zachycení. Označení je podnětem pro
člověka, nikoli rozhodnutím o vině. Dokument je určen policii nebo právnímu zástupci; obsahuje osobní údaje a nesmí být zveřejněn.</p>"""
    digest = hashlib.sha256(body.encode("utf8")).hexdigest()
    page = f"""<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Záznam o incidentu – {_e(muni.name)}</title>
<style>body{{font:15px/1.5 system-ui,sans-serif;max-width:820px;margin:24px auto;padding:0 20px;color:#111}}
h1{{margin:0}}h2{{margin:28px 0 8px;border-bottom:1px solid #999;padding-bottom:4px}}h3{{margin:14px 0 6px;font-size:15px}}
.sub{{color:#444;margin:4px 0 16px}}table{{border-collapse:collapse;width:100%;margin:0 0 10px}}
th,td{{text-align:left;vertical-align:top;padding:5px 8px;border:1px solid #bbb;overflow-wrap:anywhere}}th{{width:210px;background:#f1f1f1}}
.tl th{{width:auto}}blockquote{{margin:8px 0;padding:10px 14px;border-left:4px solid #555;background:#f6f6f6;white-space:pre-wrap;overflow-wrap:anywhere}}
figure{{margin:8px 0}}img{{max-width:100%;max-height:420px}}.mono{{font-family:ui-monospace,monospace;font-size:12px}}
.note{{font-size:13px;color:#444;margin-top:22px}}.sum{{margin-top:18px;font-size:12px}}@media print{{body{{margin:0}}a{{color:#000}}}}</style></head>
<body>{body}<p class="sum mono">Kontrolní součet obsahu (SHA-256): {digest}</p></body></html>"""
    pkg = EvidencePackage(municipality_id=muni.id, title=f"{FLAG_CS.get(flag.flag_type, flag.flag_type)}: {_who(item.author, user)[0]}, "
                          f"{item.posted_at:%d.%m.%Y}"[:300],
                          content_ids=[item.id] + [c.id for _, c in others], sha256=digest, created_by=user.id)
    db.add(pkg)
    db.flush()
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    path = EVIDENCE_DIR / f"{pkg.id:05d}-{digest[:12]}.html"
    path.write_text(page, encoding="utf8")
    pkg.file_path = str(path)
    return pkg


def read(pkg: EvidencePackage) -> str | None:
    path = Path(pkg.file_path or "")
    return path.read_text(encoding="utf8") if path.is_file() else None
