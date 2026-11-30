"""Client authentication endpoints — register & login for org members.

Routes:
  POST /api/v1/client/auth/register  — create org + owner member + start trial
  POST /api/v1/client/auth/login     — authenticate member, return client JWT
  GET  /api/v1/client/auth/me        — return current member profile + org
"""

from __future__ import annotations

import secrets
import re
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import create_client_token, decode_client_token, hash_password, verify_password
from app.models import Organization, OrgMember, OrgMemberRole, OrgStatus, Plan, PlanTier

router = APIRouter(prefix="/client/auth", tags=["client-auth"])


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class RegisterRequest(BaseModel):
    org_name: str = Field(..., min_length=2, max_length=200)
    plan: str = Field(default="free")           # slug: free | starter | enterprise
    full_name: str = Field(..., min_length=2, max_length=200)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)


class OrgOut(BaseModel):
    id: str
    name: str
    slug: str
    plan_slug: str
    status: str
    max_requests: int
    requests_this_month: int


class MemberOut(BaseModel):
    id: str
    email: str
    full_name: str
    role: str
    org: OrgOut


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    member: MemberOut
    org: OrgOut


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _slugify(name: str) -> str:
    """Convert org name to a URL-safe slug."""
    slug = re.sub(r"[^\w\s-]", "", name.lower())
    slug = re.sub(r"[\s_-]+", "-", slug).strip("-")
    return slug[:80]


def _make_unique_slug(db: Session, base_slug: str) -> str:
    slug = base_slug
    counter = 1
    while db.query(Organization).filter(Organization.slug == slug).first():
        slug = f"{base_slug}-{counter}"
        counter += 1
    return slug


def _org_out(org: Organization) -> OrgOut:
    return OrgOut(
        id=org.id,
        name=org.name,
        slug=org.slug,
        plan_slug=org.plan.slug if org.plan else "free",
        status=org.status.value,
        max_requests=org.plan.max_requests if org.plan else 500,
        requests_this_month=org.requests_this_month,
    )


def _member_out(member: OrgMember, org: Organization) -> MemberOut:
    return MemberOut(
        id=member.id,
        email=member.email,
        full_name=member.full_name,
        role=member.role.value,
        org=_org_out(org),
    )


def _get_current_member(request: Request, db: Session = Depends(get_db)) -> tuple[OrgMember, Organization]:
    """Extract and validate the client JWT from the Authorization header."""
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing client token.")
    token = auth[7:]
    try:
        payload = decode_client_token(token)
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    member = db.query(OrgMember).filter(OrgMember.id == payload["sub"]).first()
    if not member or not member.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Member not found or inactive.")

    org = db.query(Organization).filter(Organization.id == member.org_id).first()
    if not org or org.status == OrgStatus.suspended:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organisation suspendue.")

    return member, org


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)):
    """Create a new organisation + owner member account."""
    # Check email not already used globally
    existing = db.query(OrgMember).filter(OrgMember.email == body.email).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cet email est déjà utilisé.")

    # Resolve plan (only public plans allowed via self-service)
    plan = db.query(Plan).filter(Plan.slug == body.plan, Plan.is_public == True).first()
    if not plan:
        # Fallback to free
        plan = db.query(Plan).filter(Plan.slug == "free").first()
    if not plan:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Plans non disponibles. Contactez le support.")

    # Create organisation
    base_slug = _slugify(body.org_name) or "org"
    slug = _make_unique_slug(db, base_slug)
    trial_end = datetime.now(timezone.utc) + timedelta(days=14)

    org = Organization(
        name=body.org_name,
        slug=slug,
        plan_id=plan.id,
        status=OrgStatus.trial,
        trial_ends_at=trial_end,
        requests_this_month=0,
        billing_month=datetime.now(timezone.utc).strftime("%Y-%m"),
    )
    db.add(org)
    db.flush()  # get org.id

    # Create owner member
    member = OrgMember(
        org_id=org.id,
        email=body.email,
        password_hash=hash_password(body.password),
        full_name=body.full_name,
        role=OrgMemberRole.owner,
        is_active=True,
    )
    db.add(member)
    db.commit()
    db.refresh(org)
    db.refresh(member)

    # Reload relationships
    org.plan = plan

    token, ttl = create_client_token(member.id, org.id, member.email, member.role.value)
    return AuthResponse(
        access_token=token,
        expires_in=ttl,
        member=_member_out(member, org),
        org=_org_out(org),
    )


@router.post("/login", response_model=AuthResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)):
    """Authenticate an org member and return a client JWT."""
    member = db.query(OrgMember).filter(OrgMember.email == body.email).first()
    if not member or not verify_password(body.password, member.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Email ou mot de passe incorrect.")
    if not member.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Compte désactivé.")

    org = db.query(Organization).filter(Organization.id == member.org_id).first()
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if org.status == OrgStatus.suspended:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organisation suspendue. Contactez ITTIQ.")

    # Update last login
    member.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(org)

    token, ttl = create_client_token(member.id, org.id, member.email, member.role.value)
    return AuthResponse(
        access_token=token,
        expires_in=ttl,
        member=_member_out(member, org),
        org=_org_out(org),
    )


@router.get("/me", response_model=MemberOut)
def me(deps=Depends(_get_current_member)):
    member, org = deps
    return _member_out(member, org)
