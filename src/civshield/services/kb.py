"""Knowledge base: store municipal documents, split them into passages, search them."""
from __future__ import annotations

import datetime as dt
import hashlib
import html
import ipaddress
import re
import socket
from typing import Optional
from urllib.parse import urljoin, urlparse

import httpx
from sqlalchemy import select, text as sql
from sqlalchemy.orm import Session

from .. import db as database
from ..models import KbChunk, KbDocument
from ..textutil import fts_query, stems

CHUNK_WORDS = 220
MAX_FETCH_BYTES = 2_000_000
_HEADING = re.compile(r"^(#{1,6}\s+.+|(Usnesení|Článek|Čl\.|§)\s.+)$")


class KbError(Exception):
    pass


def chunk_text(text: str) -> list[tuple[Optional[str], str]]:
    """Split a document into passages of about 150 to 300 words, keeping the nearest heading."""
    chunks: list[tuple[Optional[str], str]] = []
    heading: Optional[str] = None
    buf: list[str] = []
    words = 0

    def flush():
        nonlocal buf, words
        body = "\n".join(buf).strip()
        if body:
            chunks.append((heading, body))
        buf, words = [], 0

    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n")):
        block = block.strip()
        if not block:
            continue
        first = block.split("\n", 1)[0].strip()
        if _HEADING.match(first):
            flush()
            heading = first.lstrip("#").strip()
            block = block.split("\n", 1)[1].strip() if "\n" in block else ""
            if not block:
                continue
        n = len(block.split())
        if words and words + n > CHUNK_WORDS:
            flush()
        buf.append(block)
        words += n
    flush()
    return chunks


def html_to_text(page: str) -> tuple[Optional[str], str]:
    title = re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
    body = re.sub(r"<(script|style|nav|footer|header)\b.*?</\1>", " ", page, flags=re.I | re.S)
    body = re.sub(r"<h([1-6])[^>]*>(.*?)</h\1>", lambda m: "\n\n# " + m.group(2) + "\n\n", body, flags=re.I | re.S)
    body = re.sub(r"<(br|/p|/div|/li|/tr)\b[^>]*>", "\n\n", body, flags=re.I)
    body = html.unescape(re.sub(r"<[^>]+>", " ", body))
    body = re.sub(r"[ \t ]+", " ", body)
    body = re.sub(r"\n\s*\n\s*", "\n\n", body).strip()
    return (html.unescape(title.group(1)).strip() if title else None), body


def _assert_public_host(url: str) -> None:
    """Refuse URLs that point at this machine or a private network."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise KbError("Only http and https addresses can be added")
    try:
        infos = socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror:
        raise KbError(f"The address {parsed.hostname} could not be resolved")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise KbError("Addresses on private or local networks cannot be added")


def fetch_url_text(url: str) -> tuple[Optional[str], str]:
    """Download a public web page and return (title, text)."""
    current = url
    for _ in range(4):
        _assert_public_host(current)
        try:
            resp = httpx.get(current, timeout=10, follow_redirects=False,
                             headers={"User-Agent": "civshield-kb/0.1"})
        except httpx.HTTPError as exc:
            raise KbError(f"The page could not be downloaded: {exc.__class__.__name__}")
        if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
            current = urljoin(current, resp.headers["location"])
            continue
        if resp.status_code != 200:
            raise KbError(f"The page answered with status {resp.status_code}")
        if len(resp.content) > MAX_FETCH_BYTES:
            raise KbError("The page is larger than 2 MB")
        ctype = resp.headers.get("content-type", "")
        if "html" in ctype:
            return html_to_text(resp.text)
        if ctype.startswith("text/"):
            return None, resp.text
        raise KbError(f"Unsupported content type '{ctype}'. Add HTML or plain-text pages")
    raise KbError("Too many redirects")


def add_document(db: Session, municipality_id: int, title: str, text: str, *, source_type: str = "text",
                 url: Optional[str] = None, file_path: Optional[str] = None, visibility: str = "public",
                 doc_type: str = "other", valid_from: Optional[dt.date] = None,
                 valid_to: Optional[dt.date] = None, user_id: Optional[int] = None) -> KbDocument:
    text = (text or "").strip()
    if not text:
        raise KbError("The document has no text")
    doc = KbDocument(municipality_id=municipality_id, title=title.strip(), source_type=source_type, url=url,
                     file_path=file_path, visibility=visibility, doc_type=doc_type, valid_from=valid_from,
                     valid_to=valid_to, content_hash=hashlib.sha256(text.encode()).hexdigest(),
                     status="processing", uploaded_by=user_id)
    db.add(doc)
    db.flush()
    for i, (heading, body) in enumerate(chunk_text(text)):
        chunk = KbChunk(document_id=doc.id, municipality_id=municipality_id, chunk_index=i,
                        heading=heading or doc.title, text=body)
        db.add(chunk)
        db.flush()
        if database.is_sqlite():
            db.execute(sql("INSERT INTO kb_chunks_fts (heading, text, chunk_id, municipality_id) "
                           "VALUES (:h, :t, :c, :m)"),
                       {"h": f"{doc.title} {heading or ''}", "t": body, "c": chunk.id, "m": municipality_id})
    doc.status = "ready"
    db.commit()
    return doc


def delete_document(db: Session, doc: KbDocument) -> None:
    ids = db.scalars(select(KbChunk.id).where(KbChunk.document_id == doc.id)).all()
    if ids and database.is_sqlite():
        db.execute(sql(f"DELETE FROM kb_chunks_fts WHERE chunk_id IN ({','.join(str(int(i)) for i in ids)})"))
    # citations keep their copied quote and title; only the link to the passage is cleared
    db.execute(sql("UPDATE claim_evidence SET kb_chunk_id = NULL WHERE kb_chunk_id IN "
                   "(SELECT id FROM kb_chunks WHERE document_id = :d)"), {"d": doc.id})
    db.execute(sql("DELETE FROM kb_chunks WHERE document_id = :d"), {"d": doc.id})
    db.delete(doc)
    db.commit()


def search(db: Session, municipality_id: int, query: str, k: int = 8,
           on_date: Optional[dt.date] = None) -> list[tuple[KbChunk, float]]:
    """Best-matching passages of one municipality's knowledge base, most relevant first.

    `on_date` keeps only documents valid on that day, so an old budget is not used to judge
    a claim about this year.
    """
    scored: list[tuple[int, float]] = []
    q = fts_query(query)
    if not q:
        return []
    if database.is_sqlite():
        rows = db.execute(sql("SELECT chunk_id, bm25(kb_chunks_fts) AS score FROM kb_chunks_fts "
                              "WHERE kb_chunks_fts MATCH :q AND municipality_id = :m "
                              "ORDER BY score LIMIT :k"), {"q": q, "m": municipality_id, "k": k * 3}).all()
        scored = [(int(r[0]), -float(r[1])) for r in rows]
    else:  # portable fallback: shared word stems
        want = stems(query)
        for chunk in db.scalars(select(KbChunk).where(KbChunk.municipality_id == municipality_id)):
            overlap = len(want & stems(f"{chunk.heading} {chunk.text}"))
            if overlap:
                scored.append((chunk.id, float(overlap)))
        scored.sort(key=lambda r: -r[1])
    out: list[tuple[KbChunk, float]] = []
    for chunk_id, score in scored:
        chunk = db.get(KbChunk, chunk_id)
        if chunk is None:
            continue
        doc = chunk.document
        if on_date is not None:
            if (doc.valid_from and on_date < doc.valid_from) or (doc.valid_to and on_date > doc.valid_to):
                continue
        out.append((chunk, round(score, 3)))
        if len(out) >= k:
            break
    return out
