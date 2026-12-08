"""Team Gama ideas merged into MayorDesk ("Strážce starosty"):
1. traffic-light triage (green = legitimate civic scrutiny, yellow = misinformation / rudeness, red = unlawful: threats, doxxing)
2. velocity alerts: sudden comment spikes and copy-pasted narratives (campaign early warning)
3. legal exports from a proof file: police notice (§ 158 tr. řádu) and misdemeanour-commission notice (§ 7 zák. č. 251/2016 Sb.)
4. public fact-check widget (verified town facts as an embeddable page)
5. survey insights (N = 769 mayors) from the hackathon data
Strictly ethical (Gama rule): no citizen blacklists, no profiling — counts and texts only, never author scores."""
from __future__ import annotations

import csv
import hashlib
import html
import re
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from app.services import social_store, town_facts

TIER = {
    "criticism": "green",
    "rude_political": "yellow",
    "false_or_repeated_claim": "yellow",
    "spam": "yellow",
    "personal_insult": "yellow",
    "threat": "red",
    "private_info": "red",
}
TIER_LABEL = {
    "green": "Legitimní kritika — odpovědět věcně",
    "yellow": "Dezinformace / hrubost — uvést fakta na pravou míru",
    "red": "Protiprávní — zajistit důkazy, zvážit podnět",
}


def tier_of(category: str | None) -> str:
    return TIER.get(category or "", "green")


def pairs_from_memory() -> list:
    return [(c, social_store.CLASSIFICATIONS.get(cid)) for cid, c in social_store.COMMENTS.items()]


def pairs_from_db(db) -> list:
    from app.services import social_repo
    return [(q.comment, q.classification) for q in social_repo.list_queue(db, "all")]


def triage(pairs: list) -> dict:
    """Every classified comment in its tier, newest first, with counts."""
    out = {"green": [], "yellow": [], "red": []}
    for c, cl in pairs:
        cid = c.id
        if not cl:
            continue
        t = tier_of(cl.category)
        out[t].append(dict(comment_id=str(cid), text=c.text, author=c.author_name, at=(c.created_at or c.captured_at).isoformat(),
                           category=cl.category, reason=cl.reason, permalink=c.permalink, urgent=cl.urgent))
    for t in out:
        out[t].sort(key=lambda x: x["at"], reverse=True)
    return dict(counts={t: len(v) for t, v in out.items()}, labels=TIER_LABEL, items=out)


def _norm(t: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", (t or "").lower())).strip()


def velocity(pairs: list, bucket_minutes: int = 15) -> dict:
    """Comments per time bucket; a bucket is a spike when it is >= 5 and > mean + 2 sd of the others.
    Copy-paste narratives: the same normalised text (>= 25 chars) posted by 3+ different authors."""
    times = []
    texts = defaultdict(set)
    for c, _ in pairs:
        at = c.created_at or c.captured_at
        if at.tzinfo is None:
            at = at.replace(tzinfo=timezone.utc)
        times.append(at)
        n = _norm(c.text)
        if len(n) >= 25:
            texts[n].add(c.author_name or str(c.id))
    if not times:
        return dict(buckets=[], spikes=[], copy_paste=[], alert=False)
    step = timedelta(minutes=bucket_minutes)
    start = min(times)
    counts = Counter(int((t - start) / step) for t in times)
    buckets = [dict(start=(start + i * step).isoformat(), count=counts.get(i, 0)) for i in range(max(counts) + 1)]
    spikes = []
    for i, b in enumerate(buckets):
        others = [x["count"] for j, x in enumerate(buckets) if j != i] or [0]
        mean, sd = statistics.mean(others), (statistics.pstdev(others) if len(others) > 1 else 0)
        if b["count"] >= 5 and b["count"] > mean + 2 * sd:
            spikes.append(dict(b, baseline=round(mean, 1)))
    copy = [dict(text=t, authors=len(a)) for t, a in texts.items() if len(a) >= 3]
    copy.sort(key=lambda x: -x["authors"])
    return dict(bucket_minutes=bucket_minutes, buckets=buckets[-96:], spikes=spikes, copy_paste=copy[:10], alert=bool(spikes or copy))


def _proof_lines(proof) -> list[str]:
    lines = []
    for i, it in enumerate(proof.timeline, 1):
        when = (it.created_at or it.captured_at)
        lines.append(f"{i}. {when:%d.%m.%Y %H:%M} — {it.author_name or 'neznámý autor'}: „{it.text}“")
        if it.permalink:
            lines.append(f"   Odkaz: {it.permalink}")
        lines.append(f"   SHA-256 záznamu: {it.item_hash}")
    return lines


def legal_export(proof, kind: str) -> str:
    """Pre-filled text the mayor can print, sign and send. Drafts only: a human always decides."""
    town = town_facts.get_town()
    office = town.get("name") or "obec"
    today = datetime.now().strftime("%d.%m.%Y")
    head = [f"{office}", f"Dne {today}", ""]
    if kind == "police":
        body = ["Policie České republiky", "", "PODNĚT K PROVEDENÍ ŠETŘENÍ",
                "podle § 158 odst. 1 zákona č. 141/1961 Sb., trestní řád", "",
                f"Věc: podezření ze spáchání trestného činu v souvislosti s příspěvky na sociální síti ({proof.title})", "",
                "Oznamuji skutečnosti nasvědčující tomu, že mohl být spáchán trestný čin (např. nebezpečné vyhrožování dle § 353 "
                "tr. zákoníku, pomluva dle § 184 tr. zákoníku nebo nebezpečné pronásledování dle § 354 tr. zákoníku). "
                "Právní kvalifikaci ponechávám na orgánech činných v trestním řízení.", "", "Zajištěné záznamy:"]
    else:
        body = ["Komise k projednávání přestupků / příslušný správní orgán", "",
                "OZNÁMENÍ PŘESTUPKU",
                "podle zákona č. 250/2016 Sb., o odpovědnosti za přestupky, a § 7 zákona č. 251/2016 Sb., o některých přestupcích", "",
                f"Věc: přestupek proti občanskému soužití ({proof.title})", "",
                "Oznamuji jednání, které může naplňovat skutkovou podstatu přestupku proti občanskému soužití "
                "(ublížení na cti, schválnosti nebo jiné hrubé jednání) spáchaného prostřednictvím sociální sítě.", "",
                "Zajištěné záznamy:"]
    tail = ["", f"Integrita důkazů: souhrnný otisk SHA-256 balíčku {proof.bundle_hash}.",
            f"Záznamy zajištěny {proof.created_at:%d.%m.%Y %H:%M} (UTC), každý záznam má vlastní otisk SHA-256; původní znění se nemění.",
            "", "Přílohy: tisk zajištěných příspěvků, soubor s otisky SHA-256.", "", "", "………………………………………", "podpis oznamovatele"]
    return "\n".join(head + body + _proof_lines(proof) + tail)


def widget_html() -> str:
    """Public fact-check page: the town's verified facts with their sources (for the municipal website, iframe)."""
    town = town_facts.get_town()
    rows = []
    for f in town_facts.list_facts():
        src = f'<a href="{html.escape(f["source_url"])}" target="_blank" rel="noopener">zdroj</a>' if f.get("source_url") else html.escape(f.get("source") or "")
        rows.append(f'<article><h3>{html.escape(f["title"])}</h3><p>{html.escape(f["text"])}</p>'
                    f'<small>{src} · ověřeno {html.escape(str(f.get("valid_from") or ""))}</small></article>')
    name = html.escape(town.get("name") or "Obec")
    return f"""<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fakta na pravou míru · {name}</title><style>
:root{{--bg:#f7f6f2;--card:#fff;--ink:#1d2433;--muted:#5b6475;--acc:#1f6f5c}}
@media(prefers-color-scheme:dark){{:root{{--bg:#12161d;--card:#1b212b;--ink:#e7eaf0;--muted:#9aa3b2;--acc:#5fc4a8}}}}
body{{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif;padding:16px}}
header{{max-width:760px;margin:0 auto 12px}} h1{{font-size:20px;margin:0}} header p{{color:var(--muted);margin:4px 0 0}}
input{{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #ccd;margin:10px 0;font:inherit;background:var(--card);color:var(--ink)}}
article{{max-width:760px;margin:0 auto 10px;background:var(--card);border-radius:12px;padding:12px 14px;border-left:4px solid var(--acc)}}
h3{{margin:0 0 4px;font-size:16px}} p{{margin:0 0 6px}} small{{color:var(--muted)}} a{{color:var(--acc)}}</style></head><body>
<header><h1>Fakta na pravou míru — {name}</h1><p>Ověřené informace z úřadu. Jediný oficiální zdroj pravdy.</p>
<input id="q" placeholder="Hledat (např. rozpočet, kanalizace, zastupitelstvo)…" oninput="for(const a of document.querySelectorAll('article'))a.style.display=a.textContent.toLowerCase().includes(this.value.toLowerCase())?'':'none'"></header>
{''.join(rows) or '<article>Zatím žádná ověřená fakta.</article>'}</body></html>"""


SURVEY = Path(__file__).resolve().parents[2] / "data" / "survey.csv"


@lru_cache(maxsize=1)
def survey() -> dict:
    """Key numbers from the hackathon survey of mayors (Gama analysis: N = 769)."""
    if not SURVEY.exists():
        return dict(n=0, questions=[])
    with SURVEY.open(encoding="utf-8-sig") as f:
        rows = list(csv.reader(f))
    head, data = rows[0], [r for r in rows[1:] if any(r)]
    want = [("Facebook", "Urážky na sociálních sítích"), ("zvýšila", "Roste míra urážek?"),
            ("cílené kampaně", "Cílené kampaně, pomluvy, výhrůžky"), ("umělá inteligence", "Využití AI při útocích"),
            ("Jaká je Vaše role", "Role respondentů"), ("zaměstnanců", "Velikost úřadu (zaměstnanci)")]
    qs = []
    for key, label in want:
        idx = next((i for i, h in enumerate(head) if key.lower() in h.lower()), None)
        if idx is None:
            continue
        cnt = Counter(r[idx].strip() for r in data if len(r) > idx and r[idx].strip())
        total = sum(cnt.values())
        qs.append(dict(label=label, question=head[idx].strip(), total=total,
                       answers=[dict(answer=a, count=c, pct=round(100 * c / total, 1)) for a, c in cnt.most_common(6)]))
    return dict(n=len(data), questions=qs, source="Průzkum „Starosta nesmí být terč“ (hackathon podklady)")


def fingerprint(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
