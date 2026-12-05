"""Sources filled by a scraping service, for what Meta's own API does not reach:
groups the municipality does not run, pages of others, and the profiles of protected people.

Only Apify is connected. Each call is small and bounded, because every returned post and
comment is charged. A source is fetched only when
  - its municipality saved an Apify token that passed its test,
  - the mayor confirmed that Meta's permission is in place,
  - the month's cap of paid results is not used up,
  - and, for a profile, the person it belongs to agreed.

Actors used (https://apify.com/apify/...):
  facebook-groups-scraper    posts of a public group, each with its top comments
  facebook-posts-scraper     posts of a public page or profile
  facebook-comments-scraper  the full comment thread of one post
"""
from __future__ import annotations

import datetime as dt
from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session, object_session

from .connectors import ConnectorError, RawAuthor, RawItem
from .models import ApiUsage, IngestRun, PlatformConnection, Source, utcnow

APIFY_URL = "https://api.apify.com/v2"
ACTOR_GROUP = "apify~facebook-groups-scraper"
ACTOR_POSTS = "apify~facebook-posts-scraper"
ACTOR_COMMENTS = "apify~facebook-comments-scraper"
# No fixed count per source any more: a source is read for its period, and only the month's budget stops it.
# These are safety ceilings for one run, so a mistake can never empty the budget in a single call.
MAX_POSTS_PER_RUN = 1500
MAX_COMMENTS_PER_RUN = 3000
COMMENTS_PER_POST = 150
SYNC_LIMIT = 40           # larger calls run in the background on Apify and are collected when done
# What Apify charges per event on its free plan, read from the actors' own price lists (November 2026).
# A paid plan is cheaper, so this errs on the side of stopping early.
PRICE_USD = {"start": 0.001, "post": 0.005, "comment": 0.0025}


def apify_client():
    """The HTTP client for Apify. Tests replace this with a stand-in."""
    import httpx
    return httpx.Client(timeout=320)


def _call(method: str, path: str, token: str, **kw):
    with apify_client() as http:
        r = http.request(method, f"{APIFY_URL}/{path}", headers={"Authorization": f"Bearer {token}"}, **kw)
    if r.status_code in (401, 403):
        raise ConnectorError("Apify refused the token")
    if r.status_code == 402:
        raise ConnectorError("Apify says the account has no credit left")
    if r.status_code >= 400:
        try:
            message = (r.json().get("error") or {}).get("message")
        except ValueError:
            message = None
        raise ConnectorError(f"Apify answered {r.status_code}: {message or r.text[:160]}"[:280])
    return r.json()


def check_token(token: str) -> str:
    """Ask Apify who the token belongs to. This call is free. Returns the account name."""
    data = _call("GET", "users/me", token).get("data") or {}
    return data.get("username") or data.get("email") or "Apify account"


def run_actor(actor: str, token: str, payload: dict, max_items: int) -> list[dict]:
    """Run one actor and wait for its results. `max_items` is passed to Apify as a hard stop as well."""
    out = _call("POST", f"acts/{actor}/run-sync-get-dataset-items", token, json=payload,
                params={"maxItems": max_items, "timeout": 280})
    if not isinstance(out, list):
        raise ConnectorError("Apify returned something other than a list of results")
    good = [x for x in out if isinstance(x, dict) and not x.get("error")]
    bad = [x for x in out if isinstance(x, dict) and x.get("error")]
    if bad and not good:
        # the usual case: a private group, which no scraping service can or should read
        why = bad[0].get("errorDescription") or bad[0].get("error")
        raise ConnectorError(f"Apify could not read this address: {why}. Private groups cannot be read."[:280])
    return good[:max_items]


def run_actor_async(actor: str, token: str, payload: dict, max_items: int) -> list[dict]:
    """Start a run, wait for it however long it takes, then read its results. maxItems caps the charge."""
    import time
    r = _call("POST", f"acts/{actor}/runs", token, json=payload, params={"maxItems": max_items, "timeout": 3600})["data"]
    rid, ds = r["id"], r["defaultDatasetId"]
    status = "RUNNING"
    for _ in range(600):
        status = _call("GET", f"actor-runs/{rid}", token)["data"]["status"]
        if status not in ("READY", "RUNNING"):
            break
        time.sleep(8)
    out = _call("GET", f"datasets/{ds}/items", token, params={"clean": "true"})
    out = out if isinstance(out, list) else []
    good = [x for x in out if isinstance(x, dict) and not x.get("error")]
    if out and not good:
        bad = out[0] if isinstance(out[0], dict) else {}
        raise ConnectorError(f"Apify could not read this address: {bad.get('errorDescription') or bad.get('error')}. "
                             "Private groups cannot be read."[:280])
    return good[:max_items]


def connection_for(db: Session, municipality_id: int) -> Optional[PlatformConnection]:
    return db.scalar(select(PlatformConnection).where(PlatformConnection.municipality_id == municipality_id,
                                                      PlatformConnection.platform == "apify"))


def used_this_month(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> int:
    start = (now or utcnow()).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    runs = db.scalar(select(func.coalesce(func.sum(IngestRun.paid_results), 0))
                     .join(Source, IngestRun.source_id == Source.id)
                     .where(Source.municipality_id == municipality_id, IngestRun.started_at >= start)) or 0
    return runs + (db.scalar(select(func.coalesce(func.sum(ApiUsage.units), 0))
                             .where(ApiUsage.municipality_id == municipality_id, ApiUsage.provider == "apify",
                                    ApiUsage.at >= start)) or 0)


def spent_this_month(db: Session, municipality_id: int, now: Optional[dt.datetime] = None) -> float:
    start = (now or utcnow()).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    runs = float(db.scalar(select(func.coalesce(func.sum(IngestRun.cost_usd), 0.0))
                           .join(Source, IngestRun.source_id == Source.id)
                           .where(Source.municipality_id == municipality_id, IngestRun.started_at >= start)) or 0.0)
    return runs + float(db.scalar(select(func.coalesce(func.sum(ApiUsage.cost_usd), 0.0))
                                  .where(ApiUsage.municipality_id == municipality_id, ApiUsage.provider == "apify",
                                         ApiUsage.at >= start)) or 0.0)


def ready(db: Session, municipality_id: int) -> Optional[str]:
    """Why nothing may be fetched through Apify for this municipality now, or None."""
    conn = connection_for(db, municipality_id)
    if conn is None:
        return "No Apify token has been saved for this municipality"
    if conn.status != "ok":
        return "The Apify token has not passed its test"
    if conn.permission_confirmed_at is None:
        return "The mayor has not confirmed that Meta's permission is in place"
    budget = conn.monthly_budget_usd if conn.monthly_budget_usd is not None else 5.0
    if spent_this_month(db, municipality_id) + PRICE_USD["start"] + PRICE_USD["post"] > budget:
        return f"This month's budget of ${budget:.2f} for Apify is used up"
    return None


def range_payload(actor: str, fetch_from, fetch_until, cursor=None) -> dict:
    """Apify's own date filters for the period a source or scan is limited to."""
    out = {}
    newer = fetch_from.isoformat() if fetch_from else None
    if cursor and (not newer or cursor[:10] > newer):
        newer = cursor
    if newer:
        out["onlyPostsNewerThan"] = newer
    if fetch_until and actor == ACTOR_POSTS:
        out["onlyPostsOlderThan"] = (fetch_until + dt.timedelta(days=1)).isoformat()
    return out


def in_range(at: dt.datetime, fetch_from, fetch_until) -> bool:
    d = at.date()
    return (not fetch_from or d >= fetch_from) and (not fetch_until or d <= fetch_until)


def why_not(db: Session, source: Source) -> Optional[str]:
    """The reason this source may not be fetched now, or None when it may."""
    conn = connection_for(db, source.municipality_id)
    if conn is None:
        return "No Apify token has been saved for this municipality"
    if conn.status != "ok":
        return "The Apify token has not passed its test"
    if conn.permission_confirmed_at is None:
        return "The mayor has not confirmed that Meta's permission is in place"
    if source.kind == "profile":
        from .models import ProtectedPerson
        person = db.get(ProtectedPerson, source.protected_person_id) if source.protected_person_id else None
        if person is None or not person.consent_file or source.consent_confirmed_at is None:
            return "Waiting for the person's signed consent (PDF) — upload it under People we look out for"
        if not person.is_active:
            return "This person is paused on the list of people we look out for"
    if not source.url:
        return "This source has no address"
    if used_this_month(db, source.municipality_id) >= conn.monthly_cap:
        return f"This month's cap of {conn.monthly_cap} paid results is used up"
    budget = conn.monthly_budget_usd if conn.monthly_budget_usd is not None else 5.0
    if spent_this_month(db, source.municipality_id) + PRICE_USD["start"] + PRICE_USD["post"] > budget:
        return f"This month's budget of ${budget:.2f} for Apify is used up"
    return None


def _when(value) -> dt.datetime:
    if isinstance(value, (int, float)):
        return dt.datetime.fromtimestamp(value / 1000 if value > 1e11 else value, dt.timezone.utc).replace(tzinfo=None)
    try:
        return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00")).astimezone(dt.timezone.utc).replace(tzinfo=None)
    except ValueError:
        return utcnow()


def _int(value) -> int:
    try:
        return int(str(value).replace(",", "").strip() or 0)
    except ValueError:
        return 0


def _media(node: dict) -> list:
    out = []
    for m in node.get("media") or node.get("attachments") or []:
        if not isinstance(m, dict):
            continue
        url = ((m.get("photo_image") or {}).get("uri") or m.get("thumbnail") or (m.get("image") or {}).get("uri"))
        if url and str(url).startswith("https://"):
            text = (m.get("ocrText") or "").strip() or None
            # Facebook writes its own description of a picture; only real words in it are kept
            if text and text.lower().startswith(("may be an image", "no photo description")):
                text = None
            out.append({"kind": "image", "url": url, "text": text, "text_source": "scraper" if text else "unread"})
    return out[:4]


def _post_id(node: dict):
    return node.get("postId") or node.get("legacyId") or node.get("id")


def post_item(node: dict, owner_name: Optional[str] = None) -> Optional[RawItem]:
    post_id = _post_id(node)
    if not post_id:
        return None
    user = node.get("user") or {}
    name = user.get("name") or node.get("pageName") or "Unknown"
    return RawItem(
        external_id=str(post_id), kind="post", text=node.get("text") or "",
        posted_at=_when(node.get("timestamp") or node.get("time")), permalink=node.get("url") or node.get("topLevelUrl"),
        media=_media(node), reactions_count=_int(node.get("likes") or node.get("likesCount")),
        shares_count=_int(node.get("shares") or node.get("sharesCount")),
        author=RawAuthor(external_id=str(user.get("id") or name), display_name=name, profile_url=user.get("profileUrl"),
                         # the owner's own posts on their page or profile are context, not something to analyse
                         account_type="page" if owner_name else "person", is_official=bool(owner_name)),
        raw=node)


def comment_items(nodes: list[dict], post_external_id: str) -> list[RawItem]:
    """Comments in the order the service returned them. A reply hangs under the last comment one level up."""
    out: list[RawItem] = []
    last_at_depth: dict[int, str] = {}
    for c in nodes:
        cid = c.get("commentId") or c.get("id")
        if not cid or not (c.get("text") or _media(c)):
            continue
        depth = _int(c.get("threadingDepth"))
        parent = last_at_depth.get(depth - 1, post_external_id) if depth > 0 else post_external_id
        last_at_depth[depth] = str(cid)
        name = c.get("profileName") or "Unknown"
        out.append(RawItem(
            external_id=str(cid), kind="comment", text=c.get("text") or "", posted_at=_when(c.get("date")),
            parent_external_id=parent, permalink=c.get("commentUrl"), media=_media(c),
            reactions_count=_int(c.get("likesCount")),
            author=RawAuthor(external_id=str(c.get("profileId") or name), display_name=name,
                             profile_url=c.get("profileUrl")),
            raw=c))
    return out


class ApifyConnector:
    """Reads one source for its period, and afterwards only what is new. The month's budget is the only limit.

    History (once, when a source has a start date): pages and profiles are read backwards in steps until the
    start date; a group can only be read newest first, so it is asked for everything newer than the start date.
    If the budget runs out first, the next run carries on (pages from the oldest post stored).
    After that: the few most recently active posts (for new comments) and every post newer than the last one.
    Comments: only where a post has more than were stored, all of them up to a safety ceiling per post.
    """

    def __init__(self) -> None:
        import threading
        self.events = {"start": 0, "post": 0, "comment": 0}
        self._lock = threading.Lock()
        self.left_usd = 0.0

    @property
    def paid(self) -> int:
        return self.events["post"] + self.events["comment"]

    @property
    def cost_usd(self) -> float:
        return round(sum(PRICE_USD[k] * n for k, n in self.events.items()), 4)

    def afford(self, kind: str) -> int:
        return max(0, int((self.left_usd - self.cost_usd - PRICE_USD["start"]) / PRICE_USD[kind]))

    def _run(self, actor: str, token: str, payload: dict, limit: int, kind: str) -> list[dict]:
        """One paid call, cut down to what this month's money still allows."""
        with self._lock:
            limit = min(limit, self.afford(kind))
            if limit < 1:
                return []
            self.events["start"] += 1
        fn = run_actor_async if limit > SYNC_LIMIT else run_actor
        out = fn(actor, token, {**payload, "resultsLimit": limit}, limit)
        with self._lock:
            self.events[kind] += len(out)
        return out

    def _history(self, db, source, token, start) -> tuple[list[dict], bool]:
        """Posts of the source's period that are not stored yet. Returns them and whether the period is complete."""
        from .models import ContentItem
        frm = source.fetch_from.isoformat()
        if source.kind == "group":
            want = min(MAX_POSTS_PER_RUN, self.afford("post"))
            posts = self._run(ACTOR_GROUP, token, {**start, "viewOption": "CHRONOLOGICAL", "onlyPostsNewerThan": frm},
                              want, "post")
            return posts, len(posts) < want
        oldest = db.scalar(select(func.min(ContentItem.posted_at)).where(ContentItem.source_id == source.id,
                                                                         ContentItem.kind == "post"))
        if oldest and oldest.date() <= source.fetch_from:
            return [], True
        older = oldest.isoformat() if oldest else (
            (source.fetch_until + dt.timedelta(days=1)).isoformat() if source.fetch_until else None)
        posts: list[dict] = []
        seen: set = set()
        while len(posts) < MAX_POSTS_PER_RUN:
            n = min(100, MAX_POSTS_PER_RUN - len(posts))
            payload = {**start, "onlyPostsNewerThan": frm}
            if older:
                payload["onlyPostsOlderThan"] = older
            cap = min(n, self.afford("post"))
            if cap < 1:
                return posts, False                       # out of money: carry on next time
            chunk = self._run(ACTOR_POSTS, token, payload, n, "post")
            fresh = [x for x in chunk if str(_post_id(x)) not in seen]
            seen |= {str(_post_id(x)) for x in fresh}
            posts += fresh
            if len(chunk) < cap:
                return posts, True                        # nothing older in the period
            if cap < n:
                return posts, False
            dates = [_when(x.get("time") or x.get("timestamp")) for x in fresh if x.get("time") or x.get("timestamp")]
            if not fresh or not dates:
                return posts, True
            older = min(dates).isoformat()
        return posts, False

    def fetch_new(self, source, cursor, now):
        from concurrent.futures import ThreadPoolExecutor

        from .models import ContentItem
        from .services import secretbox

        db = object_session(source)
        reason = why_not(db, source)
        if reason:
            raise ConnectorError(reason)
        conn = connection_for(db, source.municipality_id)
        try:
            token = secretbox.open_(conn.token_encrypted)
        except secretbox.SecretError as exc:
            raise ConnectorError(str(exc))
        self.left_usd = conn.monthly_budget_usd - spent_this_month(db, source.municipality_id)
        start = {"startUrls": [{"url": source.url}]}
        known = {ext: (item_id, seen or 0) for ext, item_id, seen in db.execute(
            select(ContentItem.external_id, ContentItem.id, ContentItem.comments_seen)
            .where(ContentItem.source_id == source.id, ContentItem.kind == "post"))}
        rng = lambda actor, cur=None: range_payload(actor, source.fetch_from, source.fetch_until, cur)
        recheck = max(1, min(source.recheck_posts if source.recheck_posts is not None else 5, 25))

        history = bool(source.fetch_from) and getattr(source, "backfill_state", None) != "done"
        if history:
            posts, complete = self._history(db, source, token, start)
            source.backfill_state = "done" if complete else "partial"
            if cursor:     # posts written since the last run, besides the older ones
                actor = ACTOR_GROUP if source.kind == "group" else ACTOR_POSTS
                extra = {"viewOption": "CHRONOLOGICAL"} if source.kind == "group" else {}
                have = {str(_post_id(n)) for n in posts}
                posts += [n for n in self._run(actor, token, {**start, **extra, **rng(actor, cursor)}, MAX_POSTS_PER_RUN, "post")
                          if str(_post_id(n)) not in have]
        elif source.kind != "group":
            posts = self._run(ACTOR_POSTS, token, {**start, **rng(ACTOR_POSTS)}, recheck if cursor else MAX_POSTS_PER_RUN, "post")
            if cursor and not any(str(_post_id(n)) in known for n in posts) and len(posts) >= recheck:
                have = {str(_post_id(n)) for n in posts}
                more = self._run(ACTOR_POSTS, token, {**start, **rng(ACTOR_POSTS, cursor)}, MAX_POSTS_PER_RUN, "post")
                posts += [n for n in more if str(_post_id(n)) not in have]
        elif not cursor:
            posts = self._run(ACTOR_GROUP, token, {**start, "viewOption": "CHRONOLOGICAL", **rng(ACTOR_GROUP)}, 100, "post")
        else:
            posts = self._run(ACTOR_GROUP, token, {**start, "viewOption": "RECENT_ACTIVITY"}, recheck, "post")
            if not any(str(_post_id(n)) in known for n in posts) and len(posts) >= recheck:
                have = {str(_post_id(n)) for n in posts}
                more = self._run(ACTOR_GROUP, token, {**start, "viewOption": "CHRONOLOGICAL",
                                                      **rng(ACTOR_GROUP, cursor)}, MAX_POSTS_PER_RUN, "post")
                posts += [n for n in more if str(_post_id(n)) not in have]

        owner = source.name if source.kind in ("profile", "page") else None
        out: list[RawItem] = []
        newest: Optional[dt.datetime] = None
        jobs = []
        budget = MAX_COMMENTS_PER_RUN
        for node in posts:
            post = post_item(node, owner)
            if post is None:
                continue
            if not in_range(post.posted_at, source.fetch_from, source.fetch_until) and post.external_id not in known:
                continue
            item_id, seen = known.get(post.external_id, (None, 0))
            upstream = _int(node.get("commentsCount") if node.get("commentsCount") is not None else node.get("comments"))
            post.comments_upstream = upstream
            newest = max(newest, post.posted_at) if newest else post.posted_at
            free = comment_items(node.get("topComments") or [], post.external_id)     # come with a group post
            stored = set(db.scalars(select(ContentItem.external_id).where(ContentItem.root_post_id == item_id))) if item_id else set()
            fresh = [c for c in free if c.external_id not in stored]
            need = upstream - max(seen, len(stored))
            out.append(post)
            if need <= len(fresh) or not post.permalink or budget <= 0:
                post.comments_seen = upstream if need <= len(fresh) else len(stored) + len(fresh)
                out.extend(fresh)
                continue
            take = min(need, COMMENTS_PER_POST, budget)
            budget -= take
            jobs.append((post, take, stored, fresh, upstream, len(stored), need))

        def get(job):
            post, take = job[0], job[1]
            try:
                return self._run(ACTOR_COMMENTS, token, {"startUrls": [{"url": post.permalink}], "viewOption": "RECENT_ACTIVITY",
                                                         "includeNestedComments": True}, take, "comment")
            except ConnectorError:
                return []
        with ThreadPoolExecutor(3) as pool:
            results = list(pool.map(get, jobs))
        for (post, take, stored, fresh, upstream, had, need), got in zip(jobs, results):
            paid = [c for c in comment_items(got, post.external_id) if c.external_id not in stored]
            ids = {c.external_id for c in paid}
            comments = paid + [c for c in fresh if c.external_id not in ids]
            post.comments_seen = upstream if len(got) < take or take >= need else had + len(comments)
            out.extend(sorted(comments, key=lambda c: c.posted_at))
        out.sort(key=lambda r: (r.kind != "post", r.posted_at))
        if newest and cursor:
            newest = max(newest, _when(cursor))
        return out, (newest.isoformat() + "Z") if newest else cursor
