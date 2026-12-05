"""The eighteen tables of docs/CHALLENGE2_FACEBOOK_MONITOR_PLAN.md, section 5.

All timestamps are naive UTC. Every table that holds municipal data carries
`municipality_id`, and every query in the API filters on it.
"""
from __future__ import annotations

import datetime as dt
from typing import Optional

from sqlalchemy import (JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text,
                        UniqueConstraint, text)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)


def FK(target: str, **kw):
    return mapped_column(ForeignKey(target), **kw)


# ---------------------------------------------------------------- tenancy and access

class Municipality(Base):
    __tablename__ = "municipalities"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    region: Mapped[Optional[str]] = mapped_column(String(120))
    population: Mapped[Optional[int]]
    office_size: Mapped[Optional[str]] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(20), default="active")
    # real names of commenters hidden behind stand-in names; the mayor can switch it off, with a reason
    mask_names: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20))  # admin | mayor | manager
    municipality_id: Mapped[Optional[int]] = FK("municipalities.id", nullable=True)
    created_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    can_view_authors: Mapped[bool] = mapped_column(Boolean, default=False)
    can_manage_sources: Mapped[bool] = mapped_column(Boolean, default=False)
    can_manage_kb: Mapped[bool] = mapped_column(Boolean, default=False)
    can_decide_reviews: Mapped[bool] = mapped_column(Boolean, default=False)
    can_export: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    municipality: Mapped[Optional[Municipality]] = relationship()

    __table_args__ = (
        # exactly one active mayor per municipality
        Index("one_mayor", "municipality_id", unique=True,
              sqlite_where=text("role = 'mayor' AND is_active = 1"),
              postgresql_where=text("role = 'mayor' AND is_active")),
    )


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[Optional[int]] = FK("users.id", nullable=True)
    municipality_id: Mapped[Optional[int]] = FK("municipalities.id", nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(60))
    entity_type: Mapped[Optional[str]] = mapped_column(String(60))
    entity_id: Mapped[Optional[int]]
    detail: Mapped[Optional[dict]] = mapped_column(JSON)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow, index=True)


# ---------------------------------------------------------------- sources and content

class Source(Base):
    __tablename__ = "sources"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    platform: Mapped[str] = mapped_column(String(30), default="facebook")
    kind: Mapped[str] = mapped_column(String(20))  # page | group | profile (of a protected person)
    is_official: Mapped[bool] = mapped_column(Boolean, default=False)
    municipality_is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    external_id: Mapped[str] = mapped_column(String(120))
    name: Mapped[str] = mapped_column(String(300))
    url: Mapped[Optional[str]] = mapped_column(String(500))
    access_mode: Mapped[str] = mapped_column(String(30), default="mock")  # mock | page_api | manual_capture | scraper
    # --- sources filled by a scraping service. Every number here exists to keep the cost bounded.
    scraper_provider: Mapped[Optional[str]] = mapped_column(String(30))          # apify
    fetch_limit: Mapped[int] = mapped_column(Integer, default=5)                 # posts per run
    # how many of the most recently active posts are looked at again for new comments (0 = never)
    recheck_posts: Mapped[int] = mapped_column(Integer, default=5)
    fetch_comments: Mapped[bool] = mapped_column(Boolean, default=True)          # full comment threads cost extra
    comments_limit: Mapped[int] = mapped_column(Integer, default=30)             # comments per run, all posts together
    fetch_every_hours: Mapped[Optional[int]] = mapped_column(Integer)            # empty: only when someone presses the button
    # the period to fetch: posts written from / until these days. No end means it keeps following new posts.
    fetch_from: Mapped[Optional[dt.date]] = mapped_column(Date)
    fetch_until: Mapped[Optional[dt.date]] = mapped_column(Date)
    backfill_state: Mapped[Optional[str]] = mapped_column(String(20))           # None/partial: history still to read | done
    # --- a profile belongs to a protected person, and is read only with that person's agreement
    protected_person_id: Mapped[Optional[int]] = FK("protected_people.id", nullable=True)
    consent_confirmed_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    consent_confirmed_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(20), default="active")    # active | paused | error
    sync_cursor: Mapped[Optional[str]] = mapped_column(String(200))
    last_synced_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    added_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "platform", "external_id"),)


class IngestRun(Base):
    __tablename__ = "ingest_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = FK("sources.id", index=True)
    started_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    finished_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    items_new: Mapped[int] = mapped_column(Integer, default=0)
    items_updated: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="ok")
    error: Mapped[Optional[str]] = mapped_column(Text)
    # results a paid scraping service returned in this run: this is what it charges for
    paid_results: Mapped[int] = mapped_column(Integer, default=0)
    # the same in money, from the service's price per event, and the events themselves
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    events: Mapped[Optional[dict]] = mapped_column(JSON)


class Author(Base):
    """A Facebook account as seen by one municipality. Only public profile data, no inferred identity."""
    __tablename__ = "authors"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    platform: Mapped[str] = mapped_column(String(30), default="facebook")
    external_id: Mapped[str] = mapped_column(String(120))
    display_name: Mapped[str] = mapped_column(String(300))
    profile_url: Mapped[Optional[str]] = mapped_column(String(500))
    pseudonym: Mapped[str] = mapped_column(String(40))
    account_type: Mapped[str] = mapped_column(String(20), default="person")
    is_official: Mapped[bool] = mapped_column(Boolean, default=False)
    first_seen_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    last_seen_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "platform", "external_id"),)


class ContentItem(Base):
    """Posts and comments in one table, so flags and analysis point at a single id."""
    __tablename__ = "content_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id")
    source_id: Mapped[int] = FK("sources.id")
    kind: Mapped[str] = mapped_column(String(10))  # post | comment
    external_id: Mapped[str] = mapped_column(String(160))
    parent_id: Mapped[Optional[int]] = FK("content_items.id", nullable=True)
    root_post_id: Mapped[Optional[int]] = FK("content_items.id", nullable=True, index=True)
    author_id: Mapped[int] = FK("authors.id")
    text: Mapped[str] = mapped_column(Text)
    permalink: Mapped[Optional[str]] = mapped_column(String(600))
    media: Mapped[Optional[list]] = mapped_column(JSON)
    posted_at: Mapped[dt.datetime] = mapped_column(DateTime)
    fetched_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    reactions_count: Mapped[int] = mapped_column(Integer, default=0)
    comments_count: Mapped[int] = mapped_column(Integer, default=0)
    # a post only: how many comments the platform says it has, and that number when its comments were last fetched.
    # The difference is how many new comments there are to pay for.
    comments_upstream: Mapped[Optional[int]] = mapped_column(Integer)
    comments_seen: Mapped[Optional[int]] = mapped_column(Integer)
    shares_count: Mapped[int] = mapped_column(Integer, default=0)
    text_hash: Mapped[str] = mapped_column(String(64))
    capture_hash: Mapped[str] = mapped_column(String(64))
    raw: Mapped[Optional[dict]] = mapped_column(JSON)
    is_deleted_upstream: Mapped[bool] = mapped_column(Boolean, default=False)
    analysis_status: Mapped[str] = mapped_column(String(20), default="pending")  # pending|done|skipped|error|not_czech

    author: Mapped[Author] = relationship()
    source: Mapped[Source] = relationship()

    __table_args__ = (
        UniqueConstraint("source_id", "external_id"),
        Index("ix_content_muni_posted", "municipality_id", "posted_at"),
        Index("ix_content_author_posted", "author_id", "posted_at"),
        Index("ix_content_status", "analysis_status"),
        Index("ix_content_text_hash", "text_hash"),
    )


# ---------------------------------------------------------------- knowledge base

class KbDocument(Base):
    __tablename__ = "kb_documents"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    title: Mapped[str] = mapped_column(String(300))
    source_type: Mapped[str] = mapped_column(String(10))  # url | file | text
    url: Mapped[Optional[str]] = mapped_column(String(600))
    file_path: Mapped[Optional[str]] = mapped_column(String(600))
    visibility: Mapped[str] = mapped_column(String(10), default="public")  # public | private
    doc_type: Mapped[str] = mapped_column(String(20), default="other")
    valid_from: Mapped[Optional[dt.date]] = mapped_column(Date)
    valid_to: Mapped[Optional[dt.date]] = mapped_column(Date)
    content_hash: Mapped[Optional[str]] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="processing")
    uploaded_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class KbChunk(Base):
    __tablename__ = "kb_chunks"
    id: Mapped[int] = mapped_column(primary_key=True)
    document_id: Mapped[int] = FK("kb_documents.id", index=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    chunk_index: Mapped[int]
    heading: Mapped[Optional[str]] = mapped_column(String(300))
    text: Mapped[str] = mapped_column(Text)

    document: Mapped[KbDocument] = relationship()


# ---------------------------------------------------------------- AI analysis

class AnalysisRun(Base):
    __tablename__ = "analysis_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    trigger: Mapped[str] = mapped_column(String(20))  # hourly | manual
    analyzer: Mapped[str] = mapped_column(String(20))
    model: Mapped[Optional[str]] = mapped_column(String(80))
    prompt_version: Mapped[Optional[str]] = mapped_column(String(40))
    started_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    finished_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    items_scanned: Mapped[int] = mapped_column(Integer, default=0)
    items_flagged: Mapped[int] = mapped_column(Integer, default=0)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="running")  # running|ok|partial|error
    error: Mapped[Optional[str]] = mapped_column(Text)


class ContentAnalysis(Base):
    __tablename__ = "content_analysis"
    id: Mapped[int] = mapped_column(primary_key=True)
    content_id: Mapped[int] = FK("content_items.id", index=True)
    run_id: Mapped[int] = FK("analysis_runs.id")
    tone_level: Mapped[int]
    tone_label: Mapped[str] = mapped_column(String(80))
    target: Mapped[str] = mapped_column(String(20))
    is_municipal_topic: Mapped[bool] = mapped_column(Boolean, default=False)
    topic: Mapped[Optional[str]] = mapped_column(String(200))
    rationale: Mapped[Optional[str]] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    # attitude toward the municipality and its representatives: supportive|neutral|critical|hostile
    stance: Mapped[str] = mapped_column(String(20), default="neutral")
    # for a reply to another comment: agrees|disagrees|neutral, otherwise not_a_reply
    reply_stance: Mapped[str] = mapped_column(String(20), default="not_a_reply")
    # for a threat: person | indirect | property | none
    harm: Mapped[str] = mapped_column(String(20), default="none")
    # set when the text names someone on the municipality's list of protected people
    protected_person_id: Mapped[Optional[int]] = FK("protected_people.id", nullable=True)
    # one of the seven categories (analyzers.base.CATEGORIES); threat and private_info are urgent
    category: Mapped[Optional[str]] = mapped_column(String(30))
    urgent: Mapped[bool] = mapped_column(Boolean, default=False)
    triggers: Mapped[Optional[list]] = mapped_column(JSON)      # the exact words that led to the category
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class Claim(Base):
    __tablename__ = "claims"
    id: Mapped[int] = mapped_column(primary_key=True)
    content_id: Mapped[int] = FK("content_items.id", index=True)
    analysis_id: Mapped[int] = FK("content_analysis.id")
    claim_text: Mapped[str] = mapped_column(Text)
    quote: Mapped[Optional[str]] = mapped_column(Text)
    is_specific: Mapped[bool] = mapped_column(Boolean, default=False)
    verdict: Mapped[str] = mapped_column(String(20))  # supported|contradicted|no_source|not_checkable
    explanation: Mapped[Optional[str]] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    group_id: Mapped[Optional[int]] = FK("claim_groups.id", nullable=True, index=True)

    evidence: Mapped[list["ClaimEvidence"]] = relationship(cascade="all, delete-orphan")


class ClaimEvidence(Base):
    __tablename__ = "claim_evidence"
    id: Mapped[int] = mapped_column(primary_key=True)
    claim_id: Mapped[int] = FK("claims.id", index=True)
    kb_chunk_id: Mapped[Optional[int]] = FK("kb_chunks.id", nullable=True)
    relation: Mapped[str] = mapped_column(String(20))  # supports | contradicts
    quote: Mapped[str] = mapped_column(Text)
    # copied at analysis time so the citation survives deletion of the document
    document_title: Mapped[Optional[str]] = mapped_column(String(300))
    document_visibility: Mapped[Optional[str]] = mapped_column(String(10))


# ---------------------------------------------------------------- review

class Flag(Base):
    __tablename__ = "flags"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    content_id: Mapped[int] = FK("content_items.id", index=True)
    claim_id: Mapped[Optional[int]] = FK("claims.id", nullable=True)
    flag_type: Mapped[str] = mapped_column(String(40))
    tier: Mapped[str] = mapped_column(String(10))  # red | orange | yellow | blue (see analyzers.base.TIER_LABELS)
    severity: Mapped[int]
    reason: Mapped[str] = mapped_column(Text)
    origin: Mapped[str] = mapped_column(String(10), default="ai")  # ai | manual
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|confirmed|dismissed|escalated
    reviewed_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    reviewed_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    review_note: Mapped[Optional[str]] = mapped_column(Text)
    category: Mapped[Optional[str]] = mapped_column(String(30))
    urgent: Mapped[bool] = mapped_column(Boolean, default=False)
    triggers: Mapped[Optional[list]] = mapped_column(JSON)
    # hiding the comment on Facebook: none | requested | approved | done | failed
    hide_status: Mapped[str] = mapped_column(String(20), default="none")
    hide_requested_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    content: Mapped[ContentItem] = relationship()
    claim: Mapped[Optional[Claim]] = relationship()


class AuthorStats(Base):
    __tablename__ = "author_stats"
    author_id: Mapped[int] = FK("authors.id", primary_key=True)
    window_days: Mapped[int] = mapped_column(Integer, primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    items_total: Mapped[int] = mapped_column(Integer, default=0)
    flags_ai: Mapped[int] = mapped_column(Integer, default=0)
    flags_confirmed: Mapped[int] = mapped_column(Integer, default=0)
    confirmed_red: Mapped[int] = mapped_column(Integer, default=0)
    confirmed_threats: Mapped[int] = mapped_column(Integer, default=0)
    confirmed_contradicted: Mapped[int] = mapped_column(Integer, default=0)
    active_days: Mapped[int] = mapped_column(Integer, default=0)
    # raised by the analysis and not dismissed by a person, by reason
    ai_threats: Mapped[int] = mapped_column(Integer, default=0)
    ai_offensive: Mapped[int] = mapped_column(Integer, default=0)
    ai_contradicted: Mapped[int] = mapped_column(Integer, default=0)
    ai_no_source: Mapped[int] = mapped_column(Integer, default=0)
    # what the account wrote, by attitude toward the municipality
    items_at_officials: Mapped[int] = mapped_column(Integer, default=0)
    stance_supportive: Mapped[int] = mapped_column(Integer, default=0)
    stance_critical: Mapped[int] = mapped_column(Integer, default=0)
    stance_hostile: Mapped[int] = mapped_column(Integer, default=0)
    stance_neutral: Mapped[int] = mapped_column(Integer, default=0)
    # replies to comments that carry a flag
    backs_flagged: Mapped[int] = mapped_column(Integer, default=0)
    counters_flagged: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class AccountReview(Base):
    """Replaces a 'ban list': evidence for a person to decide on, never an automatic action."""
    __tablename__ = "account_reviews"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    author_id: Mapped[int] = FK("authors.id", index=True)
    trigger_rule: Mapped[str] = mapped_column(Text)
    evidence: Mapped[dict] = mapped_column(JSON)
    suggested_action: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|actioned|dismissed|expired
    decision: Mapped[Optional[str]] = mapped_column(String(40))
    decided_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    decided_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    note: Mapped[Optional[str]] = mapped_column(Text)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    author: Mapped[Author] = relationship()


class ProtectedPerson(Base):
    """Someone the mayor asked the system to look out for: the mayor, relatives, colleagues.

    Only a name and its spellings are kept. No profile is read and nothing is collected about the
    person: the list exists so that abuse naming them in the watched sources is shown first.
    """
    __tablename__ = "protected_people"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    name: Mapped[str] = mapped_column(String(200))
    relation: Mapped[str] = mapped_column(String(20), default="family")   # self | family | official | other
    aliases: Mapped[list] = mapped_column(JSON, default=list)             # other spellings, nicknames
    note: Mapped[Optional[str]] = mapped_column(Text)
    # signed written consent (PDF) to watch this person's own Facebook profile; without it no profile is fetched
    consent_file: Mapped[Optional[str]] = mapped_column(String(300))
    consent_sha256: Mapped[Optional[str]] = mapped_column(String(64))
    consent_uploaded_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    consent_uploaded_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class OfficialSite(Base):
    """A web page of the municipality that is read again on a schedule and used to check claims."""
    __tablename__ = "official_sites"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    url: Mapped[str] = mapped_column(String(600))
    title: Mapped[Optional[str]] = mapped_column(String(300))
    refresh_hours: Mapped[int] = mapped_column(Integer, default=24)
    trust: Mapped[str] = mapped_column(String(10), default="official")    # official (the municipality's own) | trusted (public source)
    status: Mapped[str] = mapped_column(String(20), default="new")        # new | ok | error
    last_error: Mapped[Optional[str]] = mapped_column(String(300))
    last_fetched_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    kb_document_id: Mapped[Optional[int]] = FK("kb_documents.id", nullable=True)
    added_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "url"),)


class PlatformConnection(Base):
    """One Facebook page the municipality runs, with the access key its mayor entered.

    A municipality can have several. The key is stored encrypted and is never sent back to the
    browser. Nothing is fetched from Facebook for a page until its key has been saved and tested.
    """
    __tablename__ = "platform_connections"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    platform: Mapped[str] = mapped_column(String(30), default="facebook")
    page_id: Mapped[str] = mapped_column(String(120))
    page_name: Mapped[Optional[str]] = mapped_column(String(300))
    token_encrypted: Mapped[str] = mapped_column(Text)
    token_hint: Mapped[Optional[str]] = mapped_column(String(12))         # last four characters, to tell keys apart
    status: Mapped[str] = mapped_column(String(20), default="untested")   # untested | ok | error
    last_error: Mapped[Optional[str]] = mapped_column(String(300))
    last_checked_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    source_id: Mapped[Optional[int]] = FK("sources.id", nullable=True)
    # --- scraping services (platform "apify"): nothing runs until the mayor confirms Meta's permission
    permission_confirmed_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    permission_confirmed_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    monthly_cap: Mapped[int] = mapped_column(Integer, default=300)       # paid results per calendar month
    monthly_budget_usd: Mapped[float] = mapped_column(Float, default=5.0)   # money per calendar month
    # a connected page answers repeated false claims by itself with the reply drafted from town facts
    auto_reply: Mapped[bool] = mapped_column(Boolean, default=True)
    added_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "platform", "page_id"),)


class PatternAlert(Base):
    __tablename__ = "pattern_alerts"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    alert_type: Mapped[str] = mapped_column(String(40))
    dedupe_key: Mapped[str] = mapped_column(String(200))
    source_id: Mapped[Optional[int]] = FK("sources.id", nullable=True)
    window_start: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    window_end: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    metrics: Mapped[dict] = mapped_column(JSON)
    content_ids: Mapped[list] = mapped_column(JSON)
    explanation: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|acknowledged|dismissed
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "alert_type", "dedupe_key"),)


class CalendarEvent(Base):
    """An election, a council meeting or another date that activity is read against.
    Without a municipality it is a national date every municipality sees."""
    __tablename__ = "calendar_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[Optional[int]] = FK("municipalities.id", nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(20))  # election | council | other
    title: Mapped[str] = mapped_column(String(300))
    date: Mapped[dt.date] = mapped_column(Date)
    end_date: Mapped[Optional[dt.date]] = mapped_column(Date)
    source_url: Mapped[Optional[str]] = mapped_column(String(500))
    created_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class NameReveal(Base):
    """One deliberate lifting of the name mask: who looked at whose real name, why, and until when."""
    __tablename__ = "name_reveals"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    author_id: Mapped[int] = FK("authors.id", index=True)
    user_id: Mapped[int] = FK("users.id", index=True)
    reason: Mapped[str] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime)


class EvidencePackage(Base):
    """An evidence file built for the police or a lawyer. The page itself is a file on the server."""
    __tablename__ = "evidence_packages"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    title: Mapped[str] = mapped_column(String(300))
    content_ids: Mapped[list] = mapped_column(JSON)
    file_path: Mapped[Optional[str]] = mapped_column(String(600))
    sha256: Mapped[Optional[str]] = mapped_column(String(64))
    created_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class ClaimGroup(Base):
    """Comments repeating the same claim, grouped by meaning, so the rumour is answered once."""
    __tablename__ = "claim_groups"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    title: Mapped[str] = mapped_column(Text)                         # the first wording seen
    embedding: Mapped[Optional[list]] = mapped_column(JSON)          # mean vector of its members
    embed_kind: Mapped[str] = mapped_column(String(10), default="model")   # model | hashed
    verdict: Mapped[str] = mapped_column(String(20), default="no_source")
    members: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="open")  # open | answered | dismissed
    drafts: Mapped[Optional[dict]] = mapped_column(JSON)             # {neutral, warm, brief}: text
    sources: Mapped[Optional[list]] = mapped_column(JSON)            # [{title, url, quote}]
    tone: Mapped[str] = mapped_column(String(10), default="neutral")
    answer: Mapped[Optional[str]] = mapped_column(Text)              # the text a person approved or edited
    approved_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    approved_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    first_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    last_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class FacebookAction(Base):
    """A reply posted, or a comment hidden, on a page the municipality connected. One per comment and kind."""
    __tablename__ = "facebook_actions"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    content_id: Mapped[int] = FK("content_items.id", index=True)
    kind: Mapped[str] = mapped_column(String(10))                    # reply | hide
    text: Mapped[Optional[str]] = mapped_column(Text)
    origin: Mapped[str] = mapped_column(String(10), default="person")   # person | auto
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending|sent|failed|off
    error: Mapped[Optional[str]] = mapped_column(String(300))
    platform_id: Mapped[Optional[str]] = mapped_column(String(160))
    group_id: Mapped[Optional[int]] = FK("claim_groups.id", nullable=True)
    created_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    sent_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)

    __table_args__ = (UniqueConstraint("content_id", "kind"),)


# ---------------------------------------------------------------- Act 106/1999 requests (Form 106)
# Merged from MayorDesk (Team Ypsilon). Everything belongs to one municipality: its own mailboxes,
# requests, answers and settings. Nothing is shared between municipalities.

class MailConnection(Base):
    """One mailbox of the municipality that receives Act 106 requests (IMAP in, SMTP out).
    Passwords are stored encrypted and never sent to the browser."""
    __tablename__ = "mail_connections"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    label: Mapped[str] = mapped_column(String(200))
    address: Mapped[str] = mapped_column(String(255))                  # the mailbox address, also the From of replies
    imap_host: Mapped[str] = mapped_column(String(255))
    imap_port: Mapped[int] = mapped_column(Integer, default=993)
    imap_user: Mapped[str] = mapped_column(String(255))
    imap_folder: Mapped[str] = mapped_column(String(120), default="INBOX")
    smtp_host: Mapped[Optional[str]] = mapped_column(String(255))
    smtp_port: Mapped[int] = mapped_column(Integer, default=587)
    smtp_user: Mapped[Optional[str]] = mapped_column(String(255))
    secret_encrypted: Mapped[str] = mapped_column(Text)                # IMAP password (and SMTP when the same)
    smtp_secret_encrypted: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="untested")   # untested | ok | error
    last_error: Mapped[Optional[str]] = mapped_column(String(300))
    last_checked_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    last_uid: Mapped[Optional[int]] = mapped_column(Integer)            # IMAP cursor: highest UID read
    uidvalidity: Mapped[Optional[str]] = mapped_column(String(40))
    since_date: Mapped[Optional[dt.date]] = mapped_column(Date)         # first sync reads mail from this day on
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    added_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "address"),)


class Act106Settings(Base):
    """Per-municipality switches for Form 106. Automatic sending is off until the mayor turns it on."""
    __tablename__ = "act106_settings"
    municipality_id: Mapped[int] = FK("municipalities.id", primary_key=True)
    auto_send: Mapped[bool] = mapped_column(Boolean, default=False)
    auto_send_min_confidence: Mapped[float] = mapped_column(Float, default=0.95)
    signature: Mapped[Optional[str]] = mapped_column(Text)              # the closing under every reply
    batch_min_requests: Mapped[int] = mapped_column(Integer, default=3)  # same sender, this many → one joint reply
    batch_days: Mapped[int] = mapped_column(Integer, default=30)
    updated_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class MailMessage(Base):
    """One received email, sorted into a category and a pile. The text is kept as it arrived."""
    __tablename__ = "mail_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    connection_id: Mapped[Optional[int]] = FK("mail_connections.id", nullable=True)
    message_id: Mapped[str] = mapped_column(String(500))
    in_reply_to: Mapped[Optional[str]] = mapped_column(String(500))
    from_name: Mapped[str] = mapped_column(String(200), default="")
    from_email: Mapped[str] = mapped_column(String(255), index=True)
    subject: Mapped[str] = mapped_column(String(500), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    received_at: Mapped[dt.datetime] = mapped_column(DateTime)
    category: Mapped[str] = mapped_column(String(20), default="other")      # info_request|follow_up|spam|other
    pile: Mapped[str] = mapped_column(String(20), default="can_wait")       # today|this_week|can_wait|done
    reason: Mapped[Optional[str]] = mapped_column(String(300))
    manual_pile: Mapped[bool] = mapped_column(Boolean, default=False)
    markers: Mapped[Optional[list]] = mapped_column(JSON)                    # threat/family/insult spans
    summary: Mapped[Optional[str]] = mapped_column(String(400))
    request_id: Mapped[Optional[int]] = FK("info_requests.id", nullable=True, index=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "message_id"),)


class RequestBatch(Base):
    """Several requests from one sender asking the same kinds of things in a short time.
    Nothing is blocked: they are answered together in one reply that lists every request."""
    __tablename__ = "request_batches"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    requester_email: Mapped[str] = mapped_column(String(255), index=True)
    reason: Mapped[str] = mapped_column(Text)
    similar_questions: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="open")       # open | answered | split
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class InfoRequest(Base):
    """A request for information under Act 106/1999, with its deadlines."""
    __tablename__ = "info_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    reference: Mapped[str] = mapped_column(String(40))                   # 106/2026/0001, per municipality
    subject: Mapped[str] = mapped_column(String(500))
    body: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(20), default="email")      # email | paper | data_box | other
    requester_name: Mapped[Optional[str]] = mapped_column(String(200))
    requester_email: Mapped[Optional[str]] = mapped_column(String(255), index=True)
    received_on: Mapped[dt.date] = mapped_column(Date)
    answer_deadline: Mapped[dt.date] = mapped_column(Date)                 # 15 days, weekend → Monday
    deadline_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    misuse_window_ends: Mapped[dt.date] = mapped_column(Date)              # § 11a: 7 days
    status: Mapped[str] = mapped_column(String(20), default="received")    # received|in_progress|clarify|answered|refused|closed
    priority: Mapped[str] = mapped_column(String(10), default="normal")    # normal | high (a new question)
    batch_id: Mapped[Optional[int]] = FK("request_batches.id", nullable=True, index=True)
    email_id: Mapped[Optional[int]] = mapped_column(Integer)
    answered_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    created_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "reference"),
                      Index("ix_info_requests_muni_status", "municipality_id", "status"))


class RequestQuestion(Base):
    """One question of a request, how it was found to be covered, and its answer."""
    __tablename__ = "request_questions"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = FK("info_requests.id", index=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    number: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    edited: Mapped[bool] = mapped_column(Boolean, default=False)
    # already_answered (asked before) | sourced (answered from documents) | uncertain | new (nobody asked,
    # no source: priority) | meaningless (not a real question) | outstanding (not looked at yet)
    finding: Mapped[str] = mapped_column(String(20), default="outstanding")
    finding_manual: Mapped[bool] = mapped_column(Boolean, default=False)
    priority: Mapped[bool] = mapped_column(Boolean, default=False)
    answer: Mapped[Optional[str]] = mapped_column(Text)
    answer_status: Mapped[str] = mapped_column(String(20), default="none")   # none | draft | approved
    confidence: Mapped[float] = mapped_column(Float, default=0.0)            # 0..1, how sure the AI is
    sources: Mapped[Optional[list]] = mapped_column(JSON)    # [{kind, id, title, url, quote, private}]
    uses_private: Mapped[bool] = mapped_column(Boolean, default=False)
    embedding: Mapped[Optional[list]] = mapped_column(JSON)
    embed_kind: Mapped[Optional[str]] = mapped_column(String(10))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class QuestionMatch(Base):
    """A suggested earlier answer or document passage for a question. A person confirms or dismisses it."""
    __tablename__ = "question_matches"
    id: Mapped[int] = mapped_column(primary_key=True)
    question_id: Mapped[int] = FK("request_questions.id", index=True)
    kind: Mapped[str] = mapped_column(String(20))            # answer | document | site | post
    ref_id: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(500))
    excerpt: Mapped[str] = mapped_column(Text)
    url: Mapped[Optional[str]] = mapped_column(String(600))
    similarity: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(20), default="suggested")   # suggested | confirmed | dismissed


class ReplyDraft(Base):
    """An outgoing email: the answer to one request, a joint answer to a batch, or a request to clarify."""
    __tablename__ = "reply_drafts"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    kind: Mapped[str] = mapped_column(String(20), default="answer")        # answer | batch | clarify
    request_id: Mapped[Optional[int]] = FK("info_requests.id", nullable=True, index=True)
    batch_id: Mapped[Optional[int]] = FK("request_batches.id", nullable=True, index=True)
    connection_id: Mapped[Optional[int]] = FK("mail_connections.id", nullable=True)
    to_email: Mapped[str] = mapped_column(String(255))
    subject: Mapped[str] = mapped_column(String(500))
    body: Mapped[str] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    blockers: Mapped[Optional[list]] = mapped_column(JSON)   # why it cannot go out by itself
    status: Mapped[str] = mapped_column(String(20), default="draft")  # draft|approved|sent|failed|superseded
    auto: Mapped[bool] = mapped_column(Boolean, default=False)          # sent by the auto-send setting
    error: Mapped[Optional[str]] = mapped_column(String(300))
    approved_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    sent_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class WorkLogEntry(Base):
    """Minutes the office spent on a request (for a fee under § 17 or a § 11a assessment)."""
    __tablename__ = "act106_worklog"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = FK("info_requests.id", index=True)
    task: Mapped[str] = mapped_column(String(500))
    minutes: Mapped[int] = mapped_column(Integer)
    note: Mapped[Optional[str]] = mapped_column(Text)
    user_id: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class MisuseIndicator(Base):
    """§ 11a evidence: an indicator for or against refusing. Evidence only, a person decides."""
    __tablename__ = "act106_misuse_indicators"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = FK("info_requests.id", index=True)
    rule: Mapped[str] = mapped_column(String(40))
    side: Mapped[str] = mapped_column(String(10))            # for | against
    text: Mapped[str] = mapped_column(Text)
    ground: Mapped[Optional[str]] = mapped_column(String(1))   # a | b
    legal_basis: Mapped[Optional[str]] = mapped_column(String(60))
    source_excerpt: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="suggested")   # suggested | confirmed | rejected
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class MisuseDecision(Base):
    __tablename__ = "act106_misuse_decisions"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = FK("info_requests.id", unique=True)
    decision: Mapped[str] = mapped_column(String(20))        # provide | refuse_part | refuse
    note: Mapped[Optional[str]] = mapped_column(Text)
    ground: Mapped[Optional[str]] = mapped_column(String(10))
    letter: Mapped[Optional[str]] = mapped_column(Text)
    decided_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    decided_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)


class AccountScan(Base):
    """A suspicious account's own public profile, read on request or once a week, to see what it does elsewhere.

    The posts are kept here only, apart from the watched conversations, so they never enter the counts.
    """
    __tablename__ = "account_scans"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    author_id: Mapped[Optional[int]] = FK("authors.id", nullable=True)
    name: Mapped[str] = mapped_column(String(300))
    profile_url: Mapped[str] = mapped_column(String(500))
    schedule: Mapped[str] = mapped_column(String(20), default="weekly")       # weekly | manual
    posts_limit: Mapped[int] = mapped_column(Integer, default=10)
    fetch_from: Mapped[Optional[dt.date]] = mapped_column(Date)
    fetch_until: Mapped[Optional[dt.date]] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="new")            # new | ok | error
    last_run_at: Mapped[Optional[dt.datetime]] = mapped_column(DateTime)
    posts: Mapped[Optional[list]] = mapped_column(JSON)
    insight: Mapped[Optional[dict]] = mapped_column(JSON)
    error: Mapped[Optional[str]] = mapped_column(Text)
    added_by: Mapped[Optional[int]] = FK("users.id", nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("municipality_id", "profile_url"),)


class ApiUsage(Base):
    """One paid or counted call to an outside service that is not already recorded elsewhere."""
    __tablename__ = "api_usage"
    id: Mapped[int] = mapped_column(primary_key=True)
    municipality_id: Mapped[int] = FK("municipalities.id", index=True)
    provider: Mapped[str] = mapped_column(String(30))                         # apify | ai | facebook | email
    purpose: Mapped[str] = mapped_column(String(40))                          # account_scan | ...
    ref_id: Mapped[Optional[int]] = mapped_column(Integer)
    label: Mapped[Optional[str]] = mapped_column(String(300))
    units: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow, index=True)
