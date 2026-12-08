# Strážce starosty

**A monitoring and decision workspace for a small-town mayor: what people say about the town, what needs a human decision, and what the town's own documents say.**

A mayor of a Czech municipality is mentioned every day in groups and pages they do not run. Most of it is ordinary politics. Some of it is a threat, a repeated insult, or a made-up claim that travels faster than the correction. At the same time the office has statutory duties — requests under Act 106/1999 must be answered on a deadline — and when something serious happens, the mayor needs a file that a police officer or a lawyer will accept.

Strážce pulls those threads into one place. It watches the pages and groups the office already follows, marks the items that deserve a second look, and puts them in a queue. **A person confirms, dismisses or escalates every mark.** The software never blocks, reports, publishes or contacts anyone on its own.

[Try the live demo](https://mayorshield-demo-git-demo-hypers-projects-e55131ba.vercel.app) · [How the demo works](#how-the-demo-works) · [Feature tour](#feature-tour) · [Run it locally](#run-the-demo-locally) · [Privacy](#privacy-and-limits)

![Strážce demo: the review queue of the invented town Smyšlenkov, a threat flagged with the sentence highlighted and Approve, Dismiss and Category controls](docs/demo-preview.png)

> **This repository is the public demo.** It contains the real interface — the same HTML, CSS and JavaScript the product runs — plus a self-contained sample dataset. It has no backend, no API keys, no accounts, no scraped content and no private infrastructure. The town, the people, the posts and the documents are invented.

## One click, no sign-up

The demo opens on the sign-in screen with the mayor's credentials already filled in. Press **Enter the demo** and you are inside the workspace of *Smyšlenkov (ukázka)*, a made-up Czech town.

Everything you do afterwards — approving a flag, opening a thread, drafting a reply to an information request, creating a proof file — runs against sample data held in the page. The state lasts until you reload. **Restart the demo** in the bar along the bottom puts it back exactly as it was.

## The problem it solves

| The mayor's day | What Strážce does |
| --- | --- |
| “Someone is calling me a thief in the local group.” | Marks the post, shows the thread around it, and offers a suggested reply you edit yourself |
| “Is this a threat or just anger?” | Classifies, explains why, and points at the exact sentence — then waits for a human verdict |
| “The same nonsense about the playground keeps coming back.” | Groups repeated factual claims, shows how fast each one spreads, and prepares a short notice you can publish |
| “The police asked for evidence.” | Builds a dated file with the text, the saved picture, the thread and the account's other flagged items, checksummed |
| “A request under Act 106 arrived and the deadline is Friday.” | Splits the mail into questions, compares them with earlier answers and your documents, drafts a reply with a confidence score |
| “Who is behind this account?” | Shows what the account wrote in *your* watched groups — never its private profile |

The design rule throughout: **the software points, a person decides.** Every screen says what it does not know, and nothing carries a consequence until someone confirms it.

## Feature tour

### Every day

- **Home** — the day in one screen: what is waiting, what is new, what changed since yesterday, and the items that need a decision today.
- **To review** — the queue of flagged posts and comments. Each card shows the sentence, the reason it was flagged, the thread, and the account's history. Confirm, dismiss, escalate, or undo a decision you have just made. Confirmed items leave the queue; dismissed ones stay searchable.
- **Rumours and answers** — repeated factual claims, how quickly each is spreading, whether a document in the town's knowledge base contradicts it, and a short notice ready for you to edit and publish yourself.
- **Early warnings** — accounts and threads whose behaviour changed: a sudden burst, a new account repeating one claim, a threat.
- **Conversations** — the watched groups and pages laid out the way they look on Facebook: posts, comments under each post, search across everything, and a full thread view.

### Look back

- **Summary** — how many people wrote, how many were new, reactions, comments and shares per group. People who simply take part are counted, never listed.
- **Trends and elections** — how topics move over time, with a separate view for the pre-election period.
- **Accounts to check** — only accounts with at least one flagged item, what the analysis suggests, and what the account actually wrote.
- **Proof files** — the evidence files created for the police or a lawyer, each with its items and checksum, downloadable again.

### Requests for information (Act 106/1999)

A second workspace, reached from the switch at the bottom of the window:

- **Overview** — deadlines in three days or past, new questions nobody has asked before, replies waiting for approval, and senders who file many requests at once.
- **Mail** — the mailbox, with each message classified as a request, a follow-up, an advert or other mail.
- **Requests** — every request with its status, deadline, the questions it contains and the reply built from earlier answers.
- **New questions** — the ones with no precedent and no document behind them; these come first.
- **Replies to approve** — drafted from your sources, each with a confidence score and the passages it used. You edit, approve or reject.
- **Many from one sender** — batched requests answered together in one email, as the law requires; they are never refused for being numerous.
- **Mailboxes and auto-send** — which mailbox is connected and the confidence threshold above which a clean reply may be sent without a person.

### Set up

- **What is running** — a status board: database, scraper, mailboxes, analysis, and what was last fetched.
- **APIs and keys** — connect the scraper, see the real per-item prices, set a monthly budget and watch the spend.
- **Facebook pages, Groups, Profiles of people, Suspicious accounts** — the sources being watched and what has been fetched from each.
- **Documents and websites** — the town's knowledge base: public documents, contracts, minutes and pages the analysis may quote.
- **People we protect** — staff and family members whose names are masked in what the app shows.
- **Managers and assistants** — the people who share the work, and what each of them may do.
- **Facebook and extension** — how the browser extension hands pages to the app.
- **Audit log** — every decision, who made it and when.

## How the demo works

The demo is the **real front end**. `index.html`, `app.js`, `i18n.js` and `app.css` are the product's own files, unmodified in behaviour. What changes is where the data comes from:

```text
index.html
├── i18n.js          Czech/English dictionary (the demo starts in English)
├── demo/demo.js     runs first: installs a fake fetch, then the app boots
└── app.js           the real single-page app, unchanged
```

`demo/demo.js` does four things before `app.js` runs:

1. **Loads four JSON dumps** of an invented town — posts and threads, the entity tables, per-item detail, and the Facebook mirror — synchronously from `demo/data/`.
2. **Replaces `window.fetch`** with a router that answers every `/api/…` call from those dumps, including the Act 106 endpoints.
3. **Shifts every date forward** by the difference between the day the dumps were taken and today, so the demo always looks current: deadlines land in the coming days, “today” really is today.
4. **Keeps changes in memory.** Approving a flag, dismissing an item, creating a proof file or editing a reply mutates the loaded data, so the screens react exactly as they would against a server. A reload restores the original.

Any request the router does not recognise is recorded in `window.__demoMiss` and the test suite fails on it, so a screen cannot silently break after an app change.

### What is in the sample town

| Data | Count |
| --- | --- |
| Posts and comments | 40 in the feed, across 4 groups and pages |
| Flagged items | 33, each with its thread and a suggested reply |
| Accounts | 13, two of them with an account review |
| Documents in the knowledge base | 19 |
| Repeated claims | 7 |
| Early warnings | 4 |
| Proof files | 1 |
| People protected | 3 |
| Act 106 requests | a full mailbox: overdue, due soon, new questions, drafts and one batch sender |

Every domain is `*.example` or `*.test`, every person is invented, and the pictures in `mock-media/` are drawings made for the demo. Links to invented addresses are intercepted and explained rather than followed.

## Run the demo locally

There is nothing to install and nothing to build. Serve the folder over HTTP — the demo reads its JSON with `XMLHttpRequest`, which browsers block on `file://`:

```bash
python3 -m http.server 8080
# then open http://localhost:8080/
```

Any static server works, including `npx serve`, Caddy or nginx. There is no package manager step, no environment variable and no key.

### Tests

The end-to-end suite drives the demo in Chromium and fails on any console error, any 4xx response and any request that leaves the page. It covers:

1. one click signs in and the workspace loads;
2. **every screen** — each route the app defines, plus twelve detail pages — renders from the sample data with no error banner;
3. the actions a visitor is likely to press keep working: reading a thread, approving a flag (it leaves the queue), opening an Act 106 request, and restarting the demo;
4. on a phone-sized window the demo bar and the app's own part switch do not overlap, and nothing scrolls sideways.

Run it in Docker, so nothing is installed on the host:

```bash
sh tests/run.sh
```

Point the same suite at a deployment instead of the working copy:

```bash
DEMO_URL=https://mayorshield-demo-git-demo-hypers-projects-e55131ba.vercel.app sh tests/run.sh
```

The image ships Chromium; the script installs the matching `@playwright/test` into a throwaway directory inside the container and writes screenshots to `test-results/`.

## Architecture of the product

The public repository ships the interface and the sample dataset. In its own deployment the same interface talks to a small service that holds the fetched posts, the flags, the documents and the requests:

```text
Browser (this SPA)
   │  JSON over HTTPS, bearer token in sessionStorage
   ▼
API service (FastAPI)
   │  scraped posts and comments, decisions, documents, mail
   ▼
Database + object storage for saved pictures and proof files
```

The interface has no build step and no framework: hash routing, one render function per screen, and a dictionary for Czech and English. That choice keeps the demo honest — the page a visitor clicks through is the page the mayor uses.

## Privacy and limits

- **No real data.** The town, its people, its posts, its documents and its requests are invented. No scrape, screenshot or profile from a real municipality is included.
- **No keys, no accounts, no infrastructure.** No API token, `.env` file, hostname or private network detail exists in this repository.
- **Nothing leaves the browser.** The suite asserts it: every request in the demo goes to the page's own origin, and there is no analytics, font CDN or third-party script.
- **The analysis is a suggestion.** Confidence scores describe the software's own certainty; they are not a verdict. The queue exists so that a person makes the call, and the audit log records who did.
- **The demo is not the product.** It has no scraper, no database and no mail connection; it cannot fetch, publish or send anything. Proof files are generated as a real PDF in the browser so the flow can be tried end to end.
- **The Czech legal text is illustrative.** Deadlines and wording follow the shape of Act 106/1999, but the demo is not legal advice and does not replace the office's own process.

## Repository layout

```text
index.html          entry point
app.js              the single-page app (all screens and the API client)
i18n.js             Czech and English dictionary
app.css             styles, light and dark
demo/demo.js        the fake API: fixtures, time shift, in-memory mutations
demo/demo.css       only the demo's own additions: the sign-in card and the bar
demo/data/*.json    the invented town
mock-media/         drawings used as saved pictures in the sample posts
docs/               the screenshot above
tests/              Playwright suite and the Docker runner
vercel.json         static deployment of the `demo` branch
```

## Deployment

The repository deploys as a static site. `vercel.json` serves the repository root, disables the build step, and enables deployments **only from the `demo` branch** — `main` is left for development and does not trigger a deployment.

## License

MIT — see [LICENSE](LICENSE).
