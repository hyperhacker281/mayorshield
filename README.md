# MayorShield · MayorDesk

**The original municipal workflow interface of MayorShield, kept visually intact and filled with sample data so it can be explored without a council account, database or private network.**

MayorDesk is the desk a mayor actually works from: incoming Act 106 requests, ordinary mail and social-media comments on one screen, each with the evidence and the draft reply beside it. The **Strážce** (Shield) view adds traffic-light comment triage, a campaign-velocity warning, SHA-256 evidence drafts and an embeddable fact-check page.

[Open the demo](https://mayorshield-demo-git-demo-hypers-projects-e55131ba.vercel.app) · [Run it locally](#run-it-locally) · [How the demo is wired](#how-the-demo-is-wired) · [Data provenance](#data-provenance)

## What you can try

The demo opens on **Přehled** (Dashboard) with the day's workload already assembled.

- **106 / E-maily** — open a request, read the extracted questions, compare the draft answer with its cited facts, and mark it done. Deadlines, duplicates and "already published" cases are all present.
- **Sociální sítě** — work through the comment queue: threats, private data, insults, repeated claims, spam, criticism. Every card carries a plain-language reason and the actions a human may take.
- **Strážce** — the three review tiers, the 15-minute velocity chart with its spike, the copy-paste detector, the evidence-draft buttons and the public fact-check preview.
- **Fakta** — the town's verified facts, with source links and usage counts.
- **Hotovo / Nastavení** — the completed log, connection states and the CS / EN switch.

Nothing is submitted, posted, hidden or reported. Every action ends in the interface as a local preview, a draft or a toast.

## The two parts

| Part | What it does |
|---|---|
| **MayorDesk** | The daily municipal desk: mail triage, Act 106 request analysis, social-media queue, fact register, settings. |
| **Strážce starosty** | Comment triage by severity, coordinated-campaign signals, evidence exports under § 158 tr. ř. / § 7 z. 251/2016, and a fact-check widget a town can embed. |

The interface deliberately keeps a person in the loop. The software classifies, groups and drafts; it never files a notice, hides a comment or sends a reply on its own.

## How the demo is wired

This release is a static frontend build. There is no API, no database and no outbound request.

```text
demo-app/                     React 18 + TypeScript + Vite
  src/v2/                     the original MayorDesk screens and styles
  src/v2/data.ts              the sample facts, letters, comments and claims
  src/v2/Shield.tsx           Strážce: local triage, velocity, evidence draft
  public/fact-check.html      self-contained public fact widget
  tests/demo.test.mjs         Playwright checks

backend/                      optional reference API (not used by the demo)
municipal-backend/            original Strážce router/service extracts (provenance)
```

Sample mode is the default: `VITE_USE_MOCKS !== "false"` in `src/services/client.ts`. With no `.env` file, every screen reads `src/v2/data.ts`, the Shield screen builds its triage from the same comments, and the evidence buttons compute a SHA-256 fingerprint in the browser with `crypto.subtle`. The Inter typeface is bundled under `public/fonts/`, so the page never contacts a font CDN.

The optional `backend/` is the FastAPI reference that the production screens were written against. It is useful for reading the intended contracts, but the demo does not start it or call it.

## Run it locally

**Docker** (nothing is installed on the host):

```bash
docker run --rm -it -p 5173:5173 -v "$PWD/demo-app:/app" -w /app node:24 \
  sh -c "npm ci && npm run dev -- --host 0.0.0.0"
```

Open <http://127.0.0.1:5173>.

**Node** (20 or newer):

```bash
cd demo-app
npm ci
npm run dev
```

Production build:

```bash
cd demo-app
npm ci
npm run build      # tsc -b && vite build → demo-app/dist
```

Browser checks — five scenarios on desktop and phone:

```bash
cd demo-app
npm ci
npx playwright install chromium   # once, on a normal machine
npm test
```

Or run the same suite in Playwright's container:

```bash
docker run --rm -v "$PWD/demo-app:/app" -w /app mcr.microsoft.com/playwright:v1.49.1-noble \
  sh -c "npm ci && npx playwright test"
```

The tests assert that the original shell renders, every main view is populated, the Shield triage and evidence draft work end to end, the fact widget filters, no HTTP request leaves the local origin, and a phone viewport does not scroll sideways.

## Data provenance

- **Facts and source links are real.** They come from the public website of the town of Stonařov (`stonarov.cz`) and were checked on 14 November 2026. The fact-check widget links to the original pages.
- **Everything else is invented.** The letters, requesters, comment authors, claims, survey answers and draft replies are fictional. Names are ordinary Czech names used as placeholders, not references to real people.
- **The demo is not affiliated with the town.** It is a portfolio walkthrough of the software, not an official municipal service.

The interface keeps its original Czech-first voice; the CS / EN switch translates the application chrome and the generated reasons.

## Deploying

The `vercel.json` file builds only `demo-app/` and rewrites application routes to `index.html`. Static files such as `/fact-check.html` and `/fonts/*` are served directly. Deployments are enabled for the `demo` branch only, so the source branch does not spend build minutes.

```bash
vercel --prod
```

or connect the repository to a Vercel project and push the `demo` branch.

## What this release deliberately does not do

- No Facebook, Instagram, e-mail, IMAP or data-box connection.
- No API keys, page tokens, mailbox credentials or private hostnames.
- No automatic takedown, police filing, comment hiding or message sending.
- No analytics, cookies or third-party requests.
- No real council correspondence or personal data.

## License

MIT. See [LICENSE](LICENSE).
