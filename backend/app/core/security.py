import base64
import binascii
import hashlib
import hmac
import json
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Literal

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import settings

Role = Literal["admin", "analyst"]
bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class Actor:
    username: str
    role: Role


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _secret() -> str:
    secret = settings.auth_signing_key
    if not secret or len(secret) < 32:
        raise HTTPException(
            status_code=503,
            detail=(
                "API authentication is unavailable. Set AUTH_SIGNING_KEY to a unique "
                "value of at least 32 characters in backend/.env."
            ),
        )
    return secret


def _credentials_configured() -> bool:
    admin_ready = bool(
        settings.auth_admin_username
        and settings.auth_admin_password
        and len(settings.auth_admin_password) >= 12
    )
    analyst_has_partial_config = bool(settings.auth_analyst_username) != bool(
        settings.auth_analyst_password
    )
    analyst_ready = not analyst_has_partial_config and (
        not settings.auth_analyst_username
        or len(settings.auth_analyst_password or "") >= 12
    )
    return admin_ready and analyst_ready and len(_secret()) >= 32


def ensure_authentication_configured() -> None:
    if not _credentials_configured():
        raise HTTPException(
            status_code=503,
            detail=(
                "API authentication is unavailable. Set AUTH_ADMIN_USERNAME and "
                "AUTH_ADMIN_PASSWORD (at least 12 characters) in backend/.env. "
                "Set both optional analyst credentials or leave both blank."
            ),
        )


def _credential_matches(
    candidate_username: str,
    candidate_password: str,
    expected_username: str | None,
    expected_password: str | None,
) -> bool:
    if not expected_username or not expected_password:
        return False
    username_matches = hmac.compare_digest(candidate_username, expected_username)
    password_matches = hmac.compare_digest(candidate_password, expected_password)
    return username_matches and password_matches


def authenticate(username: str, password: str) -> Actor | None:
    ensure_authentication_configured()
    if _credential_matches(
        username, password, settings.auth_admin_username, settings.auth_admin_password
    ):
        return Actor(username=settings.auth_admin_username or "", role="admin")
    if _credential_matches(
        username, password, settings.auth_analyst_username, settings.auth_analyst_password
    ):
        return Actor(username=settings.auth_analyst_username or "", role="analyst")
    return None


def issue_access_token(actor: Actor) -> tuple[str, int]:
    secret = _secret().encode("utf-8")
    expires_in = settings.auth_token_ttl_minutes * 60
    payload = {
        "sub": actor.username,
        "role": actor.role,
        "exp": int(time.time()) + expires_in,
    }
    encoded_payload = _b64url(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    )
    signature = hmac.new(secret, encoded_payload.encode("ascii"), hashlib.sha256).digest()
    return f"{encoded_payload}.{_b64url(signature)}", expires_in


def _decode_access_token(token: str) -> Actor:
    try:
        encoded_payload, encoded_signature = token.split(".", 1)
        expected_signature = hmac.new(
            _secret().encode("utf-8"),
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).digest()
        supplied_signature = base64.urlsafe_b64decode(
            encoded_signature + "=" * (-len(encoded_signature) % 4)
        )
        if not hmac.compare_digest(supplied_signature, expected_signature):
            raise ValueError("Invalid signature")
        payload_bytes = base64.urlsafe_b64decode(
            encoded_payload + "=" * (-len(encoded_payload) % 4)
        )
        payload = json.loads(payload_bytes)
        username = payload["sub"]
        role = payload["role"]
        expires_at = payload["exp"]
        if (
            not isinstance(username, str)
            or not username
            or role not in {"admin", "analyst"}
            or not isinstance(expires_at, int)
            or expires_at <= int(time.time())
        ):
            raise ValueError("Invalid token claims")
        return Actor(username=username, role=role)
    except HTTPException:
        raise
    except (ValueError, KeyError, TypeError, binascii.Error, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


def get_current_actor(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> Actor:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail="Authentication is required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if len(credentials.credentials) > 4096:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _decode_access_token(credentials.credentials)


def require_authenticated(actor: Actor = Depends(get_current_actor)) -> Actor:
    return actor


def require_admin(actor: Actor = Depends(get_current_actor)) -> Actor:
    if actor.role != "admin":
        raise HTTPException(status_code=403, detail="Administrator permission is required")
    return actor


class LoginRateLimiter:
    def __init__(
        self,
        maximum_attempts: int = 5,
        window_seconds: int = 900,
        too_many_attempts_message: str = "Too many login attempts. Try again in 15 minutes.",
    ):
        self.maximum_attempts = maximum_attempts
        self.window_seconds = window_seconds
        self.too_many_attempts_message = too_many_attempts_message
        self._attempts: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def check_allowed(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            self._prune(now)
            attempts = self._attempts.get(client_key, deque())
            if len(attempts) >= self.maximum_attempts:
                raise HTTPException(
                    status_code=429,
                    detail=self.too_many_attempts_message,
                    headers={"Retry-After": str(self.window_seconds)},
                )

    def record_failure(self, client_key: str) -> None:
        self.record_attempt(client_key)

    def record_attempt(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            self._prune(now)
            attempts = self._attempts.setdefault(client_key, deque())
            attempts.append(now)
            if len(self._attempts) > 4096:
                oldest_key = min(
                    self._attempts,
                    key=lambda key: self._attempts[key][0] if self._attempts[key] else now,
                )
                self._attempts.pop(oldest_key, None)

    def clear(self, client_key: str) -> None:
        with self._lock:
            self._attempts.pop(client_key, None)

    def _prune(self, now: float) -> None:
        cutoff = now - self.window_seconds
        expired = []
        for key, attempts in self._attempts.items():
            while attempts and attempts[0] <= cutoff:
                attempts.popleft()
            if not attempts:
                expired.append(key)
        for key in expired:
            self._attempts.pop(key, None)


login_rate_limiter = LoginRateLimiter()
registration_rate_limiter = LoginRateLimiter(
    maximum_attempts=3,
    too_many_attempts_message="Too many registration attempts. Try again in 15 minutes.",
)
