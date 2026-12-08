"""Shared API dependencies — database session, API key auth, dashboard JWT, pagination."""

from __future__ import annotations

import jwt as pyjwt
from datetime import datetime, timezone
from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import decode_client_token, decode_dashboard_token
from app.models import Application, EmailOtp, OrgMember, Organization, OrgSession, OrgStatus, User
from app.repositories.application_repo import ApplicationRepository
from app.services.quota_service import is_org_read_only, require_writable_org, sync_organization_expiration


def get_pagination(skip: int = 0, limit: int = 100) -> dict:
    """Common pagination params."""
    if skip < 0 or limit < 1 or limit > 500:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="skip must be >= 0 and limit must be between 1 and 500",
        )
    return {"skip": skip, "limit": limit}


def get_application_by_api_key(
    x_api_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> Application:
    """Authenticate the request via X-API-Key header.

    The key is hashed and compared against stored hashes. If the key is
    missing or invalid, a 401 is returned.
    """
    if not x_api_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-API-Key header",
        )
    repo = ApplicationRepository(db)
    app = repo.get_by_api_key(x_api_key)
    if app is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or revoked API key",
        )
    return app


def require_dashboard_user(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    """Authenticate a dashboard operator via `Authorization: Bearer <JWT>`.

    Guards every cross-tenant (admin) endpoint: the React dashboard login
    exchanges username/password for this token (POST /auth/login).
    """
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token — log in via POST /api/v1/auth/login",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = decode_dashboard_token(token)
    except pyjwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if payload.get("type") != "dashboard":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token type",
        )
    user = db.get(User, str(payload.get("sub", "")))
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unknown or disabled user",
        )
    return user


def optional_dashboard_user(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> User | None:
    """Optionally resolve the connected dashboard user from Bearer token if present."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = decode_dashboard_token(token)
        if payload.get("type") != "dashboard":
            return None
        user = db.get(User, str(payload.get("sub", "")))
        if user and user.is_active:
            return user
    except Exception:
        return None
    return None


def require_client_member(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> tuple[OrgMember, Organization]:
    """Authenticate a client organization member via `Authorization: Bearer <client JWT>`."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Jeton client manquant.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = decode_client_token(token)
    except pyjwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session client invalide ou expirée.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    member = db.get(OrgMember, str(payload.get("sub", "")))
    if not member or not member.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Compte membre introuvable ou désactivé.",
        )
    _validate_client_session(db, payload, member)
    org = db.get(Organization, member.org_id)
    if not org:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organisation introuvable.",
        )
    now = datetime.now(timezone.utc)
    if member.account_purge_after:
        purge_after = member.account_purge_after
        if purge_after.tzinfo is None:
            purge_after = purge_after.replace(tzinfo=timezone.utc)
        if purge_after <= now:
            db.query(EmailOtp).filter(EmailOtp.member_id == member.id).delete(synchronize_session=False)
            db.query(OrgSession).filter(OrgSession.member_id == member.id).delete(synchronize_session=False)
            db.delete(member)
            db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Le compte membre a été fermé.")
    if org.deletion_requested_at and org.scheduled_purge_at:
        purge_after = org.scheduled_purge_at
        if purge_after.tzinfo is None:
            purge_after = purge_after.replace(tzinfo=timezone.utc)
        if purge_after <= now:
            org.is_archived = True
            org.archived_at = org.archived_at or now
            db.commit()
    elif org.deletion_requested_at and not org.scheduled_purge_at:
        org.is_archived = True
        org.archived_at = org.archived_at or now
        db.commit()
    if org.is_archived or org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organisation suspendue ou en cours de fermeture. Veuillez contacter ITTIQ.",
        )
    sync_organization_expiration(db, org)
    return member, org


def require_verified_client(
    deps: tuple[OrgMember, Organization] = Depends(require_client_member),
) -> tuple[OrgMember, Organization]:
    member, org = deps
    if not member.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email non vérifié. Veuillez valider le code OTP.",
        )
    return member, org


def require_active_client(
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
) -> tuple[OrgMember, Organization]:
    member, org = deps
    if not org.onboarding_completed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Onboarding incomplet. Veuillez choisir un forfait.",
        )
    return member, org


def require_writable_client(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> tuple[OrgMember, Organization]:
    member, org = deps
    require_writable_org(db, org)
    return member, org


def optional_client_member(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> tuple[OrgMember, Organization] | None:
    """Resolve client member + organization if Authorization holds a client JWT."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = decode_client_token(token)
    except pyjwt.PyJWTError:
        return None
    member = db.get(OrgMember, str(payload.get("sub", "")))
    if not member or not member.is_active or not member.email_verified:
        return None
    try:
        _validate_client_session(db, payload, member)
    except HTTPException:
        return None
    org = db.get(Organization, member.org_id)
    if not org or not member.is_active:
        return None
    now = datetime.now(timezone.utc)
    if org.deletion_requested_at and org.scheduled_purge_at:
        purge_after = org.scheduled_purge_at
        if purge_after.tzinfo is None:
            purge_after = purge_after.replace(tzinfo=timezone.utc)
        if purge_after <= now:
            org.is_archived = True
            org.archived_at = org.archived_at or now
            db.commit()
    elif org.deletion_requested_at and not org.scheduled_purge_at:
        org.is_archived = True
        org.archived_at = org.archived_at or now
        db.commit()
    if org.is_archived or org.is_suspended or org.status == OrgStatus.suspended:
        return None
    sync_organization_expiration(db, org)
    return member, org


def _validate_client_session(db: Session, payload: dict, member: OrgMember) -> None:
    """Validate revocable session IDs on new tokens; legacy tokens remain valid until expiry."""
    session_id = payload.get("jti")
    if not session_id:
        return
    session = (
        db.query(OrgSession)
        .filter(
            OrgSession.session_id == str(session_id),
            OrgSession.member_id == member.id,
            OrgSession.revoked_at.is_(None),
        )
        .first()
    )
    if not session:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session révoquée ou inconnue.")
    now = datetime.now(timezone.utc)
    expires_at = session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expirée.")

    last_seen = session.last_seen_at
    if last_seen.tzinfo is None:
        last_seen = last_seen.replace(tzinfo=timezone.utc)
    if (now - last_seen).total_seconds() >= 300:
        session.last_seen_at = now
        db.commit()
