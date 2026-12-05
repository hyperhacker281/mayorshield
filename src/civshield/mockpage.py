"""A demo page that stands in for Facebook.

It shows the invented posts and comments of one synthetic source the way a social network
lays them out, so that "open the original" leads somewhere during a demonstration. It has its
own plain look and says on every page that it is not Facebook and that everything is invented.
"""
from __future__ import annotations

import html

from .connectors import load_feed

e = html.escape

CSS = """
*{box-sizing:border-box}body{margin:0;background:#eef0f3;color:#15171a;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.bar{background:#243b63;color:#fff;padding:12px 16px;font-weight:700;font-size:19px}
.demo{background:#fff4c2;color:#5a4500;padding:10px 16px;font-size:15px;border-bottom:1px solid #e6d58a}
.wrap{max-width:680px;margin:0 auto;padding:16px}
.head{background:#fff;border-radius:12px;padding:18px;margin:0 0 14px;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.head h1{margin:0 0 4px;font-size:26px}.head p{margin:0;color:#5b6270}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}.tabs a{background:#fff;border-radius:999px;padding:8px 14px;color:#243b63;text-decoration:none;font-size:15px;font-weight:600}
.tabs a.on{background:#243b63;color:#fff}
.post{background:#fff;border-radius:12px;padding:16px;margin:0 0 14px;box-shadow:0 1px 2px rgba(0,0,0,.08);scroll-margin-top:12px}
.who{display:flex;gap:10px;align-items:center;margin:0 0 8px}
.av{width:42px;height:42px;border-radius:50%;background:#c9d3e6;color:#243b63;display:grid;place-items:center;font-weight:700;flex:none}
.av.s{width:34px;height:34px;font-size:13px}
.name{font-weight:700}.time{color:#6b7280;font-size:14px}
.text{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 10px}
.pic{display:block;width:100%;max-width:420px;border-radius:10px;margin:0 0 10px}
.react{color:#6b7280;font-size:14px;border-top:1px solid #e5e7eb;padding-top:8px;margin-top:4px}
.c{display:flex;gap:8px;margin:10px 0 0;scroll-margin-top:12px}
.bub{background:#f0f2f5;border-radius:16px;padding:8px 12px;display:inline-block;max-width:100%}
.bub .text{margin:0}.kids{margin-left:42px}
:target>.bub,.post:target{outline:3px solid #f0b400;outline-offset:2px}
"""


def _ago(minutes: int) -> str:
    m = abs(minutes)
    if minutes > 0:
        return "právě teď"
    if m < 60:
        return f"před {m} min"
    if m < 1440:
        return f"před {m // 60} h"
    return f"před {m // 1440} dny" if m // 1440 > 1 else "včera"


def _initials(name: str) -> str:
    return "".join(w[0] for w in name.split()[:2]).upper()


def render(external_id: str) -> str | None:
    feed = load_feed()
    source = next((s for s in feed["sources"] if s["external_id"] == external_id), None)
    if source is None:
        return None
    names = {a["external_id"]: a["display_name"] for a in feed["authors"]}
    items = [i for i in feed["items"] if i["source"] == external_id]
    kids: dict[str, list] = {}
    for i in items:
        if i.get("parent"):
            kids.setdefault(i["parent"], []).append(i)

    def picture(i) -> str:
        img = i.get("image")
        return f'<img class="pic" src="/mock-media/{e(img["file"])}" alt="{e(img["text"])}">' if img else ""

    def comment(i) -> str:
        name = names.get(i["author"], "?")
        replies = "".join(comment(k) for k in kids.get(i["id"], []))
        return (f'<div class="c" id="{e(i["id"])}"><div class="av s">{e(_initials(name))}</div><div><div class="bub">'
                f'<div class="name">{e(name)}</div><p class="text">{e(i["text"])}</p>{picture(i)}</div>'
                f'<div class="time">{_ago(i["offset_min"])} · {i.get("reactions", 0)} 👍</div>'
                f'{f"<div>{replies}</div>" if replies else ""}</div></div>')

    posts = []
    for p in sorted((i for i in items if i["kind"] == "post"), key=lambda i: -i["offset_min"]):
        name = names.get(p["author"], "?")
        thread = "".join(comment(c) for c in kids.get(p["id"], []))
        posts.append(f'<article class="post" id="{e(p["id"])}"><div class="who"><div class="av">{e(_initials(name))}</div>'
                     f'<div><div class="name">{e(name)}</div><div class="time">{_ago(p["offset_min"])}</div></div></div>'
                     f'<p class="text">{e(p["text"])}</p>{picture(p)}'
                     f'<div class="react">{p.get("reactions", 0)} 👍 · {len(kids.get(p["id"], []))} komentářů</div>{thread}</article>')
    tabs = "".join(f'<a class="{"on" if s["external_id"] == external_id else ""}" href="/mock/{e(s["external_id"])}">'
                   f'{e(s["name"])}</a>' for s in feed["sources"])
    kind = "Stránka" if source["kind"] == "page" else "Skupina"
    return (f'<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" '
            f'content="width=device-width, initial-scale=1"><title>{e(source["name"])} – ukázka</title>'
            f'<style>{CSS}</style></head><body><div class="bar">Ukázková sociální síť</div>'
            f'<div class="demo">Ukázka pro prototyp Strážce starosty. Toto není Facebook. Obec, lidé i všechny příspěvky '
            f'jsou smyšlené. · Demo page, not Facebook. The town, the people and every post are invented.</div>'
            f'<div class="wrap"><div class="tabs">{tabs}</div><div class="head"><h1>{e(source["name"])}</h1>'
            f'<p>{kind} · {len(items)} příspěvků a komentářů</p></div>{"".join(posts)}</div></body></html>')
