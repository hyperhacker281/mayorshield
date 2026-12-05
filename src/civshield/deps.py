"""Request dependencies: who is calling, which municipality they act on, what they may do."""
from __future__ import annotations

import datetime as dt
from typing import Optional

from fastapi import Depends, HTTPException, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db
from .models import AuditLog, Municipality, User, utcnow
from .security import read_token

_bearer = HTTPBearer(auto_error=False)

MANAGER_PERMISSIONS = ("can_view_authors", "can_manage_sources", "can_manage_kb", "can_decide_reviews", "can_export")


def audit(db: Session, user: Optional[User], action: str, municipality_id: Optional[int] = None,
          entity_type: Optional[str] = None, entity_id: Optional[int] = None, detail: Optional[dict] = None) -> None:
    db.add(AuditLog(user_id=user.id if user else None, municipality_id=municipality_id, action=action,
                    entity_type=entity_type, entity_id=entity_id, detail=detail))


def current_user(cred: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
                 db: Session = Depends(get_db)) -> User:
    user_id = read_token(cred.credentials) if cred else None
    user = db.get(User, user_id) if user_id else None
    if user is None or not user.is_active:
        raise HTTPException(401, "Not signed in, or the session has expired",
                            headers={"WWW-Authenticate": "Bearer"})
    return user


def require_roles(*roles: str):
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, f"This action needs one of the roles: {', '.join(roles)}")
        return user
    return dep


def has_perm(user: User, perm: str) -> bool:
    """Admin and mayor hold every permission; managers hold what the mayor granted."""
    return user.role in ("admin", "mayor") or bool(getattr(user, perm, False))


def need_perm(user: User, perm: str) -> None:
    if not has_perm(user, perm):
        raise HTTPException(403, f"Your account does not have the permission '{perm}'")


def need_reviewer(user: User) -> None:
    """Flags are reviewed by the municipality's own people. The platform admin does not decide them."""
    if user.role not in ("mayor", "manager"):
        raise HTTPException(403, "Only the mayor or a manager of the municipality can review flags")


def tenant(request: Request,
           municipality_id: Optional[int] = Query(None, description="Required for admin, ignored for others"),
           user: User = Depends(current_user), db: Session = Depends(get_db)) -> Municipality:
    """The municipality this request acts on. Mayors and managers are locked to their own."""
    if user.role == "admin":
        if municipality_id is None:
            raise HTTPException(400, "Admin requests on municipal data must pass ?municipality_id=")
        muni = db.get(Municipality, municipality_id)
        if muni is None:
            raise HTTPException(404, "Municipality not found")
        # one entry per admin, municipality, request and ten minutes: enough to see what was opened,
        # without a line for every refresh of the same screen
        since = utcnow() - dt.timedelta(minutes=10)
        recent = db.scalars(select(AuditLog).where(AuditLog.user_id == user.id, AuditLog.municipality_id == muni.id,
                                                   AuditLog.action == "admin_access", AuditLog.created_at >= since))
        seen = {(e.detail or {}).get("method", "") + " " + (e.detail or {}).get("path", "") for e in recent}
        if f"{request.method} {request.url.path}" not in seen:
            audit(db, user, "admin_access", muni.id, detail={"method": request.method, "path": request.url.path})
            db.commit()
        return muni
    if municipality_id is not None and municipality_id != user.municipality_id:
        raise HTTPException(403, "You can only access your own municipality")
    muni = db.get(Municipality, user.municipality_id) if user.municipality_id else None
    if muni is None:
        raise HTTPException(403, "This account is not attached to a municipality")
    if muni.status != "active":
        raise HTTPException(403, "This municipality is suspended")
    return muni
