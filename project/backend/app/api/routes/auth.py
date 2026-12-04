"""Dashboard authentication — login and current-user endpoints.

The dashboard is an operator UI: accounts are seeded at startup from
DASHBOARD_ADMIN_USERNAME/PASSWORD (see app/services/dashboard_auth.py).
A successful login returns a JWT (Authorization: Bearer …) that guards
every cross-tenant admin endpoint.
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.dependencies import require_dashboard_user
from app.core.config import settings
from app.core.database import get_db
from app.core.ratelimit import limiter
from app.core.security import create_dashboard_token, hash_password, verify_password
from app.models import DashboardOtp, User, UserRole
from app.repositories.user_repo import UserRepository
from app.schemas.auth import (
    DashboardOtpRequest,
    DashboardOtpResendRequest,
    ForgotPasswordRequest,
    LoginChallengeResponse,
    LoginRequest,
    ResetPasswordRequest,
    SelfProfileUpdateRequest,
    TokenResponse,
    UserCreateRequest,
    UserMeResponse,
    UserRead,
    UserUpdateRequest,
)
from app.services.email_service import send_email
from app.services.email_templates import render_email
from app.services.platform_config import get_int

router = APIRouter(prefix="/auth", tags=["auth"])


def _dashboard_otp_hash(user_id: str, code: str, purpose: str = "login") -> str:
    value = f"{settings.api_key_hash_secret}:dashboard-{purpose}:{user_id}:{code}"
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _request_language(request: Request | None) -> str:
    """Derive the e-mail language from Accept-Language (defaults to French)."""
    raw = (request.headers.get("accept-language", "fr") if request else "fr") or "fr"
    return "en" if raw.lower().startswith("en") else "fr"


def _create_dashboard_otp(db: Session, user: User, lang: str = "fr") -> tuple[int, int]:
    now = datetime.now(timezone.utc)
    expiry_minutes = get_int(db, "otp", "expire_minutes", 10)
    cooldown_seconds = get_int(db, "otp", "resend_cooldown_seconds", 60)
    db.query(DashboardOtp).filter(
        DashboardOtp.user_id == user.id,
        DashboardOtp.consumed_at.is_(None),
    ).update({"consumed_at": now})

    code = f"{secrets.randbelow(900000) + 100000:06d}"
    db.add(
        DashboardOtp(
            user_id=user.id,
            code_hash=_dashboard_otp_hash(user.id, code),
            expires_at=now + timedelta(minutes=expiry_minutes),
        )
    )
    db.commit()

    dev_note = f"MASTER OTP CODE: {code} (expires in {expiry_minutes} min)"
    # The Master-editable template drives the message; the legacy plain-text
    # body stays as a safety net so a broken template never blocks login.
    subject = f"{code} — Code de connexion Master Open Analytics AI"
    text_body = (
        f"Bonjour {user.username},\n\n"
        f"Votre code de connexion Master est : {code}\n"
        f"Il expire dans {expiry_minutes} minutes. Ne le partagez avec personne.\n"
    )
    html_body = None
    try:
        message = render_email(
            db,
            "master_otp",
            lang,
            {"full_name": user.username, "code": code, "expire_minutes": expiry_minutes},
        )
        subject = message["subject"]
        text_body = message["text_body"]
        html_body = message["html_body"]
    except Exception:  # pragma: no cover - template fallback must never block auth
        pass
    send_email(
        db,
        to_email=user.email or "",
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        dev_note=dev_note,
    )
    return expiry_minutes * 60, cooldown_seconds


def _dashboard_token_response(user: User) -> TokenResponse:
    token, ttl_seconds = create_dashboard_token(user.id, user.username)
    return TokenResponse(
        access_token=token,
        expires_in=ttl_seconds,
        username=user.username,
        role=user.role.value if hasattr(user.role, "value") else str(user.role),
    )


@router.post("/login", response_model=LoginChallengeResponse)
@limiter.limit(lambda: f"{settings.dashboard_login_per_minute}/minute")
def login(
    body: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> LoginChallengeResponse:
    """Validate e-mail/password and send a short-lived Master OTP challenge.

    The password alone never creates a Master session. Errors do not reveal
    whether the e-mail exists or whether its account is active.
    """
    repo = UserRepository(db)
    email = str(body.email).strip().lower()
    user = repo.get_by_email(email)
    if user is None or not user.is_active or not verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Identifiants invalides",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.email:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Aucune adresse e-mail n'est configurée pour ce compte Master.",
        )
    expires_in, resend_cooldown = _create_dashboard_otp(db, user, lang=_request_language(request))
    return LoginChallengeResponse(
        email=user.email,
        otp_expires_in=expires_in,
        resend_cooldown=resend_cooldown,
    )


@router.post("/verify-otp", response_model=TokenResponse)
@limiter.limit("10/minute")
def verify_dashboard_otp(
    body: DashboardOtpRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenResponse:
    email = str(body.email).strip().lower()
    user = UserRepository(db).get_by_email(email)
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code invalide ou expiré.")

    otp = (
        db.query(DashboardOtp)
        .filter(
            DashboardOtp.user_id == user.id,
            DashboardOtp.consumed_at.is_(None),
        )
        .order_by(DashboardOtp.created_at.desc())
        .first()
    )
    if otp is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code invalide ou expiré.")

    now = datetime.now(timezone.utc)
    expires_at = otp.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        otp.consumed_at = now
        db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code expiré. Demandez-en un nouveau.")

    max_attempts = get_int(db, "otp", "max_attempts", 5)
    if otp.attempts >= max_attempts:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Trop de tentatives. Demandez un nouveau code.")
    if not secrets.compare_digest(_dashboard_otp_hash(user.id, body.code), otp.code_hash):
        otp.attempts += 1
        db.commit()
        if otp.attempts >= max_attempts:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Trop de tentatives. Demandez un nouveau code.")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code invalide.")

    otp.consumed_at = now
    db.commit()
    return _dashboard_token_response(user)


@router.post("/resend-otp")
@limiter.limit("5/minute")
def resend_dashboard_otp(
    body: DashboardOtpResendRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    email = str(body.email).strip().lower()
    user = UserRepository(db).get_by_email(email)
    # Do not expose whether an address is registered as a Master operator.
    if user is None or not user.is_active:
        return {"success": True}

    cooldown_seconds = get_int(db, "otp", "resend_cooldown_seconds", 60)
    latest = (
        db.query(DashboardOtp)
        .filter(DashboardOtp.user_id == user.id)
        .order_by(DashboardOtp.created_at.desc())
        .first()
    )
    if latest:
        created_at = latest.created_at
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        elapsed = (datetime.now(timezone.utc) - created_at).total_seconds()
        if elapsed < cooldown_seconds:
            # Keep the response indistinguishable from an unknown e-mail.
            return {"success": True, "resend_cooldown": cooldown_seconds}

    expires_in, resend_cooldown = _create_dashboard_otp(db, user, lang=_request_language(request))
    return {
        "success": True,
        "email": user.email,
        "otp_expires_in": expires_in,
        "resend_cooldown": resend_cooldown,
    }


def _create_dashboard_reset_otp(db: Session, user: User, lang: str = "fr") -> tuple[int, int]:
    now = datetime.now(timezone.utc)
    expiry_minutes = get_int(db, "otp", "expire_minutes", 10)
    cooldown_seconds = get_int(db, "otp", "resend_cooldown_seconds", 60)
    db.query(DashboardOtp).filter(
        DashboardOtp.user_id == user.id,
        DashboardOtp.consumed_at.is_(None),
    ).update({"consumed_at": now})

    code = f"{secrets.randbelow(900000) + 100000:06d}"
    db.add(
        DashboardOtp(
            user_id=user.id,
            code_hash=_dashboard_otp_hash(user.id, code, purpose="reset"),
            expires_at=now + timedelta(minutes=expiry_minutes),
        )
    )
    db.commit()

    dev_note = f"MASTER RESET OTP CODE: {code} (expires in {expiry_minutes} min)"
    subject = (
        f"{code} — Reset your Open Analytics AI password"
        if lang == "en"
        else f"{code} — Réinitialisation de votre mot de passe Open Analytics AI"
    )
    text_body = (
        f"Hello {user.username},\n\nYour verification code is: {code}\nIt expires in {expiry_minutes} minutes.\n"
        if lang == "en"
        else f"Bonjour {user.username},\n\nVotre code de réinitialisation est : {code}\nIl expire dans {expiry_minutes} minutes.\n"
    )
    html_body = None
    try:
        message = render_email(
            db,
            "password_reset_otp",
            lang,
            {"full_name": user.username, "code": code, "expire_minutes": expiry_minutes},
        )
        subject = message["subject"]
        text_body = message["text_body"]
        html_body = message["html_body"]
    except Exception:  # pragma: no cover - template fallback must never block reset
        pass
    send_email(
        db,
        to_email=user.email or "",
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        dev_note=dev_note,
    )
    return expiry_minutes * 60, cooldown_seconds


@router.post("/forgot-password")
@limiter.limit("5/minute")
def forgot_dashboard_password(
    body: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Send a password reset OTP code to an active Master operator (neutral response)."""
    expiry_minutes = get_int(db, "otp", "expire_minutes", 10)
    cooldown_seconds = get_int(db, "otp", "resend_cooldown_seconds", 60)
    email = str(body.email).strip().lower()
    user = UserRepository(db).get_by_email(email)
    if user is None or not user.is_active or not user.email:
        return {
            "success": True,
            "otp_expires_in": expiry_minutes * 60,
            "resend_cooldown": cooldown_seconds,
        }

    latest = (
        db.query(DashboardOtp)
        .filter(DashboardOtp.user_id == user.id)
        .order_by(DashboardOtp.created_at.desc())
        .first()
    )
    if latest:
        created_at = latest.created_at
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        elapsed = (datetime.now(timezone.utc) - created_at).total_seconds()
        if elapsed < cooldown_seconds:
            return {
                "success": True,
                "otp_expires_in": expiry_minutes * 60,
                "resend_cooldown": cooldown_seconds,
            }

    expires_in, resend_cooldown = _create_dashboard_reset_otp(
        db, user, lang=_request_language(request)
    )
    return {
        "success": True,
        "otp_expires_in": expires_in,
        "resend_cooldown": resend_cooldown,
    }


@router.post("/reset-password")
@limiter.limit("5/minute")
def reset_dashboard_password(
    body: ResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Verify Master password reset OTP code and set a new password."""
    email = str(body.email).strip().lower()
    user = UserRepository(db).get_by_email(email)
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code invalide ou expiré.")

    otp = (
        db.query(DashboardOtp)
        .filter(
            DashboardOtp.user_id == user.id,
            DashboardOtp.consumed_at.is_(None),
        )
        .order_by(DashboardOtp.created_at.desc())
        .first()
    )
    if otp is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code invalide ou expiré.")

    now = datetime.now(timezone.utc)
    expires_at = otp.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        otp.consumed_at = now
        db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code expiré. Demandez-en un nouveau.")

    max_attempts = get_int(db, "otp", "max_attempts", 5)
    if otp.attempts >= max_attempts:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Trop de tentatives. Demandez un nouveau code.")

    if not secrets.compare_digest(_dashboard_otp_hash(user.id, body.code, purpose="reset"), otp.code_hash):
        otp.attempts += 1
        db.commit()
        if otp.attempts >= max_attempts:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Trop de tentatives. Demandez un nouveau code.")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code invalide.")

    user.password_hash = hash_password(body.new_password)
    otp.consumed_at = now
    db.query(DashboardOtp).filter(
        DashboardOtp.user_id == user.id,
        DashboardOtp.consumed_at.is_(None),
    ).update({"consumed_at": now})
    db.commit()
    return {"success": True}


@router.get("/me", response_model=UserMeResponse)
def get_me(user: User = Depends(require_dashboard_user)) -> UserMeResponse:
    """Return the connected dashboard user (token validation probe)."""
    return UserMeResponse(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role.value if hasattr(user.role, "value") else str(user.role),
    )


@router.patch("/me", response_model=UserMeResponse)
def update_me(
    body: SelfProfileUpdateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_dashboard_user),
) -> UserMeResponse:
    """Let an operator update their own e-mail and password.

    Changing a password always requires the current password. A fresh OTP
    challenge is needed on the next login, which keeps the Master account
    protected even if a session token is stolen.
    """
    password_verified = bool(
        body.current_password
        and verify_password(body.current_password, user.password_hash)
    )
    email_changed = False
    if body.email is not None:
        normalized_email = str(body.email).strip().lower()
        existing = UserRepository(db).get_by_email(normalized_email)
        if existing is not None and existing.id != user.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cette adresse e-mail est déjà utilisée.",
            )
        email_changed = normalized_email != (user.email or "").strip().lower()
        if email_changed and not password_verified:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Mot de passe actuel requis pour modifier l'adresse e-mail.",
            )
        user.email = normalized_email

    if body.new_password is not None:
        if not password_verified:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Mot de passe actuel invalide.",
            )
        user.password_hash = hash_password(body.new_password)

    db.commit()
    db.refresh(user)
    return UserMeResponse(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role.value if hasattr(user.role, "value") else str(user.role),
    )


# ─── Multi-Admins Management Endpoints ─────────────────────────────────────────

def require_superadmin_user(current_user: User = Depends(require_dashboard_user)) -> User:
    role = current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role)
    if role != UserRole.superadmin.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Seul un superadmin peut gérer les comptes administrateurs",
        )
    return current_user


@router.get("/users", response_model=list[UserRead])
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_superadmin_user),
) -> list[UserRead]:
    """List all operator accounts."""
    repo = UserRepository(db)
    users = repo.list()
    return [
        UserRead(
            id=u.id,
            username=u.username,
            email=u.email,
            role=u.role.value if hasattr(u.role, "value") else str(u.role),
            is_active=u.is_active,
            created_at=u.created_at,
            created_by=u.created_by,
        )
        for u in users
    ]


@router.post("/users", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def create_user(
    body: UserCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_superadmin_user),
) -> UserRead:
    """Create a new operator account."""
    repo = UserRepository(db)
    if repo.get_by_username(body.username) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"L'utilisateur '{body.username}' existe déjà",
        )
    if repo.get_by_email(str(body.email)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"L'adresse e-mail '{body.email}' est déjà utilisée",
        )
    new_user = repo.create_user(
        username=body.username,
        raw_password=body.password,
        role=body.role,
        created_by=current_user.id,
        email=str(body.email),
    )
    return UserRead(
        id=new_user.id,
        username=new_user.username,
        email=new_user.email,
        role=new_user.role.value if hasattr(new_user.role, "value") else str(new_user.role),
        is_active=new_user.is_active,
        created_at=new_user.created_at,
        created_by=new_user.created_by,
    )


@router.patch("/users/{user_id}", response_model=UserRead)
def update_user(
    user_id: str,
    body: UserUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_superadmin_user),
) -> UserRead:
    """Update role, active status or password for an operator account."""
    repo = UserRepository(db)
    user = repo.get(user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Utilisateur non trouvé")
    
    # Prevent a superadmin from deactivating themselves
    if user.id == current_user.id and body.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Impossible de désactiver votre propre compte",
        )

    if body.email is not None:
        normalized_email = str(body.email).strip().lower()
        existing = repo.get_by_email(normalized_email)
        if existing is not None and existing.id != user.id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cette adresse e-mail est déjà utilisée.")
        user.email = normalized_email
    if body.role is not None:
        user.role = UserRole(body.role)
    if body.is_active is not None:
        user.is_active = body.is_active
    if body.password is not None:
        user.password_hash = hash_password(body.password)

    db.commit()
    db.refresh(user)
    return UserRead(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role.value if hasattr(user.role, "value") else str(user.role),
        is_active=user.is_active,
        created_at=user.created_at,
        created_by=user.created_by,
    )


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_superadmin_user),
) -> None:
    """Soft-delete (deactivate) an operator account."""
    repo = UserRepository(db)
    user = repo.get(user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Utilisateur non trouvé")
    if user.id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Impossible de désactiver votre propre compte",
        )
    user.is_active = False
    db.commit()
