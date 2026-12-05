# Strážce starosty (MayorShield)

**A review desk for online comments and municipal information requests.**

Strážce groups repeated claims, flags comments for human review, highlights unusual activity, and helps staff assemble evidence or prepare a sourced response. It also includes a separate Act 106 workspace for tracking information requests and reviewing reply drafts.

[Open the interactive Strážce demo](https://strazce-live-demo.vercel.app/app/)

[![The Strážce review queue with fictional flagged comments](docs/demo-preview.png)](https://strazce-live-demo.vercel.app/app/)

## What is included

| Area | Workflows |
| --- | --- |
| Monitoring and review | Classify comments, preserve legitimate criticism, approve or dismiss flags, inspect recurring claims and prepare an answer |
| Evidence and alerts | Review activity spikes or lookalike pages and gather a proof file from selected items |
| Requests for information | Track requests, review questions and draft answers, and review grouped requests |
| Integrations | Optional use of operator-owned sources, analyzers, mailboxes and a browser extension for explicitly submitted page content |

The hosted demo uses fictional records and simulated actions. It runs in the browser independently of mail, Facebook, or other services.

## Start a private instance

Install Docker with Compose. Copy `.env.example` to `.env`. Generate separate random values for `DB_PASSWORD` and `CIVSHIELD_SECRET_KEY` with `openssl rand -hex 32`. Hexadecimal avoids escaping problems in the database URL. Set an admin email and a unique password in the same file.

```sh
cp .env.example .env
openssl rand -hex 32
docker compose config --quiet
docker compose up --build -d
```

Open [the admin desk](http://127.0.0.1:8100/admin/) with the credentials you entered, then create a municipality and its user accounts. Mayors and assistants sign in at [the review desk](http://127.0.0.1:8100/app/). The default Compose listener binds to loopback and keeps PostgreSQL on the internal network.

For an isolated sample environment, set `CIVSHIELD_DEMO_TOOLS=1` and choose a separate `CIVSHIELD_DEMO_PASSWORD`. The built-in rules analyzer can run without an AI provider key. Set up optional integrations with your own credentials and permission to use their data. Outgoing mail and Facebook writes are disabled in the default Compose configuration.

See [the MIT license](LICENSE) and keep the original copyright notices with the source.
