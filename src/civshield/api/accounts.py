"""Sign-in, municipalities (admin) and user accounts."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import MANAGER_PERMISSIONS, audit, current_user, require_roles
from ..models import AnalysisRun, AuditLog, ContentItem, Flag, Municipality, Source, User, utcnow
from ..security import MIN_PASSWORD_LENGTH, create_token, hash_password, verify_password
from . import serializers as ser

router = APIRouter(prefix="/api")

EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
OFFICE_SIZES = Literal["1-3", "4-10", "11-30", "31-60", "60+"]
_DUMMY_HASH = hash_password("not-a-real-password")


# ---------------------------------------------------------------- auth

class LoginIn(BaseModel):
    email: str
    password: str
    # which sign-in page the request comes from: the admin and the municipalities use different ones
    portal: Optional[Literal["admin", "municipality"]] = None


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)


@router.post("/auth/login", tags=["auth"])
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    ok = verify_password(body.password, user.password_hash if user else _DUMMY_HASH)
    if user is None or not ok or not user.is_active:
        raise HTTPException(401, "Wrong email or password")
    if body.portal == "admin" and user.role != "admin":
        raise HTTPException(403, "This sign-in page is for the platform admin. Mayors and assistants sign in at /app/")
    if body.portal == "municipality" and user.role == "admin":
        raise HTTPException(403, "The platform admin signs in at /admin/")
    if user.role != "admin":
        muni = db.get(Municipality, user.municipality_id)
        if muni is None or muni.status != "active":
            raise HTTPException(403, "This municipality is suspended")
    user.last_login_at = utcnow()
    audit(db, user, "login", user.municipality_id)
    db.commit()
    return {"access_token": create_token(user.id), "token_type": "bearer",
            "expires_in_hours": get_settings().token_hours, "user": ser.user(user)}


@router.get("/auth/me", tags=["auth"])
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = ser.user(user)
    if user.municipality_id:
        out["municipality"] = ser.municipality(db.get(Municipality, user.municipality_id))
    return out


@router.post("/auth/change-password", tags=["auth"])
def change_password(body: PasswordChangeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(400, "The current password is wrong")
    user.password_hash = hash_password(body.new_password)
    audit(db, user, "change_password", user.municipality_id, "user", user.id)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- municipalities (admin)

class MayorIn(BaseModel):
    email: str = Field(pattern=EMAIL, max_length=254)
    full_name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)


class MunicipalityIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    region: Optional[str] = Field(None, max_length=120)
    population: Optional[int] = Field(None, ge=0)
    office_size: Optional[OFFICE_SIZES] = None
    mayor: Optional[MayorIn] = None


class MunicipalityPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    region: Optional[str] = Field(None, max_length=120)
    population: Optional[int] = Field(None, ge=0)
    office_size: Optional[OFFICE_SIZES] = None
    status: Optional[Literal["active", "suspended"]] = None


def _email_taken(db: Session, email: str) -> bool:
    return db.scalar(select(User.id).where(func.lower(User.email) == email.strip().lower())) is not None


def _make_user(db: Session, creator: User, *, email: str, full_name: str, password: str, role: str,
               municipality_id: Optional[int], permissions: Optional[dict] = None) -> User:
    if _email_taken(db, email):
        raise HTTPException(409, "An account with this email already exists")
    user = User(email=email.strip().lower(), full_name=full_name.strip(), password_hash=hash_password(password),
                role=role, municipality_id=municipality_id, created_by=creator.id, **(permissions or {}))
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This municipality already has an active mayor")
    audit(db, creator, "create_user", municipality_id, "user", user.id, {"role": role})
    return user


def _municipality_row(db: Session, m: Municipality) -> dict:
    out = ser.municipality(m)
    mayor = db.scalar(select(User).where(User.municipality_id == m.id, User.role == "mayor",
                                         User.is_active.is_(True)))
    out["mayor"] = ser.user(mayor) if mayor else None
    out["managers"] = db.scalar(select(func.count()).select_from(User)
                                .where(User.municipality_id == m.id, User.role == "manager")) or 0
    out["sources"] = db.scalar(select(func.count()).select_from(Source).where(Source.municipality_id == m.id)) or 0
    out["items"] = db.scalar(select(func.count()).select_from(ContentItem)
                             .where(ContentItem.municipality_id == m.id)) or 0
    out["open_flags"] = db.scalar(select(func.count()).select_from(Flag)
                                  .where(Flag.municipality_id == m.id, Flag.status == "open")) or 0
    out["last_synced_at"] = ser.iso(db.scalar(select(func.max(Source.last_synced_at))
                                              .where(Source.municipality_id == m.id)))
    run = db.scalar(select(AnalysisRun).where(AnalysisRun.municipality_id == m.id)
                    .order_by(AnalysisRun.id.desc()).limit(1))
    out["last_run"] = ser.analysis_run(run) if run else None
    return out


@router.get("/admin/municipalities", tags=["admin"])
def list_municipalities(admin: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Municipality).order_by(Municipality.name)).all()
    return [_municipality_row(db, m) for m in rows]


@router.post("/admin/municipalities", status_code=201, tags=["admin"])
def create_municipality(body: MunicipalityIn, admin: User = Depends(require_roles("admin")),
                        db: Session = Depends(get_db)):
    if db.scalar(select(Municipality.id).where(func.lower(Municipality.name) == body.name.strip().lower())):
        raise HTTPException(409, "A municipality with this name already exists")
    if body.mayor and _email_taken(db, body.mayor.email):
        raise HTTPException(409, "An account with this email already exists")
    muni = Municipality(name=body.name.strip(), region=body.region, population=body.population,
                        office_size=body.office_size)
    db.add(muni)
    db.flush()
    audit(db, admin, "create_municipality", muni.id, "municipality", muni.id)
    if body.mayor:
        _make_user(db, admin, email=body.mayor.email, full_name=body.mayor.full_name,
                   password=body.mayor.password, role="mayor", municipality_id=muni.id)
    db.commit()
    return _municipality_row(db, muni)


def _get_municipality(db: Session, municipality_id: int) -> Municipality:
    muni = db.get(Municipality, municipality_id)
    if muni is None:
        raise HTTPException(404, "Municipality not found")
    return muni


@router.get("/admin/municipalities/{municipality_id}", tags=["admin"])
def get_municipality(municipality_id: int, admin: User = Depends(require_roles("admin")),
                     db: Session = Depends(get_db)):
    return _municipality_row(db, _get_municipality(db, municipality_id))


@router.patch("/admin/municipalities/{municipality_id}", tags=["admin"])
def update_municipality(municipality_id: int, body: MunicipalityPatch,
                        admin: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    muni = _get_municipality(db, municipality_id)
    changes = body.model_dump(exclude_unset=True)
    if "name" in changes:
        clash = db.scalar(select(Municipality.id).where(func.lower(Municipality.name) == changes["name"].strip().lower(),
                                                        Municipality.id != muni.id))
        if clash:
            raise HTTPException(409, "A municipality with this name already exists")
    for key, value in changes.items():
        setattr(muni, key, value)
    audit(db, admin, "update_municipality", muni.id, "municipality", muni.id, changes)
    db.commit()
    return _municipality_row(db, muni)


@router.post("/admin/municipalities/{municipality_id}/mayor", status_code=201, tags=["admin"])
def set_mayor(municipality_id: int, body: MayorIn, replace: bool = Query(False),
              admin: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    """Create the mayor account. With `replace=true` the current mayor is deactivated first."""
    muni = _get_municipality(db, municipality_id)
    if _email_taken(db, body.email):
        raise HTTPException(409, "An account with this email already exists")
    current = db.scalar(select(User).where(User.municipality_id == muni.id, User.role == "mayor",
                                           User.is_active.is_(True)))
    if current is not None:
        if not replace:
            raise HTTPException(409, "This municipality already has an active mayor. Pass replace=true to swap")
        current.is_active = False
        audit(db, admin, "deactivate_user", muni.id, "user", current.id, {"reason": "mayor replaced"})
        db.flush()
    user = _make_user(db, admin, email=body.email, full_name=body.full_name, password=body.password,
                      role="mayor", municipality_id=muni.id)
    db.commit()
    return ser.user(user)


# ---------------------------------------------------------------- users

class PermissionsIn(BaseModel):
    can_view_authors: bool = False
    can_manage_sources: bool = False
    can_manage_kb: bool = False
    can_decide_reviews: bool = False
    can_export: bool = False


class UserIn(BaseModel):
    email: str = Field(pattern=EMAIL, max_length=254)
    full_name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)
    role: Literal["admin", "mayor", "manager"] = "manager"
    municipality_id: Optional[int] = None
    permissions: PermissionsIn = PermissionsIn()


class UserPatch(BaseModel):
    full_name: Optional[str] = Field(None, min_length=1, max_length=200)
    email: Optional[str] = Field(None, min_length=3, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    is_active: Optional[bool] = None
    permissions: Optional[PermissionsIn] = None
    new_password: Optional[str] = Field(None, min_length=MIN_PASSWORD_LENGTH, max_length=200)


@router.get("/users", tags=["users"])
def list_users(municipality_id: Optional[int] = None, user: User = Depends(require_roles("admin", "mayor")),
               db: Session = Depends(get_db)):
    q = select(User).order_by(User.role, User.full_name)
    if user.role == "mayor":
        q = q.where(User.municipality_id == user.municipality_id)
    elif municipality_id is not None:
        q = q.where(User.municipality_id == municipality_id)
    return [ser.user(u) for u in db.scalars(q)]


@router.post("/users", status_code=201, tags=["users"])
def create_user(body: UserIn, user: User = Depends(require_roles("admin", "mayor")), db: Session = Depends(get_db)):
    """A mayor creates managers for their own municipality. The admin can create any account."""
    if user.role == "mayor":
        if body.role != "manager":
            raise HTTPException(403, "A mayor can only create manager accounts")
        municipality_id = user.municipality_id
    else:
        municipality_id = None if body.role == "admin" else body.municipality_id
        if body.role != "admin":
            if municipality_id is None:
                raise HTTPException(422, "municipality_id is required for mayor and manager accounts")
            _get_municipality(db, municipality_id)
    permissions = body.permissions.model_dump() if body.role == "manager" else None
    created = _make_user(db, user, email=body.email, full_name=body.full_name, password=body.password,
                         role=body.role, municipality_id=municipality_id, permissions=permissions)
    db.commit()
    return ser.user(created)


def _visible_user(db: Session, viewer: User, user_id: int) -> User:
    target = db.get(User, user_id)
    allowed = target is not None and (
        viewer.role == "admin" or target.id == viewer.id
        or (viewer.role == "mayor" and target.municipality_id == viewer.municipality_id))
    if not allowed:
        raise HTTPException(404, "User not found")
    return target


@router.get("/users/{user_id}", tags=["users"])
def get_user(user_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ser.user(_visible_user(db, user, user_id))


@router.patch("/users/{user_id}", tags=["users"])
def update_user(user_id: int, body: UserPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    target = _visible_user(db, user, user_id)
    changes = body.model_dump(exclude_unset=True)
    is_self = target.id == user.id
    manages = user.role == "admin" or (user.role == "mayor" and target.role == "manager")
    if is_self and set(changes) - {"full_name"}:
        raise HTTPException(403, "You can change only your own name here. Use /auth/change-password for the password")
    if not is_self and not manages:
        raise HTTPException(403, "You cannot change this account")
    if "permissions" in changes and target.role != "manager":
        raise HTTPException(422, "Only manager accounts carry permissions")
    if "full_name" in changes:
        target.full_name = changes["full_name"].strip()
    if "email" in changes:
        email = changes["email"].strip().lower()
        taken = db.scalar(select(User.id).where(func.lower(User.email) == email, User.id != target.id))
        if taken:
            raise HTTPException(409, "Another account already uses this email")
        target.email = email
    if "new_password" in changes:
        target.password_hash = hash_password(changes["new_password"])
    if "permissions" in changes:
        for perm in MANAGER_PERMISSIONS:
            setattr(target, perm, bool(changes["permissions"].get(perm, False)))
    if "is_active" in changes:
        target.is_active = changes["is_active"]
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This municipality already has an active mayor")
    audit(db, user, "update_user", target.municipality_id, "user", target.id,
          {k: v for k, v in changes.items() if k != "new_password"} | ({"password_reset": True}
                                                                       if "new_password" in changes else {}))
    db.commit()
    return ser.user(target)


@router.delete("/users/{user_id}", tags=["users"])
def deactivate_user(user_id: int, permanent: bool = False, user: User = Depends(require_roles("admin", "mayor")),
                    db: Session = Depends(get_db)):
    """Accounts are deactivated, not erased, so the audit trail keeps pointing at a real row.

    With `permanent=true` an account that never signed in and never did anything is erased."""
    target = _visible_user(db, user, user_id)
    if target.id == user.id:
        raise HTTPException(409, "You cannot deactivate your own account")
    if user.role == "mayor" and target.role != "manager":
        raise HTTPException(403, "A mayor can only deactivate manager accounts")
    if permanent:
        acted = db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.user_id == target.id))
        if target.last_login_at is not None or acted:
            raise HTTPException(409, "This account has already been used, so it can only be deactivated. "
                                     "Its actions stay in the audit log")
        audit(db, user, "delete_user", target.municipality_id, "user", target.id, {"email": target.email})
        db.delete(target)
        db.commit()
        return {"deleted": True, "id": user_id}
    target.is_active = False
    audit(db, user, "deactivate_user", target.municipality_id, "user", target.id)
    db.commit()
    return ser.user(target)
