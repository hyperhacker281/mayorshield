# MayorShield · Strážce starosty

**The Strazce part of MayorShield: comment triage, coordinated-campaign signals, evidence drafts and a public fact register — built so a human always makes the decision.**

This repository is an isolated, sanitized release of the **Strážce starosty** (Mayor's Shield) module from a larger municipal platform. It contains the module's real logic and extracted UI, a runnable API with deliberately fictional records, and a self-contained browser walkthrough that needs no account, database, social network or AI provider.

[Try the interactive demo](https://mayorshield-demo-git-demo-hypers-projects-e55131ba.vercel.app) · [Run it locally](#run-the-demo-locally) · [API reference](#api-reference) · [Safety model](#what-this-release-deliberately-does-not-do)

![Strazce demo: triage tiers, campaign warning, velocity chart, fact widget and survey](docs/demo-preview.png)

## The problem it addresses

A mayor's office is mentioned hundreds of times a day across comment threads. Most of it is legitimate criticism that deserves an answer, some is coordinated repetition, and a small part may need evidence preserved for a qualified human to review. Strazce separates those jobs:

| Concern | How Strazce helps |
|---|---|
| **Triage** | Groups comments into *legitimate criticism*, *misinformation / rudeness* and *potentially unlawful* — with a plain-language reason, never a person score |
| **Coordinated activity** | Buckets comment timestamps and flags spikes above mean + 2 standard deviations, plus identical wording from three or more authors |
| **Evidence** | Builds a timestamped draft from selected records with a SHA-256 fingerprint so any edit is detectable |
| **Public trust** | Publishes a fact-register widget that a municipality can embed next to a claim |
| **Human judgment** | Everything is a draft: no automatic report, takedown, notification or legal filing |

## What you can try in the demo

1. **Compare the three review tiers.** Red, yellow and green cards carry the same categories and counts the API returns.
2. **Find the activity spike.** One 15-minute bucket is highlighted because it exceeds the statistical baseline; the repeated message from three authors is listed underneath.
3. **Generate a draft evidence file.** Choose *Police notice (§ 158)* or *Misdemeanour notice (§ 7)* and inspect the generated text and fingerprint. Copy or download it; nothing is submitted or stored.
4. **Open the public fact widget.** The embeddable page includes a live filter.
5. **Switch EN / CS.** The interface ships in English and Czech.

The hosted demo answers every API call from bundled fixtures. It never contacts an external origin.

## Architecture

```text
                    ┌──────────────────────────────────────┐
  Browser demo ────►│ React UI (demo-app)                  │
  (fixtures)        │ triage · velocity · evidence · facts │
                    └───────────────┬──────────────────────┘
                                    │ /api/v1 (FastAPI contract)
                    ┌───────────────▼──────────────────────┐
  Local API  ──────►│ backend/app                          │
  (synthetic       │ shield_logic.py  triage + velocity   │
   in-memory)      │ demo_fixtures.py 18 invented records │
                    │ main.py          draft + fact widget │
                    └──────────────────────────────────────┘

  municipal-backend/   original Strazce router/service extracts (provenance)
  municipal-frontend/  original Strazce React module extracts  (provenance)
```

The demo's adapter (`demo-app/src/demo-api.ts`) implements exactly the production contract — `GET /shield/triage`, `GET /shield/velocity`, `GET /shield/insights`, `POST /social-media/proof-files`, the legal-text endpoint and the fact widget — from local fixtures. Any other origin is refused with a synthetic `418` response rather than being proxied.

## Run the demo locally

Requirements: Node.js 22 or newer.

```bash
cd demo-app
npm ci
npm run dev
```

Open the printed local URL. To validate the production build and the browser checks:

```bash
npm run build
npx playwright install chromium   # once
npm test
```

The five browser tests assert the tier counts, the evidence draft and its fingerprint, the fact-widget filter, refusal of external requests, and a phone-sized layout without horizontal overflow.

## Run the API locally

Requirements: Python 3.11+.

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

Try it:

```bash
curl http://127.0.0.1:8000/healthz
curl http://127.0.0.1:8000/api/v1/shield/triage
curl -X POST http://127.0.0.1:8000/api/v1/social-media/proof-files \
     -H 'Content-Type: application/json' \
     -d '{"title":"Example evidence"}'
curl 'http://127.0.0.1:8000/api/v1/shield/proof-files/DEMO-EVIDENCE-001/legal?kind=police'
```

Run the backend tests:

```bash
pytest tests -q        # 7 tests
```

### Point the real UI at the real API

By default the adapter answers requests in the browser. To exercise the same components against the FastAPI service:

```bash
# terminal 1
cd backend && source .venv/bin/activate && uvicorn app.main:app --reload --port 8000

# terminal 2
cd demo-app
VITE_USE_REAL_API=true VITE_FACT_WIDGET=/api/v1/public/fact-check npm run dev
```

Vite proxies `/api` and `/healthz` to `127.0.0.1:8000`. Nothing else is forwarded.

## API reference

| Method | Path | Returns |
|---|---|---|
| `GET` | `/healthz` | `{"status":"ok","mode":"synthetic-demo"}` |
| `GET` | `/api/v1/shield/triage` | `counts`, `labels` and per-tier `items` |
| `GET` | `/api/v1/shield/velocity` | 15-minute `buckets`, `spikes`, `copy_paste`, `alert` |
| `GET` | `/api/v1/shield/insights` | Four-response synthetic mayor survey |
| `POST` | `/api/v1/social-media/proof-files` | `{"id":"DEMO-EVIDENCE-001","stored":false}` |
| `GET` | `/api/v1/shield/proof-files/{id}/legal?kind=police\|misdemeanor` | Plain-text draft with SHA-256 fingerprint |
| `GET` | `/api/v1/public/fact-check` | Standalone HTML fact widget |

CORS is limited to local development origins. There is no authentication because there is no real data and no write path — see the safety model below.

## Tests

| Suite | Command | Covers |
|---|---|---|
| Backend (7) | `cd backend && pytest tests -q` | API contract, tier counts, fingerprint, 404s, survey and widget |
| Browser (5) | `cd demo-app && npm test` | Rendered tiers, evidence flow, fact filter, external-request refusal, mobile layout |

## What this release deliberately does not do

- **No live social-media account, scraper or ingestion job.** The 18 comments are invented; authors are *Alex Example*, *Jordan Example* and so on.
- **No database, queue or persistence.** `POST` returns a fixed synthetic proof id and `stored: false`.
- **No AI or moderation provider.** Categories come from deterministic fixture data; the triage algorithm is visible in `backend/app/shield_logic.py`.
- **No automatic action.** Drafts are text for a person to review, edit, sign and decide whether to use. They are not legal advice and are not filings.
- **No profiling or ranking of people.** Triage groups comments, not authors.
- **No original deployment.** Private hostnames, credentials, account identifiers and the wider MayorDesk application were removed; the original Strazce extracts are kept only for provenance and are not built by this release.

> The velocity rule is intentionally simple and explainable. Thresholds and legal categories must be reviewed against the applicable jurisdiction before any real use.

## Repository map

```text
demo-app/               React + Vite synthetic walkthrough and Playwright tests
  src/ShieldPage.tsx    Extracted Strazce interface (triage, evidence, facts, survey)
  src/demo-api.ts       Local adapter implementing the FastAPI contract
  src/fixtures/         Deterministic responses generated from the backend
  public/fact-check.html  Embeddable public widget
backend/                Minimal FastAPI service with in-memory fictional data
  app/shield_logic.py   Triage + velocity algorithms
  tests/                7 pytest checks
municipal-backend/      Original Strazce router/service extracts (reference only)
municipal-frontend/     Original Strazce React extracts, MIT-licensed (reference only)
docs/                   Demo captures
vercel.json             Static demo build; only the demo branch deploys
```

## Deployment

The hosted demo is a static Vite build of `demo-app`. `vercel.json` runs the build from the repository root and serves `demo-app/dist`. Deployments are enabled only for the `demo` branch, so source changes on `main` never consume a deployment. No serverless function, environment variable or API key is required.

## Licensing and provenance

The Strazce module was built as part of a team project; the extracted frontend retains its MIT license in `municipal-frontend/LICENSE`. All names, comments, survey answers, facts and municipality references in this release are synthetic and were written for demonstration.
