from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.passwords import hash_password, verify_password
from app.core.security import (
    Actor,
    authenticate,
    ensure_authentication_configured,
    issue_access_token,
    login_rate_limiter,
    registration_rate_limiter,
    require_admin,
)
from app.database.db import get_db
from app.models.models import AuditLog, UserAccount

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _utc_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=1024)


class RegistrationRequest(BaseModel):
    username: str = Field(min_length=6, max_length=64)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value: object) -> object:
        return value.strip().casefold() if isinstance(value, str) else value

    @field_validator("password")
    @classmethod
    def require_non_whitespace_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Password cannot contain only whitespace")
        return value


@router.post("/login")
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    client_key = request.client.host if request.client else "unknown"
    login_rate_limiter.check_allowed(client_key)
    actor = authenticate(payload.username, payload.password)
    if actor is None:
        account = db.scalar(
            select(UserAccount).where(UserAccount.username == payload.username.strip().casefold())
        )
        if account and verify_password(payload.password, account.password_hash):
            login_rate_limiter.clear(client_key)
            if account.status != "active":
                raise HTTPException(
                    status_code=403,
                    detail="Your registration is awaiting administrator approval.",
                )
            actor = Actor(username=account.username, role="analyst")

    if actor is None:
        login_rate_limiter.record_failure(client_key)
        raise HTTPException(
            status_code=401,
            detail="Invalid username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    login_rate_limiter.clear(client_key)
    access_token, expires_in = issue_access_token(actor)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": {"username": actor.username, "role": actor.role},
    }


@router.post("/register", status_code=201)
def register(payload: RegistrationRequest, request: Request, db: Session = Depends(get_db)):
    ensure_authentication_configured()
    client_key = request.client.host if request.client else "unknown"
    registration_rate_limiter.check_allowed(client_key)
    registration_rate_limiter.record_attempt(client_key)

    configured_usernames = {
        username.casefold()
        for username in (settings.auth_admin_username, settings.auth_analyst_username)
        if username
    }
    if payload.username in configured_usernames or db.scalar(
        select(UserAccount.id).where(UserAccount.username == payload.username)
    ):
        raise HTTPException(
            status_code=409,
            detail="That username cannot be used. Choose another username.",
        )

    account = UserAccount(
        username=payload.username,
        password_hash=hash_password(payload.password),
        status="pending",
    )
    db.add(account)
    db.add(AuditLog(
        action="account_registration_requested",
        details=f"Analyst account registration requested for {payload.username}; pending administrator approval.",
    ))
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="That username cannot be used. Choose another username.",
        ) from exc

    return {
        "status": account.status,
        "message": "Registration submitted. An administrator must approve your account before you can sign in.",
    }


@router.get("/registrations/pending")
def list_pending_registrations(
    admin: Actor = Depends(require_admin),
    db: Session = Depends(get_db),
):
    accounts = db.scalars(
        select(UserAccount)
        .where(UserAccount.status == "pending")
        .order_by(UserAccount.created_at, UserAccount.id)
    ).all()
    return {
        "items": [
            {
                "id": account.id,
                "username": account.username,
                "created_at": _utc_iso(account.created_at),
            }
            for account in accounts
        ]
    }


@router.post("/registrations/{account_id}/approve")
def approve_registration(
    account_id: int = Path(gt=0),
    admin: Actor = Depends(require_admin),
    db: Session = Depends(get_db),
):
    account = db.get(UserAccount, account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Registration request was not found.")
    if account.status != "pending":
        raise HTTPException(status_code=409, detail="This account is no longer pending approval.")

    account.status = "active"
    approved_at = datetime.now(timezone.utc)
    account.approved_at = approved_at
    account.approved_by = admin.username
    db.add(AuditLog(
        action="account_registration_approved",
        details=f"Administrator {admin.username} activated analyst account {account.username}.",
    ))
    db.commit()
    return {
        "id": account.id,
        "username": account.username,
        "role": "analyst",
        "status": account.status,
        "approved_at": _utc_iso(approved_at),
        "approved_by": account.approved_by,
    }
