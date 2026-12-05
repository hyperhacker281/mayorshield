"""One-off backfill: spend the Apify credit left this cycle on history for every watched source.

Run inside the shield container:  python /tmp/backfill.py
Checks Apify's own usage counter before every call and stops before the account limit.
"""
import datetime as dt
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import func, select

from civshield import db as D
from civshield.config import get_settings

D.init_engine(get_settings().database_url)
from civshield import scrapers as sc  # noqa: E402
from civshield.connectors import ConnectorError  # noqa: E402
from civshield.models import ContentItem, IngestRun, Source, utcnow  # noqa: E402
from civshield.services import images, ingest, secretbox  # noqa: E402

MUNI = 1
MARGIN = 0.06           # left untouched so a last call can never cross the account limit
PER_POST_COMMENTS = 60
import os  # noqa: E402
DEEPER = os.getenv("DEEPER") == "1"      # second pass: go further back than what is stored
POST_SHARE = 0.6 if DEEPER else 0.25
db = D.SessionLocal()
conn = sc.connection_for(db, MUNI)
TOKEN = secretbox.open_(conn.token_encrypted)


def log(*a):
    print(dt.datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def left() -> float:
    d = sc._call("GET", "users/me/limits", TOKEN)["data"]
    return float(d["limits"]["maxMonthlyUsageUsd"]) - float(d["current"]["monthlyUsageUsd"])


def run_async(actor: str, payload: dict, max_items: int) -> list:
    """Start a run, wait for it, read its dataset. maxItems caps what Apify may charge for."""
    r = sc._call("POST", f"acts/{actor}/runs", TOKEN, json=payload, params={"maxItems": max_items, "timeout": 1200})["data"]
    rid, ds = r["id"], r["defaultDatasetId"]
    while True:
        st = sc._call("GET", f"actor-runs/{rid}", TOKEN)["data"]["status"]
        if st not in ("READY", "RUNNING"):
            break
        time.sleep(8)
    items = sc._call("GET", f"datasets/{ds}/items", TOKEN, params={"clean": "true"})
    good = [x for x in items if isinstance(x, dict) and not x.get("error")]
    if not good and items:
        bad = items[0] if isinstance(items[0], dict) else {}
        raise ConnectorError(f"{st}: {bad.get('errorDescription') or bad.get('error')}")
    return good[:max_items]


def backfill(src: Source, share: float) -> None:
    run = IngestRun(source_id=src.id, started_at=utcnow(), items_new=0, items_updated=0,
                    events={"start": 0, "post": 0, "comment": 0})
    db.add(run)
    ev = dict(run.events)
    owner = src.name if src.kind in ("profile", "page") else None
    want_posts = max(10, int(share * POST_SHARE / sc.PRICE_USD["post"]))
    stored = db.scalar(select(func.count()).select_from(ContentItem).where(ContentItem.source_id == src.id,
                                                                           ContentItem.kind == "post")) or 0
    if DEEPER and src.kind == "group":
        want_posts = min(int(share * 0.9 / sc.PRICE_USD["post"]), stored + want_posts)   # newest-first only: pay again for known ones
    nodes: list = []
    try:
        if src.kind == "group":
            nodes = run_async(sc.ACTOR_GROUP, {"startUrls": [{"url": src.url}], "viewOption": "CHRONOLOGICAL",
                                               "resultsLimit": want_posts}, want_posts)
            ev["start"] += 1
        else:
            oldest = db.scalar(select(func.min(ContentItem.posted_at)).where(ContentItem.source_id == src.id,
                                                                             ContentItem.kind == "post"))
            older = oldest.isoformat() if DEEPER and oldest else None
            seen = set()
            while len(nodes) < want_posts:
                n = min(25, want_posts - len(nodes))
                p = {"startUrls": [{"url": src.url}], "resultsLimit": n}
                if older:
                    p["onlyPostsOlderThan"] = older
                chunk = run_async(sc.ACTOR_POSTS, p, n)
                ev["start"] += 1
                fresh = [x for x in chunk if str(sc._post_id(x)) not in seen]
                if not fresh:
                    ev["post"] += len(chunk)
                    break
                seen |= {str(sc._post_id(x)) for x in fresh}
                nodes += fresh
                ev["post"] += len(chunk)
                dates = [sc._when(x.get("time") or x.get("timestamp")) for x in fresh if x.get("time") or x.get("timestamp")]
                if not dates or len(chunk) < n:
                    break
                older = min(dates).isoformat()
        if src.kind == "group":
            ev["post"] += len(nodes)
        log(src.name, "posts", len(nodes))
        posts = []
        for node in nodes:
            post = sc.post_item(node, owner)
            if post is None:
                continue
            post.comments_upstream = sc._int(node.get("commentsCount") if node.get("commentsCount") is not None else node.get("comments"))
            free = sc.comment_items(node.get("topComments") or [], post.external_id)
            item, created = ingest.store_item(db, src, post)
            run.items_new += created
            for c in sorted(free, key=lambda c: c.posted_at):
                _, cr = ingest.store_item(db, src, c)
                run.items_new += cr
            posts.append((item, post.comments_upstream or 0))
        db.flush()
        # comments: the posts with most missing comments first, until this source's share is spent
        spent = ev["start"] * sc.PRICE_USD["start"] + ev["post"] * sc.PRICE_USD["post"]
        budget = int(max(0, share - spent) / sc.PRICE_USD["comment"])
        todo = []
        for item, upstream in sorted(posts, key=lambda x: -x[1]):
            have = db.scalar(select(func.count()).select_from(ContentItem).where(ContentItem.root_post_id == item.id)) or 0
            need = min(upstream - have, PER_POST_COMMENTS)
            if need > 0 and item.permalink and budget > 0:
                take = min(need, budget)
                budget -= take
                todo.append((item, take))
        log(src.name, "comment calls", len(todo), "comments asked", sum(t for _, t in todo))

        def get(job):
            item, take = job
            try:
                return item, run_async(sc.ACTOR_COMMENTS, {"startUrls": [{"url": item.permalink}], "resultsLimit": take,
                                                           "viewOption": "RECENT_ACTIVITY", "includeNestedComments": True}, take)
            except ConnectorError as exc:
                log("  comments failed", item.id, exc)
                return item, []
        with ThreadPoolExecutor(3) as pool:
            for item, got in pool.map(get, todo):
                ev["start"] += 1
                ev["comment"] += len(got)
                for c in sorted(sc.comment_items(got, item.external_id), key=lambda c: c.posted_at):
                    _, cr = ingest.store_item(db, src, c)
                    run.items_new += cr
                item.comments_seen = db.scalar(select(func.count()).select_from(ContentItem)
                                               .where(ContentItem.root_post_id == item.id)) or 0
                db.commit()
        newest = max((i.posted_at for i, _ in posts), default=None)
        if newest:
            src.sync_cursor = newest.isoformat() + "Z"
        src.last_synced_at = utcnow()
        src.status = "active"
        try:
            images.keep_copies(db, list(db.scalars(select(ContentItem).where(
                ContentItem.source_id == src.id, ContentItem.fetched_at >= run.started_at))))
        except Exception as exc:  # noqa: BLE001
            log("  images", exc)
    except ConnectorError as exc:
        run.status, run.error = "error", str(exc)[:500]
        log(src.name, "ERROR", exc)
    run.events = ev
    run.paid_results = ev["post"] + ev["comment"]
    run.cost_usd = round(sum(sc.PRICE_USD[k] * n for k, n in ev.items()), 4)
    run.finished_at = utcnow()
    db.commit()
    log(src.name, "done: new", run.items_new, "est cost", run.cost_usd, "| Apify left", round(left(), 3))


ids = [int(x) for x in sys.argv[1:] if x.isdigit()] or [s.id for s in db.scalars(select(Source).where(
    Source.municipality_id == MUNI, Source.access_mode == "scraper").order_by(Source.id))]
for n, sid in enumerate(ids):
    remaining = left() - MARGIN
    if remaining < 0.05:
        log("credit used up, stopping")
        break
    share = remaining / (len(ids) - n)
    src = db.get(Source, sid)
    log("==", src.name, src.kind, "share USD", round(share, 2))
    backfill(src, share)
log("finished. Apify left", round(left(), 3))
