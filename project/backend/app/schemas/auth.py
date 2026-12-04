"""Auth schemas — dashboard login (JWT bearer)."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)


class DashboardOtpRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class DashboardOtpResendRequest(BaseModel):
    email: EmailStr


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(min_length=8, max_length=256)


class LoginChallengeResponse(BaseModel):
    requires_otp: bool = True
    email: EmailStr
    otp_expires_in: int
    resend_cooldown: int


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    username: str
    role: str = "admin"


class UserMeResponse(BaseModel):
    id: str
    username: str
    email: EmailStr | None = None
    role: str = "admin"


class SelfProfileUpdateRequest(BaseModel):
    email: EmailStr | None = None
    current_password: str | None = Field(default=None, max_length=256)
    new_password: str | None = Field(default=None, min_length=8, max_length=256)


class UserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    email: EmailStr
    password: str = Field(min_length=6, max_length=256)
    role: str = Field(default="admin", pattern="^(superadmin|admin|viewer)$")


class UserUpdateRequest(BaseModel):
    email: EmailStr | None = None
    role: str | None = Field(default=None, pattern="^(superadmin|admin|viewer)$")
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=6, max_length=256)


class UserRead(BaseModel):
    id: str
    username: str
    email: EmailStr | None = None
    role: str
    is_active: bool
    created_at: datetime
    created_by: str | None = None
