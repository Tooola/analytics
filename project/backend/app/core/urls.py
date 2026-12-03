"""Dynamic frontend/redirect URL resolution across dev & production domains."""

from __future__ import annotations

from urllib.parse import urlsplit, urlunsplit

from fastapi import Request
from sqlalchemy.orm import Session

from app.core.config import settings
from app.services.platform_config import get_setting

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0"}


def extract_origin(raw_url: str | None) -> str | None:
    """Extract `scheme://netloc` from an Origin, Referer, or full URL."""
    if not raw_url:
        return None
    cleaned = raw_url.strip()
    if not cleaned:
        return None
    parts = urlsplit(cleaned)
    if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
        return None
    return f"{parts.scheme.lower()}://{parts.netloc}"


def resolve_frontend_base_url(
    request: Request | None = None,
    db: Session | None = None,
) -> str:
    """Resolve the active frontend origin dynamically from the request or settings.

    Priority:
      1. `Origin` HTTP header (automatically sent by browsers on API calls)
      2. `Referer` HTTP header origin
      3. Dynamic `identity.frontend_url` platform setting (if configured)
      4. `settings.frontend_url` fallback (dev / CLI calls)
    """
    if request is not None:
        for header_name in ("origin", "referer"):
            origin = extract_origin(request.headers.get(header_name))
            if origin:
                return origin.rstrip("/")

    if db is not None:
        configured = extract_origin(get_setting(db, "identity", "frontend_url", ""))
        if configured:
            return configured.rstrip("/")

    env_origin = extract_origin(settings.frontend_url)
    return (env_origin or settings.frontend_url).rstrip("/")


def _allowed_netlocs(request: Request | None, db: Session | None) -> set[str]:
    allowed: set[str] = set()
    candidates: list[str] = [settings.frontend_url]
    if request is not None:
        candidates.extend([
            request.headers.get("origin") or "",
            request.headers.get("referer") or "",
        ])
    if db is not None:
        candidates.append(get_setting(db, "identity", "frontend_url", ""))
    for entry in settings.cors_origins or []:
        if entry and entry != "*":
            candidates.append(entry)
    for raw in candidates:
        origin = extract_origin(raw)
        if origin:
            allowed.add(urlsplit(origin).netloc.lower())
    return allowed


def resolve_redirect_url(
    request: Request | None = None,
    *,
    explicit_url: str | None = None,
    default_path: str = "/app",
    db: Session | None = None,
) -> str:
    """Return a safe, environment-accurate frontend callback URL for payment providers."""
    base = resolve_frontend_base_url(request, db=db)
    base_parts = urlsplit(base)
    base_is_remote = (base_parts.hostname or "").lower() not in _LOCAL_HOSTS

    if explicit_url and explicit_url.strip():
        candidate = explicit_url.strip()
        if candidate.startswith("/"):
            return f"{base}{candidate}"

        parts = urlsplit(candidate)
        if parts.scheme.lower() in {"http", "https"} and parts.netloc:
            cand_host = (parts.hostname or "").lower()
            # Never leak localhost/127.0.0.1 defaults when serving a real public origin.
            if base_is_remote and cand_host in _LOCAL_HOSTS:
                return urlunsplit(
                    (base_parts.scheme, base_parts.netloc, parts.path or "/", parts.query, parts.fragment)
                )

            allowed = _allowed_netlocs(request, db)
            cand_netloc = parts.netloc.lower()
            if (
                cand_netloc in allowed
                or (cand_host in _LOCAL_HOSTS and not base_is_remote)
            ):
                return candidate

    normalized_path = default_path if default_path.startswith("/") else f"/{default_path}"
    return f"{base}{normalized_path}"
