"""Form 106: requests for information under Act 106/1999 (merged from MayorDesk).

Every route works inside one municipality: its own mailboxes, requests and settings. The mayor connects the
mailboxes and decides about automatic sending; the mayor and the assistants work through the requests.
"""
from __future__ import annotations

import datetime as dt
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import audit, current_user, need_reviewer, tenant
from ..models import (Act106Settings, InfoRequest, KbDocument, MailConnection, MailMessage, Municipality,
                      QuestionMatch, ReplyDraft, RequestBatch, RequestQuestion, User, WorkLogEntry, utcnow)
from ..services import kb, secretbox
from ..services.act106 import core, mailbox, misuse, rules
from . import serializers as ser

router = APIRouter(prefix="/api/act106", tags=["act 106"])


def _mayor(user: User) -> None:
    if user.role not in ("mayor", "admin"):
        raise HTTPException(403, "Only the mayor can change this")


def _own(db: Session, model, ident: int, muni: Municipality):
    row = db.get(model, ident)
    mid = getattr(row, "municipality_id", None)
    if row is not None and mid is None and hasattr(row, "request_id"):
        mid = db.get(InfoRequest, row.request_id).municipality_id
    if row is None or mid != muni.id:
        raise HTTPException(404, "Not found")
    return row


# ---------------------------------------------------------------- serializers

def _conn(c: MailConnection) -> dict:
    return {"id": c.id, "label": c.label, "address": c.address, "imap_host": c.imap_host, "imap_port": c.imap_port,
            "imap_user": c.imap_user, "imap_folder": c.imap_folder, "smtp_host": c.smtp_host, "smtp_port": c.smtp_port,
            "smtp_user": c.smtp_user, "status": c.status, "last_error": c.last_error, "active": c.active,
            "last_checked_at": ser.iso(c.last_checked_at), "since_date": ser.iso(c.since_date)}


def _email(m: MailMessage, full: bool = False) -> dict:
    out = {"id": m.id, "from_name": m.from_name, "from_email": m.from_email, "subject": m.subject,
           "received_at": ser.iso(m.received_at), "category": m.category, "pile": m.pile, "reason": m.reason,
           "summary": m.summary, "request_id": m.request_id, "markers": [k["label"] for k in (m.markers or [])]}
    if full:
        out.update(body=m.body, marker_spans=m.markers or [])
    return out


def _question(q: RequestQuestion, matches: Optional[list] = None) -> dict:
    out = {"id": q.id, "number": q.number, "text": q.text, "edited": q.edited, "finding": q.finding,
           "finding_manual": q.finding_manual, "priority": q.priority, "answer": q.answer,
           "answer_status": q.answer_status, "confidence": q.confidence, "sources": q.sources or [],
           "uses_private": q.uses_private}
    if matches is not None:
        out["matches"] = [{"id": m.id, "kind": m.kind, "title": m.title, "excerpt": m.excerpt, "url": m.url,
                           "similarity": m.similarity, "status": m.status} for m in matches]
    return out


def _draft(d: ReplyDraft) -> dict:
    return {"id": d.id, "kind": d.kind, "request_id": d.request_id, "batch_id": d.batch_id, "to_email": d.to_email,
            "subject": d.subject, "body": d.body, "confidence": d.confidence, "blockers": d.blockers or [],
            "status": d.status, "auto": d.auto, "error": d.error, "sent_at": ser.iso(d.sent_at),
            "created_at": ser.iso(d.created_at), "connection_id": d.connection_id}


def _request(db: Session, r: InfoRequest) -> dict:
    today = utcnow().date()
    qs = core.questions(db, r.id)
    return {"id": r.id, "reference": r.reference, "subject": r.subject, "source": r.source,
            "requester_name": r.requester_name, "requester_email": r.requester_email,
            "received_on": r.received_on.isoformat(), "answer_deadline": r.answer_deadline.isoformat(),
            "days_left": (r.answer_deadline - today).days, "deadline_confirmed": r.deadline_confirmed,
            "misuse_window_ends": r.misuse_window_ends.isoformat(), "status": r.status, "priority": r.priority,
            "batch_id": r.batch_id, "email_id": r.email_id, "questions": len(qs),
            "answered": sum(1 for q in qs if q.answer or q.finding == "meaningless"),
            "new_questions": sum(1 for q in qs if q.priority),
            "confidence": min([q.confidence if q.answer else 0.0 for q in qs if q.finding != "meaningless"] or [0.0])}


def _settings(s: Act106Settings) -> dict:
    return {"auto_send": s.auto_send, "auto_send_min_confidence": s.auto_send_min_confidence, "signature": s.signature,
            "batch_min_requests": s.batch_min_requests, "batch_days": s.batch_days,
            "send_enabled": mailbox.send_enabled()}


# ---------------------------------------------------------------- overview and settings

@router.get("/overview")
def overview(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    core.refresh_piles(db, muni.id)
    today = utcnow().date()
    piles = dict(db.execute(select(MailMessage.pile, func.count()).where(MailMessage.municipality_id == muni.id)
                            .group_by(MailMessage.pile)).all())
    open_ = (InfoRequest.municipality_id == muni.id, InfoRequest.status.in_(("received", "in_progress", "clarify")))
    count = lambda *c: db.scalar(select(func.count()).select_from(InfoRequest).where(*open_, *c)) or 0  # noqa: E731
    drafts = db.scalar(select(func.count()).select_from(ReplyDraft).where(ReplyDraft.municipality_id == muni.id,
                                                                         ReplyDraft.status == "draft")) or 0
    new_q = db.scalar(select(func.count()).select_from(RequestQuestion).join(InfoRequest, InfoRequest.id == RequestQuestion.request_id)
                      .where(*open_, RequestQuestion.priority.is_(True))) or 0
    s = core.settings(db, muni.id)
    db.commit()
    return {"piles": {p: piles.get(p, 0) for p in ("today", "this_week", "can_wait", "done")},
            "open_requests": count(), "due_in_3_days": count(InfoRequest.answer_deadline <= today + dt.timedelta(days=3)),
            "overdue": count(InfoRequest.answer_deadline < today), "new_questions": new_q, "drafts_waiting": drafts,
            "batches_open": db.scalar(select(func.count()).select_from(RequestBatch).where(
                RequestBatch.municipality_id == muni.id, RequestBatch.status == "open")) or 0,
            "auto_sent": db.scalar(select(func.count()).select_from(ReplyDraft).where(
                ReplyDraft.municipality_id == muni.id, ReplyDraft.auto.is_(True), ReplyDraft.status == "sent")) or 0,
            "mailboxes": db.scalar(select(func.count()).select_from(MailConnection).where(
                MailConnection.municipality_id == muni.id)) or 0,
            "settings": _settings(s)}


class SettingsIn(BaseModel):
    auto_send: Optional[bool] = None
    auto_send_min_confidence: Optional[float] = Field(None, ge=0.5, le=1.0)
    signature: Optional[str] = Field(None, max_length=2000)
    batch_min_requests: Optional[int] = Field(None, ge=2, le=50)
    batch_days: Optional[int] = Field(None, ge=1, le=365)


@router.get("/settings")
def get_settings_(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = core.settings(db, muni.id)
    db.commit()
    return _settings(s)


@router.patch("/settings")
def patch_settings(body: SettingsIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    _mayor(user)
    s = core.settings(db, muni.id)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(s, k, v)
    s.updated_by, s.updated_at = user.id, utcnow()
    audit(db, user, "act106_settings", muni.id, "act106_settings", muni.id, body.model_dump(exclude_none=True))
    db.commit()
    return _settings(s)


# ---------------------------------------------------------------- mailboxes

class MailboxIn(BaseModel):
    label: str = Field(min_length=1, max_length=200)
    address: str = Field(min_length=3, max_length=255, pattern=r"^[^@\s]+@[^@\s]+$")
    imap_host: str = Field(min_length=3, max_length=255)
    imap_port: int = Field(993, ge=1, le=65535)
    imap_user: str = Field(min_length=1, max_length=255)
    imap_folder: str = Field("INBOX", max_length=120)
    password: str = Field(min_length=1, max_length=500)
    smtp_host: Optional[str] = Field(None, max_length=255)
    smtp_port: int = Field(587, ge=1, le=65535)
    smtp_user: Optional[str] = Field(None, max_length=255)
    smtp_password: Optional[str] = Field(None, max_length=500)
    since_date: Optional[dt.date] = None


class MailboxPatch(BaseModel):
    label: Optional[str] = Field(None, max_length=200)
    imap_folder: Optional[str] = Field(None, max_length=120)
    password: Optional[str] = Field(None, max_length=500)
    smtp_host: Optional[str] = Field(None, max_length=255)
    smtp_port: Optional[int] = Field(None, ge=1, le=65535)
    smtp_user: Optional[str] = Field(None, max_length=255)
    smtp_password: Optional[str] = Field(None, max_length=500)
    active: Optional[bool] = None


def _test(db: Session, c: MailConnection) -> None:
    c.last_checked_at = utcnow()
    try:
        mailbox.test(c)
        c.status, c.last_error = "ok", None
    except (mailbox.MailError, secretbox.SecretError) as exc:
        c.status, c.last_error = "error", str(exc)[:300]
    except Exception as exc:
        c.status, c.last_error = "error", f"The mailbox could not be reached: {exc.__class__.__name__}"
    db.commit()


@router.get("/mailboxes")
def list_mailboxes(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != "admin":
        need_reviewer(user)
    return [_conn(c) for c in db.scalars(select(MailConnection).where(MailConnection.municipality_id == muni.id)
                                         .order_by(MailConnection.id))]


@router.post("/mailboxes", status_code=201)
def add_mailbox(body: MailboxIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    _mayor(user)
    if db.scalar(select(MailConnection.id).where(MailConnection.municipality_id == muni.id,
                                                 func.lower(MailConnection.address) == body.address.lower())):
        raise HTTPException(409, "This mailbox is already connected")
    try:
        sealed = secretbox.seal(body.password)
        smtp_sealed = secretbox.seal(body.smtp_password) if body.smtp_password else None
    except secretbox.SecretError as exc:
        raise HTTPException(503, str(exc))
    c = MailConnection(municipality_id=muni.id, label=body.label.strip(), address=body.address.strip().lower(),
                       imap_host=body.imap_host.strip(), imap_port=body.imap_port, imap_user=body.imap_user.strip(),
                       imap_folder=body.imap_folder or "INBOX", smtp_host=(body.smtp_host or "").strip() or None,
                       smtp_port=body.smtp_port, smtp_user=(body.smtp_user or "").strip() or None,
                       secret_encrypted=sealed, smtp_secret_encrypted=smtp_sealed, since_date=body.since_date,
                       added_by=user.id)
    db.add(c)
    db.flush()
    audit(db, user, "add_mailbox", muni.id, "mail_connection", c.id, {"address": c.address})
    db.commit()
    _test(db, c)
    return _conn(c)


@router.patch("/mailboxes/{mailbox_id}")
def patch_mailbox(mailbox_id: int, body: MailboxPatch, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    _mayor(user)
    c = _own(db, MailConnection, mailbox_id, muni)
    data = body.model_dump(exclude_none=True)
    if "password" in data:
        c.secret_encrypted = secretbox.seal(data.pop("password"))
    if "smtp_password" in data:
        c.smtp_secret_encrypted = secretbox.seal(data.pop("smtp_password"))
    for k, v in data.items():
        setattr(c, k, v)
    audit(db, user, "update_mailbox", muni.id, "mail_connection", c.id, {k: v for k, v in data.items()})
    db.commit()
    if body.password or body.smtp_password or body.smtp_host:
        _test(db, c)
    return _conn(c)


@router.post("/mailboxes/{mailbox_id}/test")
def test_mailbox(mailbox_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    _mayor(user)
    c = _own(db, MailConnection, mailbox_id, muni)
    _test(db, c)
    return _conn(c)


@router.post("/mailboxes/{mailbox_id}/sync")
def sync_mailbox(mailbox_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    need_reviewer(user)
    c = _own(db, MailConnection, mailbox_id, muni)
    try:
        out = core.sync_connection(db, c)
    except mailbox.MailError as exc:
        raise HTTPException(502, str(exc))
    audit(db, user, "sync_mailbox", muni.id, "mail_connection", c.id, out)
    db.commit()
    return out


@router.delete("/mailboxes/{mailbox_id}")
def delete_mailbox(mailbox_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """Forget the mailbox and its password. Emails already read stay."""
    _mayor(user)
    c = _own(db, MailConnection, mailbox_id, muni)
    for m in db.scalars(select(MailMessage).where(MailMessage.connection_id == c.id)):
        m.connection_id = None
    for d in db.scalars(select(ReplyDraft).where(ReplyDraft.connection_id == c.id)):
        d.connection_id = None
    audit(db, user, "delete_mailbox", muni.id, "mail_connection", c.id, {"address": c.address})
    db.delete(c)
    db.commit()
    return {"deleted": True}


# ---------------------------------------------------------------- emails

@router.get("/emails")
def list_emails(pile: Optional[Literal["today", "this_week", "can_wait", "done"]] = None,
                category: Optional[Literal["info_request", "follow_up", "spam", "other"]] = None,
                limit: int = Query(100, ge=1, le=500), muni: Municipality = Depends(tenant),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    cond = [MailMessage.municipality_id == muni.id]
    if pile:
        cond.append(MailMessage.pile == pile)
    if category:
        cond.append(MailMessage.category == category)
    return [_email(m) for m in db.scalars(select(MailMessage).where(*cond).order_by(MailMessage.received_at.desc()).limit(limit))]


@router.get("/emails/{email_id}")
def get_email(email_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    need_reviewer(user)
    return _email(_own(db, MailMessage, email_id, muni), full=True)


class EmailPatch(BaseModel):
    pile: Literal["today", "this_week", "can_wait", "done"]


@router.patch("/emails/{email_id}")
def move_email(email_id: int, body: EmailPatch, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    need_reviewer(user)
    m = _own(db, MailMessage, email_id, muni)
    m.pile, m.manual_pile, m.reason = body.pile, True, "Ručně přesunuto."
    db.commit()
    return _email(m)


@router.post("/emails/{email_id}/make-request", status_code=201)
def email_to_request(email_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    """The sorter missed it: treat this email as an Act 106 request."""
    need_reviewer(user)
    m = _own(db, MailMessage, email_id, muni)
    if m.request_id:
        raise HTTPException(409, "This email already belongs to a request")
    r = core.create_request(db, muni.id, subject=m.subject, body=m.body, received_on=m.received_at.date(),
                            requester_name=m.from_name or None, requester_email=m.from_email, email_id=m.id, user_id=user.id)
    m.request_id, m.category = r.id, "info_request"
    m.pile, m.reason = rules.pile("info_request", m.markers or [], utcnow().date(), r.answer_deadline, r.misuse_window_ends)
    core.analyse_request(db, r)
    core.detect_batch(db, r)
    audit(db, user, "email_to_request", muni.id, "info_request", r.id)
    db.commit()
    core.prepare_reply(db, r)
    return _request(db, r)


# ---------------------------------------------------------------- requests

class RequestIn(BaseModel):
    subject: str = Field(min_length=1, max_length=500)
    body: str = Field(min_length=3, max_length=50_000)
    requester_name: Optional[str] = Field(None, max_length=200)
    requester_email: Optional[str] = Field(None, max_length=255)
    received_on: Optional[dt.date] = None
    source: Literal["email", "paper", "data_box", "other"] = "paper"


@router.get("/requests")
def list_requests(status: Optional[str] = Query(None, max_length=20), priority: Optional[Literal["high", "normal"]] = None,
                  batch_id: Optional[int] = None, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    need_reviewer(user)
    cond = [InfoRequest.municipality_id == muni.id]
    if status == "open":
        cond.append(InfoRequest.status.in_(("received", "in_progress", "clarify")))
    elif status:
        cond.append(InfoRequest.status == status)
    if priority:
        cond.append(InfoRequest.priority == priority)
    if batch_id:
        cond.append(InfoRequest.batch_id == batch_id)
    rows = db.scalars(select(InfoRequest).where(*cond).order_by(InfoRequest.answer_deadline, InfoRequest.id).limit(300))
    return [_request(db, r) for r in rows]


@router.post("/requests", status_code=201)
def add_request(body: RequestIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """A request that came on paper, through a data box or by hand."""
    need_reviewer(user)
    r = core.create_request(db, muni.id, subject=body.subject, body=body.body, received_on=body.received_on or utcnow().date(),
                            requester_name=body.requester_name, requester_email=body.requester_email, source=body.source,
                            user_id=user.id)
    core.analyse_request(db, r)
    core.detect_batch(db, r)
    audit(db, user, "add_request", muni.id, "info_request", r.id)
    db.commit()
    core.prepare_reply(db, r)
    return _request(db, r)


@router.get("/requests/{request_id}")
def get_request(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    qs = core.questions(db, r.id)
    matches = {}
    for m in db.scalars(select(QuestionMatch).where(QuestionMatch.question_id.in_([q.id for q in qs] or [0]))
                        .order_by(QuestionMatch.similarity.desc())):
        matches.setdefault(m.question_id, []).append(m)
    msg = db.get(MailMessage, r.email_id) if r.email_id else None
    cond = (ReplyDraft.request_id == r.id) | (ReplyDraft.batch_id == r.batch_id) if r.batch_id else (ReplyDraft.request_id == r.id)
    drafts = db.scalars(select(ReplyDraft).where(cond).order_by(ReplyDraft.id.desc()).limit(10)).all()
    batch = db.get(RequestBatch, r.batch_id) if r.batch_id else None
    log = db.scalars(select(WorkLogEntry).where(WorkLogEntry.request_id == r.id).order_by(WorkLogEntry.id)).all()
    return {**_request(db, r), "body": r.body, "email": _email(msg, full=True) if msg else None,
            "question_list": [_question(q, matches.get(q.id, [])) for q in qs],
            "drafts": [_draft(d) for d in drafts if d.status != "superseded"],
            "batch": None if batch is None else {"id": batch.id, "reason": batch.reason, "status": batch.status,
                                                 "requests": [x.reference for x in db.scalars(select(InfoRequest).where(InfoRequest.batch_id == batch.id))]},
            "worklog": [{"id": w.id, "task": w.task, "minutes": w.minutes, "note": w.note, "created_at": ser.iso(w.created_at)} for w in log],
            "settings": _settings(core.settings(db, muni.id))}


class RequestPatch(BaseModel):
    status: Optional[Literal["received", "in_progress", "clarify", "answered", "refused", "closed"]] = None
    deadline_confirmed: Optional[bool] = None
    answer_deadline: Optional[dt.date] = None
    subject: Optional[str] = Field(None, max_length=500)


@router.patch("/requests/{request_id}")
def patch_request(request_id: int, body: RequestPatch, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(r, k, v)
    r.updated_at = utcnow()
    audit(db, user, "update_request", muni.id, "info_request", r.id, body.model_dump(exclude_none=True, mode="json"))
    db.commit()
    core.refresh_piles(db, muni.id)
    return _request(db, r)


@router.post("/requests/{request_id}/split")
def resplit(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    core.split(db, r)
    core.analyse_request(db, r)
    db.commit()
    core.prepare_reply(db, r)
    return get_request(request_id, muni, user, db)


@router.post("/requests/{request_id}/analyse")
def reanalyse(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    """Look for answers again, e.g. after adding a document."""
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    core.analyse_request(db, r)
    db.commit()
    core.prepare_reply(db, r)
    return get_request(request_id, muni, user, db)


@router.post("/requests/{request_id}/draft")
def redraft(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    d = core.prepare_reply(db, r)
    return _draft(d)


@router.post("/requests/{request_id}/clarify")
def clarify(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    d = core.draft_clarification(db, r)
    db.commit()
    return _draft(d)


# ---------------------------------------------------------------- questions

class QuestionPatch(BaseModel):
    text: Optional[str] = Field(None, min_length=2, max_length=2000)
    answer: Optional[str] = Field(None, max_length=20_000)
    answer_status: Optional[Literal["none", "draft", "approved"]] = None
    finding: Optional[Literal["already_answered", "sourced", "uncertain", "new", "meaningless", "outstanding"]] = None


@router.patch("/questions/{question_id}")
def patch_question(question_id: int, body: QuestionPatch, muni: Municipality = Depends(tenant),
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A person edits the question, writes or approves the answer, or sets the finding."""
    need_reviewer(user)
    q = _own(db, RequestQuestion, question_id, muni)
    if body.text is not None and body.text != q.text:
        q.text, q.edited = body.text, True
        core.analyse_question(db, q)
    if body.answer is not None:
        q.answer = body.answer.strip() or None
        q.answer_status = "approved" if q.answer else "none"
        q.confidence = 1.0 if q.answer else 0.0          # a person wrote or checked it
        q.priority = False if q.answer else q.priority
        q.finding = q.finding if q.finding in ("already_answered", "sourced") else "sourced"
    if body.answer_status is not None:
        q.answer_status = body.answer_status
        if body.answer_status == "approved" and q.answer:
            q.confidence = 1.0
    if body.finding is not None:
        q.finding, q.finding_manual = body.finding, True
        q.priority = body.finding == "new"
    r = db.get(InfoRequest, q.request_id)
    r.priority = "high" if any(x.priority for x in core.questions(db, r.id)) else "normal"
    audit(db, user, "update_question", muni.id, "request_question", q.id, body.model_dump(exclude_none=True))
    db.commit()
    core.prepare_reply(db, r)
    return _question(q)


@router.post("/questions/{question_id}/matches/{match_id}/{action}")
def match_action(question_id: int, match_id: int, action: Literal["confirm", "dismiss"], muni: Municipality = Depends(tenant),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Confirm a suggestion (its text becomes the answer) or dismiss it."""
    need_reviewer(user)
    q = _own(db, RequestQuestion, question_id, muni)
    m = db.get(QuestionMatch, match_id)
    if m is None or m.question_id != q.id:
        raise HTTPException(404, "Not found")
    m.status = "confirmed" if action == "confirm" else "dismissed"
    if action == "confirm":
        if m.kind == "answer":
            prev = db.get(RequestQuestion, m.ref_id)
            q.answer, q.sources = prev.answer if prev else m.excerpt, (prev.sources if prev else []) or []
            q.finding = "already_answered"
        else:
            q.answer = q.answer or m.excerpt
            q.sources = [*(q.sources or []), {"kind": m.kind, "id": m.ref_id, "title": m.title, "url": m.url, "private": False}]
            q.finding = "sourced"
        q.answer_status, q.confidence, q.priority = "draft", max(q.confidence, 0.9), False
    db.commit()
    core.prepare_reply(db, db.get(InfoRequest, q.request_id))
    return _question(q)


@router.post("/questions/{question_id}/publish", status_code=201)
def publish_answer(question_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """Put an approved answer into the knowledge base as a public document, so later questions find it."""
    need_reviewer(user)
    q = _own(db, RequestQuestion, question_id, muni)
    if not q.answer or q.answer_status != "approved":
        raise HTTPException(409, "Approve the answer first")
    r = db.get(InfoRequest, q.request_id)
    doc = kb.add_document(db, muni.id, f"Odpověď na žádost {r.reference}: {q.text[:200]}", f"{q.text}\n\n{q.answer}",
                          doc_type="other", user_id=user.id)
    audit(db, user, "publish_answer", muni.id, "kb_document", doc.id)
    db.commit()
    return {"document_id": doc.id}


@router.get("/new-questions")
def new_questions(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Questions nobody asked before and nothing answers: these need the office first."""
    need_reviewer(user)
    rows = db.execute(select(RequestQuestion, InfoRequest).join(InfoRequest, InfoRequest.id == RequestQuestion.request_id)
                      .where(InfoRequest.municipality_id == muni.id, RequestQuestion.priority.is_(True),
                             InfoRequest.status.in_(("received", "in_progress", "clarify")))
                      .order_by(InfoRequest.answer_deadline)).all()
    today = utcnow().date()
    return [{**_question(q), "request_id": r.id, "reference": r.reference, "requester": r.requester_name or r.requester_email,
             "answer_deadline": r.answer_deadline.isoformat(), "days_left": (r.answer_deadline - today).days} for q, r in rows]


# ---------------------------------------------------------------- batches, drafts

@router.get("/batches")
def list_batches(muni: Municipality = Depends(tenant), user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    out = []
    for b in db.scalars(select(RequestBatch).where(RequestBatch.municipality_id == muni.id).order_by(RequestBatch.updated_at.desc())):
        reqs = db.scalars(select(InfoRequest).where(InfoRequest.batch_id == b.id).order_by(InfoRequest.received_on)).all()
        d = db.scalar(select(ReplyDraft).where(ReplyDraft.batch_id == b.id, ReplyDraft.status != "superseded").order_by(ReplyDraft.id.desc()).limit(1))
        out.append({"id": b.id, "requester_email": b.requester_email, "reason": b.reason, "status": b.status,
                    "similar_questions": b.similar_questions, "requests": [_request(db, r) for r in reqs],
                    "draft": _draft(d) if d else None})
    return out


@router.post("/batches/{batch_id}/split")
def split_batch(batch_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """Answer the requests one by one after all."""
    need_reviewer(user)
    b = _own(db, RequestBatch, batch_id, muni)
    b.status = "split"
    reqs = list(db.scalars(select(InfoRequest).where(InfoRequest.batch_id == b.id)))
    for r in reqs:
        r.batch_id = None
    for d in db.scalars(select(ReplyDraft).where(ReplyDraft.batch_id == b.id, ReplyDraft.status == "draft")):
        d.status = "superseded"
    db.commit()
    for r in reqs:
        if r.status in ("received", "in_progress"):
            core.prepare_reply(db, r)
    return {"ok": True}


@router.post("/batches/{batch_id}/draft")
def batch_draft(batch_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    need_reviewer(user)
    b = _own(db, RequestBatch, batch_id, muni)
    d = core.draft_batch_reply(db, b)
    db.commit()
    return _draft(d)


@router.get("/drafts")
def list_drafts(status: Literal["draft", "sent", "failed", "all"] = "draft", muni: Municipality = Depends(tenant),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    cond = [ReplyDraft.municipality_id == muni.id, ReplyDraft.status != "superseded"]
    if status != "all":
        cond.append(ReplyDraft.status == status)
    return [_draft(d) for d in db.scalars(select(ReplyDraft).where(*cond).order_by(ReplyDraft.confidence.desc(), ReplyDraft.id.desc()).limit(200))]


class DraftPatch(BaseModel):
    subject: Optional[str] = Field(None, max_length=500)
    body: Optional[str] = Field(None, max_length=60_000)
    to_email: Optional[str] = Field(None, max_length=255)


@router.patch("/drafts/{draft_id}")
def patch_draft(draft_id: int, body: DraftPatch, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    need_reviewer(user)
    d = _own(db, ReplyDraft, draft_id, muni)
    if d.status != "draft":
        raise HTTPException(409, "Only a draft can be changed")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(d, k, v)
    d.updated_at = utcnow()
    db.commit()
    return _draft(d)


@router.post("/drafts/{draft_id}/send")
def send_draft(draft_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    """A person approves and sends the reply."""
    need_reviewer(user)
    d = _own(db, ReplyDraft, draft_id, muni)
    if "[ODPOVĚĎ DOPLNÍ ÚŘAD]" in d.body:
        raise HTTPException(409, "Some questions still have no answer: fill in “[ODPOVĚĎ DOPLNÍ ÚŘAD]” first.")
    try:
        core.send_draft(db, d, user.id)
    except mailbox.MailError as exc:
        raise HTTPException(502, str(exc))
    audit(db, user, "send_reply", muni.id, "reply_draft", d.id, {"to": d.to_email, "kind": d.kind})
    db.commit()
    return _draft(d)


@router.post("/drafts/{draft_id}/discard")
def discard_draft(draft_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    need_reviewer(user)
    d = _own(db, ReplyDraft, draft_id, muni)
    if d.status == "sent":
        raise HTTPException(409, "Already sent")
    d.status = "superseded"
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- work log and § 11a

class WorkIn(BaseModel):
    task: str = Field(min_length=1, max_length=500)
    minutes: int = Field(ge=1, le=6000)
    note: Optional[str] = Field(None, max_length=2000)


@router.post("/requests/{request_id}/worklog", status_code=201)
def add_work(request_id: int, body: WorkIn, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    db.add(WorkLogEntry(request_id=r.id, task=body.task, minutes=body.minutes, note=body.note, user_id=user.id))
    db.commit()
    return {"ok": True}


@router.get("/requests/{request_id}/misuse")
def misuse_sheet(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    need_reviewer(user)
    return misuse.sheet(db, _own(db, InfoRequest, request_id, muni))


class IndicatorIn(BaseModel):
    status: Literal["suggested", "confirmed", "rejected"]


@router.patch("/requests/{request_id}/misuse/indicators/{indicator_id}")
def set_indicator(request_id: int, indicator_id: int, body: IndicatorIn, muni: Municipality = Depends(tenant),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    try:
        misuse.set_status(db, r, indicator_id, body.status)
    except misuse.MisuseError as exc:
        raise HTTPException(404, str(exc))
    audit(db, user, "misuse_indicator", muni.id, "info_request", r.id, {"indicator": indicator_id, "status": body.status})
    db.commit()
    return misuse.sheet(db, r)


class DecisionIn(BaseModel):
    decision: Literal["provide", "refuse_part", "refuse"]
    note: Optional[str] = Field(None, max_length=5000)


@router.post("/requests/{request_id}/misuse/decision")
def misuse_decision(request_id: int, body: DecisionIn, muni: Municipality = Depends(tenant),
                    user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != "mayor":
        raise HTTPException(403, "Only the mayor decides about a refusal")
    r = _own(db, InfoRequest, request_id, muni)
    try:
        misuse.decide(db, r, body.decision, body.note, user.id)
    except misuse.MisuseError as exc:
        raise HTTPException(409, str(exc))
    audit(db, user, "misuse_decision", muni.id, "info_request", r.id, {"decision": body.decision})
    db.commit()
    return misuse.sheet(db, r)


@router.get("/requests/{request_id}/misuse/pdf")
def misuse_pdf(request_id: int, muni: Municipality = Depends(tenant), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    need_reviewer(user)
    r = _own(db, InfoRequest, request_id, muni)
    data = misuse.pdf(db, r, muni.name)
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="paragraf-11a-{r.reference.replace("/", "-")}.pdf"'})
