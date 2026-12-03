"""User repository — Master operator accounts (email + username + bcrypt hash)."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models import User
from app.repositories.base import BaseRepository


class UserRepository(BaseRepository[User]):
    model = User

    def __init__(self, db: Session) -> None:
        super().__init__(db)

    def get_by_username(self, username: str) -> User | None:
        stmt = select(User).where(User.username == username)
        return self.db.scalars(stmt).first()

    def get_by_email(self, email: str) -> User | None:
        stmt = select(User).where(User.email == email.strip().lower())
        return self.db.scalars(stmt).first()

    def create_user(
        self,
        username: str,
        raw_password: str,
        role: str = "admin",
        created_by: str | None = None,
        email: str | None = None,
    ) -> User:
        """Create an operator account with e-mail and a bcrypt-hashed password."""
        return self.create(
            username=username,
            email=email.strip().lower() if email else None,
            password_hash=hash_password(raw_password),
            role=role,
            created_by=created_by,
        )
