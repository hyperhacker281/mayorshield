"""Connectors bring posts and comments in from a source.

Facebook offers no API for reading groups, so the prototype ships a mock connector that
replays a synthetic feed against the clock. A real Page API connector and the manual
capture endpoint plug into the same shape without touching the rest of the system.
"""
from __future__ import annotations

import datetime as dt
import json
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Optional, Protocol

from .config import get_settings
from .models import Source


@dataclass
class RawAuthor:
    external_id: str
    display_name: str
    profile_url: Optional[str] = None
    account_type: str = "person"
    is_official: bool = False


@dataclass
class RawItem:
    external_id: str
    kind: str                       # post | comment
    author: RawAuthor
    text: str
    posted_at: dt.datetime
    parent_external_id: Optional[str] = None
    permalink: Optional[str] = None
    media: list = field(default_factory=list)
    reactions_count: int = 0
    shares_count: int = 0
    comments_upstream: Optional[int] = None     # a post: the platform's own comment count
    comments_seen: Optional[int] = None         # a post: that count once its new comments are in this batch
    raw: dict = field(default_factory=dict)


class ConnectorError(Exception):
    pass


class Connector(Protocol):
    def fetch_new(self, source: Source, cursor: Optional[str], now: dt.datetime) -> tuple[list[RawItem], Optional[str]]:
        """Return items that appeared after `cursor`, and the new cursor."""


@lru_cache(maxsize=4)
def _load_feed(path: str, mtime: float) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_feed() -> dict:
    path = get_settings().mock_feed
    if not path.exists():
        return {"sources": [], "authors": [], "items": [], "kb": []}
    return _load_feed(str(path), path.stat().st_mtime)


def mock_catalog() -> list[dict]:
    """Synthetic sources a mayor can add to the watch list in the prototype."""
    feed = load_feed()
    counts: dict[str, int] = {}
    for it in feed["items"]:
        counts[it["source"]] = counts.get(it["source"], 0) + 1
    return [{**s, "items_available": counts.get(s["external_id"], 0)} for s in feed["sources"]]


class MockConnector:
    """Replays the synthetic feed. An item's time is the moment the source was added plus its
    offset, so history loads at once and the rest arrives live, minute by minute."""

    def fetch_new(self, source, cursor, now):
        feed = load_feed()
        authors = {a["external_id"]: a for a in feed["authors"]}
        items = sorted((i for i in feed["items"] if i["source"] == source.external_id),
                       key=lambda i: (i["offset_min"], i["id"]))
        start = int(cursor or 0)
        out: list[RawItem] = []
        position = start
        for it in items[start:]:
            posted = source.created_at + dt.timedelta(minutes=it["offset_min"])
            if posted > now:
                break
            a = authors[it["author"]]
            out.append(RawItem(
                external_id=it["id"], kind=it["kind"], text=it["text"], posted_at=posted,
                parent_external_id=it.get("parent"),
                permalink=f"/mock/{source.external_id}#{it['id']}",        # the demo page that stands in for Facebook
                media=[{"kind": "image", "url": f"/mock-media/{it['image']['file']}", "text": it["image"]["text"],
                        "text_en": it["image"].get("text_en"), "text_source": "provided"}] if it.get("image") else [],
                reactions_count=it.get("reactions", 0), shares_count=it.get("shares", 0),
                author=RawAuthor(external_id=a["external_id"], display_name=a["display_name"],
                                 profile_url=f"https://facebook.example/profile/{a['external_id']}",
                                 account_type=a.get("account_type", "person"),
                                 is_official=a.get("is_official", False)),
                raw={k: v for k, v in it.items() if k != "offset_min"},
            ))
            position += 1
        return out, str(position)


GRAPH_URL = "https://graph.facebook.com/v21.0"
_FEED_FIELDS = ("id,message,created_time,permalink_url,from,full_picture,shares,"
                "reactions.summary(total_count).limit(0),"
                "comments.limit(100){id,message,created_time,permalink_url,from,parent,attachment,"
                "like_count}")


def graph_client():
    """The HTTP client for Meta's Graph API. Tests replace this with a stand-in."""
    import httpx
    return httpx.Client(timeout=30)


def graph_get(path: str, token: str, params: Optional[dict] = None) -> dict:
    with graph_client() as http:
        r = http.get(f"{GRAPH_URL}/{path}", params=params or {}, headers={"Authorization": f"Bearer {token}"})
    try:
        data = r.json()
    except ValueError:
        raise ConnectorError(f"Facebook answered {r.status_code} without data")
    if r.status_code >= 400 or "error" in data:
        message = (data.get("error") or {}).get("message") or f"status {r.status_code}"
        raise ConnectorError(f"Facebook refused the request: {message}"[:280])
    return data


def _when(value: str) -> dt.datetime:
    return dt.datetime.strptime(value.replace("+0000", "+00:00"), "%Y-%m-%dT%H:%M:%S%z").astimezone(
        dt.timezone.utc).replace(tzinfo=None)


class FacebookPageConnector:
    """Reads one Facebook page the municipality runs, through Meta's Graph API.

    It needs the page access key the mayor saved for that page, and it does nothing until that
    key has been tested successfully. Meta gives no such access to groups or personal profiles,
    so those stay on manual capture.
    """

    def fetch_new(self, source, cursor, now):
        from sqlalchemy import select
        from sqlalchemy.orm import object_session

        from .models import PlatformConnection
        from .services import secretbox

        db = object_session(source)
        conn = db.scalar(select(PlatformConnection).where(PlatformConnection.source_id == source.id)) if db else None
        if conn is None:
            raise ConnectorError("The Facebook Page API connector is not configured for this page: "
                                 "no access key has been saved")
        if conn.status != "ok":
            raise ConnectorError("The access key for this page has not been tested successfully yet")
        try:
            token = secretbox.open_(conn.token_encrypted)
        except secretbox.SecretError as exc:
            raise ConnectorError(str(exc))
        params = {"fields": _FEED_FIELDS, "limit": 50}
        if cursor:
            params["since"] = cursor
        data = graph_get(f"{conn.page_id}/feed", token, params)
        out: list[RawItem] = []
        newest = int(cursor) if cursor and cursor.isdigit() else 0
        for post in data.get("data", []):
            out.append(self._item(post, "post", None, conn.page_id))
            newest = max(newest, int(_when(post["created_time"]).replace(tzinfo=dt.timezone.utc).timestamp()))
            for c in (post.get("comments") or {}).get("data", []):
                parent = (c.get("parent") or {}).get("id") or post["id"]
                out.append(self._item(c, "comment", parent, conn.page_id))
        out.sort(key=lambda r: (r.posted_at, r.kind != "post"))
        return out, str(newest) if newest else cursor

    @staticmethod
    def _item(node: dict, kind: str, parent: Optional[str], page_id: str) -> RawItem:
        who = node.get("from") or {}
        picture = node.get("full_picture") or (((node.get("attachment") or {}).get("media") or {}).get("image")
                                               or {}).get("src")
        return RawItem(
            external_id=node["id"], kind=kind, text=node.get("message") or "", posted_at=_when(node["created_time"]),
            parent_external_id=parent, permalink=node.get("permalink_url"),
            media=[{"kind": "image", "url": picture}] if picture else [],
            reactions_count=((node.get("reactions") or {}).get("summary") or {}).get("total_count")
            or node.get("like_count") or 0,
            shares_count=(node.get("shares") or {}).get("count") or 0,
            author=RawAuthor(external_id=str(who.get("id") or "unknown"), display_name=who.get("name") or "Unknown",
                             profile_url=None, account_type="page" if str(who.get("id")) == page_id else "person",
                             is_official=str(who.get("id")) == page_id),
            raw=node)


class ManualCaptureConnector:
    """Sources filled by staff through POST /api/content/capture. Nothing to pull."""

    def fetch_new(self, source, cursor, now):
        return [], cursor


def connector_for(source: Source) -> Connector:
    if source.access_mode == "scraper":
        from .scrapers import ApifyConnector
        return ApifyConnector()
    return {"mock": MockConnector, "page_api": FacebookPageConnector,
            "manual_capture": ManualCaptureConnector}[source.access_mode]()
