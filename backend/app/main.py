"""Minimal local Strazce API using only synthetic, in-memory records."""
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from hashlib import sha256
from html import escape
from . import shield_logic
from .demo_fixtures import comments, facts, survey

app = FastAPI(title="Strazce synthetic provider demo", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.get("/healthz")
def health():
    return {"status": "ok", "mode": "synthetic-demo"}


@app.get("/api/v1/shield/triage")
def get_triage():
    return shield_logic.triage(comments)


@app.get("/api/v1/shield/velocity")
def get_velocity():
    return shield_logic.velocity(comments)


@app.get("/api/v1/shield/insights")
def get_insights():
    return survey


def draft_evidence(kind: str) -> str:
    red_ids = [comment["comment_id"] for comment in shield_logic.triage(comments)["items"]["red"]]
    fingerprint = sha256(("Strazce demo evidence: " + ",".join(red_ids)).encode()).hexdigest()
    if kind == "police":
        heading = "Police notice (§ 158) — synthetic template"
    elif kind == "misdemeanor":
        heading = "Misdemeanour notice (§ 7) — synthetic template"
    else:
        raise HTTPException(status_code=400, detail="Unknown draft type")
    records = "\n".join(f"{index + 1}. {identifier} — synthetic record" for index, identifier in enumerate(red_ids))
    return "\n".join([
        heading,
        "Example Municipality · demonstration only",
        "",
        "This is a UI-only example, not a completed submission or legal advice.",
        "A person must review the available records, applicable law, jurisdiction and facts before deciding how to proceed.",
        "",
        "Selected sample records:",
        records,
        "",
        f"Generated SHA-256 fingerprint: {fingerprint}",
        "Every example item is derived from the local synthetic record identifiers.",
        "",
        "Reviewer signature: ................................",
    ])


@app.post("/api/v1/social-media/proof-files")
def create_proof(_: dict):
    # No storage: POST merely demonstrates the front-end request/response contract.
    return {"id": "DEMO-EVIDENCE-001", "stored": False}


@app.get("/api/v1/shield/proof-files/{proof_id}/legal", response_class=PlainTextResponse)
def get_legal(proof_id: str, kind: str):
    if proof_id != "DEMO-EVIDENCE-001":
        raise HTTPException(status_code=404, detail="Synthetic proof not found")
    return draft_evidence(kind)


@app.get("/api/v1/public/fact-check", response_class=HTMLResponse)
def fact_widget():
    articles = "".join(
        f"<article><h2>{escape(row['title'])}</h2><p>{escape(row['text'])}</p><small>{escape(row['source'])} · {escape(row['valid_from'])}</small></article>"
        for row in facts
    )
    return """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Example town · verified facts</title><style>
body{max-width:840px;margin:24px auto;padding:0 16px;font:16px/1.55 system-ui;background:#f5f7f8;color:#16333b}h1{font-size:26px}p{color:#4a6570}.notice{padding:12px;background:#fff6d5;border-radius:8px}article{background:white;border-radius:12px;padding:16px;margin:14px 0;border-left:4px solid #0b7a6e}article h2{font-size:19px;margin:0 0 6px}small{color:#4a6570}input{font:inherit;width:100%;padding:12px;border:1px solid #9cb0b7;border-radius:9px;box-sizing:border-box}
</style></head><body><h1>Facts on the record · Example town</h1><p class="notice">Synthetic fact-check illustration. These are not real municipal announcements or external sources.</p><input id="q" placeholder="Filter sample facts" aria-label="Filter sample facts"><div id="facts">""" + articles + """</div><script>
document.querySelector('#q').addEventListener('input',e=>{for(const a of document.querySelectorAll('article'))a.style.display=a.textContent.toLowerCase().includes(e.target.value.toLowerCase())?'':'none'});
</script></body></html>"""
