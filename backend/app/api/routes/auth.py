from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.core.security import authenticate, issue_access_token, login_rate_limiter

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=1024)


@router.post("/login")
def login(payload: LoginRequest, request: Request):
    client_key = request.client.host if request.client else "unknown"
    login_rate_limiter.check_allowed(client_key)
    actor = authenticate(payload.username, payload.password)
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
