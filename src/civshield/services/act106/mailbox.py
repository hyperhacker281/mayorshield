"""The municipality's own mailboxes: read new mail over IMAP, send approved replies over SMTP.

Each municipality connects its own mailboxes; a mailbox never sees another municipality's mail.
Sending can be switched off for the whole server with CIVSHIELD_MAIL_SEND_ENABLED=false.
"""
from __future__ import annotations

import datetime as dt
import email
import email.policy
import email.utils
import imaplib
import os
import re
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from html import unescape
from typing import Optional

from ...models import MailConnection, utcnow
from .. import secretbox

TIMEOUT = 30
FIRST_SYNC_DAYS = 14
MAX_PER_SYNC = 200


class MailError(Exception):
    pass


@dataclass
class Incoming:
    message_id: str
    in_reply_to: Optional[str]
    from_name: str
    from_email: str
    subject: str
    body: str
    received_at: dt.datetime
    uid: int


def send_enabled() -> bool:
    return os.getenv("CIVSHIELD_MAIL_SEND_ENABLED", "true").lower() in ("1", "true", "yes")


def _imap(c: MailConnection) -> imaplib.IMAP4:
    try:
        box = (imaplib.IMAP4_SSL(c.imap_host, c.imap_port, ssl_context=ssl.create_default_context(), timeout=TIMEOUT)
               if c.imap_port == 993 else imaplib.IMAP4(c.imap_host, c.imap_port, timeout=TIMEOUT))
        if c.imap_port != 993:
            box.starttls(ssl_context=ssl.create_default_context())
        box.login(c.imap_user, secretbox.open_(c.secret_encrypted))
        return box
    except (imaplib.IMAP4.error, OSError, secretbox.SecretError) as exc:
        raise MailError(f"Mailbox refused the sign-in: {exc}"[:280])


def _text(msg: email.message.EmailMessage) -> str:
    part = msg.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    try:
        text = part.get_content()
    except (LookupError, UnicodeDecodeError):
        text = (part.get_payload(decode=True) or b"").decode("utf-8", "replace")
    if part.get_content_type() == "text/html":
        text = re.sub(r"(?is)<(script|style).*?</\1>", " ", text)
        text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
        text = unescape(re.sub(r"<[^>]+>", " ", text))
    # drop the quoted earlier conversation under "On ... wrote:" / lines starting with ">"
    text = re.split(r"\n(?:Dne .{5,80} napsal|On .{5,80} wrote)", text, maxsplit=1)[0]
    lines = [ln for ln in text.splitlines() if not ln.lstrip().startswith(">")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()[:50_000]


def _parse(raw: bytes, uid: int) -> Incoming:
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    name, addr = email.utils.parseaddr(str(msg.get("From", "")))
    try:
        when = email.utils.parsedate_to_datetime(str(msg.get("Date")))
        when = when.astimezone(dt.timezone.utc).replace(tzinfo=None) if when.tzinfo else when
    except (TypeError, ValueError):
        when = utcnow()
    mid = str(msg.get("Message-ID") or f"<uid-{uid}-{addr}-{when.isoformat()}>").strip()[:500]
    return Incoming(message_id=mid, in_reply_to=(str(msg.get("In-Reply-To") or "").strip() or None),
                    from_name=name[:200], from_email=addr.lower()[:255], subject=str(msg.get("Subject") or "")[:500],
                    body=_text(msg), received_at=when, uid=uid)


def test(c: MailConnection) -> None:
    box = _imap(c)
    try:
        typ, _ = box.select(c.imap_folder or "INBOX", readonly=True)
        if typ != "OK":
            raise MailError(f"Folder {c.imap_folder} does not exist")
    finally:
        box.logout()
    if c.smtp_host:
        with _smtp(c):
            pass


def fetch_new(c: MailConnection) -> list[Incoming]:
    """Messages that arrived since the last sync (the first sync reads the last 14 days)."""
    box = _imap(c)
    try:
        typ, data = box.select(c.imap_folder or "INBOX", readonly=True)
        if typ != "OK":
            raise MailError(f"Folder {c.imap_folder} does not exist")
        validity = (box.response("UIDVALIDITY")[1] or [None])[0]
        validity = validity.decode() if isinstance(validity, bytes) else (str(validity) if validity else None)
        if validity and c.uidvalidity and validity != c.uidvalidity:
            c.last_uid = None                           # the server renumbered the folder: read by date again
        c.uidvalidity = validity
        if c.last_uid:
            typ, data = box.uid("search", None, f"UID {c.last_uid + 1}:*")
        else:
            since = c.since_date or (utcnow().date() - dt.timedelta(days=FIRST_SYNC_DAYS))
            typ, data = box.uid("search", None, "SINCE", since.strftime("%d-%b-%Y"))
        uids = [int(u) for u in (data[0] or b"").split() if int(u) > (c.last_uid or 0)][:MAX_PER_SYNC]
        out = []
        for uid in uids:
            typ, parts = box.uid("fetch", str(uid), "(BODY.PEEK[])")     # PEEK: leaves the mail unread
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple)), None)
            if raw:
                out.append(_parse(raw, uid))
        return out
    except imaplib.IMAP4.error as exc:
        raise MailError(f"Mailbox error: {exc}"[:280])
    finally:
        try:
            box.logout()
        except Exception:
            pass


def _smtp(c: MailConnection) -> smtplib.SMTP:
    if not c.smtp_host:
        raise MailError("No outgoing server (SMTP) is set for this mailbox.")
    secret = secretbox.open_(c.smtp_secret_encrypted or c.secret_encrypted)
    try:
        if c.smtp_port == 465:
            s = smtplib.SMTP_SSL(c.smtp_host, c.smtp_port, timeout=TIMEOUT, context=ssl.create_default_context())
        else:
            s = smtplib.SMTP(c.smtp_host, c.smtp_port, timeout=TIMEOUT)
            s.starttls(context=ssl.create_default_context())
        s.login(c.smtp_user or c.imap_user, secret)
        return s
    except (smtplib.SMTPException, OSError) as exc:
        raise MailError(f"Outgoing server refused: {exc}"[:280])


def send(c: MailConnection, to: str, subject: str, body: str, in_reply_to: Optional[str] = None) -> str:
    if not send_enabled():
        raise MailError("Sending email is switched off on this server.")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = c.address, to, subject
    msg["Date"] = email.utils.formatdate(localtime=True)
    msg["Message-ID"] = email.utils.make_msgid(domain=c.address.split("@")[-1])
    if in_reply_to:
        msg["In-Reply-To"] = msg["References"] = in_reply_to
    msg.set_content(body)
    with _smtp(c) as s:
        try:
            s.send_message(msg)
        except smtplib.SMTPException as exc:
            raise MailError(f"Sending failed: {exc}"[:280])
    return msg["Message-ID"]
