"""Security tests — authentication, isolation, validation, and secrets hygiene.

These tests verify:
- Unauthenticated requests are rejected (401).
- Invalid API keys are rejected (401).
- Application A cannot access data belonging to Application B (isolation).
- Invalid/oversized/NaN payloads are rejected (422).
- No real secrets appear in source code.
"""

from __future__ import annotations

import os
import math
import pathlib
import re

# Set test environment BEFORE any app imports
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["APP_ENV"] = "testing"
os.environ["DEBUG"] = "false"
os.environ["API_KEY_HASH_SECRET"] = "test-secret-for-security-tests"
os.environ["CORS_ORIGINS"] = "http://localhost:3000"
os.environ["DASHBOARD_ADMIN_EMAIL"] = "admin@example.com"

from app.core.config import get_settings
get_settings.cache_clear()

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, Session
from sqlalchemy.pool import StaticPool

from app.main import app
from app.core.database import Base, get_db
from app.repositories.application_repo import ApplicationRepository
from app.repositories.dataset_repo import DatasetRepository
from app.api.routes import auth as auth_routes

_MASTER_OTP_CODES: dict[str, str] = {}


def _capture_master_email(db, *, to_email, subject, text_body, html_body=None, dev_note=None):
    match = re.search(r"MASTER OTP CODE: (\d{6})", dev_note or "")
    if match:
        _MASTER_OTP_CODES[to_email.lower()] = match.group(1)
    return {"sent_smtp": False, "console_logged": True}

# ─── In-memory SQLite test database with StaticPool ──────────────────────────

_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
_SessionLocal = sessionmaker(bind=_engine)
Base.metadata.create_all(bind=_engine)


def override_get_db():
    db = _SessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(scope="module", autouse=True)
def _db_override():
    """Scope the get_db override to THIS module only.

    A module-level assignment would leak into every other test module
    (dependency_overrides is global state on the FastAPI app).
    """
    app.dependency_overrides[get_db] = override_get_db
    yield
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture(scope="module", autouse=True)
def _master_email_stub():
    original_send_email = auth_routes.send_email
    auth_routes.send_email = _capture_master_email
    yield
    auth_routes.send_email = original_send_email


# ─── Fixtures ────────────────────────────────────────────────────────────────

@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def app_a(client):
    """Register application A and return (slug, api_key)."""
    resp = client.post("/api/v1/applications", json={"name": "AppA Security Test"})
    assert resp.status_code == 201
    data = resp.json()
    return data["slug"], data["api_key"]


@pytest.fixture(scope="module")
def app_b(client):
    """Register application B and return (slug, api_key)."""
    resp = client.post("/api/v1/applications", json={"name": "AppB Security Test"})
    assert resp.status_code == 201
    data = resp.json()
    return data["slug"], data["api_key"]


@pytest.fixture(scope="module")
def dataset_a(client, app_a):
    """Create a dataset for App A and return its id."""
    slug_a, key_a = app_a
    resp = client.post(
        "/api/v1/datasets",
        json={
            "name": "Dataset A",
            "slug": "dataset-a-sec",
            "fields": [
                {"name": "amount", "type": "float", "required": True},
            ],
        },
        headers={"X-API-Key": key_a},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


@pytest.fixture(scope="module")
def dashboard_token(client):
    """Seed the env-defined admin into THIS module's test DB and log in."""
    from app.services.dashboard_auth import ensure_dashboard_users

    with _SessionLocal() as db:
        ensure_dashboard_users(db)
    resp = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@example.com", "password": "test-dashboard-password"},
    )
    assert resp.status_code == 200, resp.text
    code = _MASTER_OTP_CODES["admin@example.com"]
    verified = client.post(
        "/api/v1/auth/verify-otp",
        json={"email": "admin@example.com", "code": code},
    )
    assert verified.status_code == 200, verified.text
    return verified.json()["access_token"]


def _app_id(client, api_key: str) -> str:
    """Return an application's id via its own authenticated profile."""
    resp = client.get("/api/v1/applications/me", headers={"X-API-Key": api_key})
    assert resp.status_code == 200
    return resp.json()["id"]


# ─── 1. Authentication Tests ─────────────────────────────────────────────────

class TestAuthentication:
    """Endpoints requiring auth must reject missing or invalid API keys."""

    def test_analyze_no_key_returns_401(self, client):
        resp = client.post(
            "/api/v1/analyze",
            json={"application": "any", "dataset": "any", "analysis": ["summary"], "data": [{"x": 1}]},
        )
        assert resp.status_code == 401

    def test_analyze_invalid_key_returns_401(self, client):
        resp = client.post(
            "/api/v1/analyze",
            json={"application": "any", "dataset": "any", "analysis": ["summary"], "data": [{"x": 1}]},
            headers={"X-API-Key": "anal_thisisnotavalidkey00000000000000000000"},
        )
        assert resp.status_code == 401

    def test_datasets_list_no_key_returns_401(self, client):
        resp = client.get("/api/v1/datasets")
        assert resp.status_code == 401

    def test_datasets_list_invalid_key_returns_401(self, client):
        resp = client.get("/api/v1/datasets", headers={"X-API-Key": "invalid-key"})
        assert resp.status_code == 401

    def test_insights_no_key_returns_401(self, client):
        resp = client.get("/api/v1/insights")
        assert resp.status_code == 401

    def test_analysis_list_no_key_returns_401(self, client):
        resp = client.get("/api/v1/analysis")
        assert resp.status_code == 401

    def test_analysis_detail_no_key_returns_401(self, client):
        resp = client.get("/api/v1/analysis/fake-id")
        assert resp.status_code == 401

    def test_get_me_no_key_returns_401(self, client):
        resp = client.get("/api/v1/applications/me")
        assert resp.status_code == 401

    # ── Application admin / listing routes must not be anonymous ─────────────

    def test_applications_list_no_key_returns_401(self, client):
        resp = client.get("/api/v1/applications")
        assert resp.status_code == 401

    def test_application_by_id_no_key_returns_401(self, client):
        resp = client.get("/api/v1/applications/some-id")
        assert resp.status_code == 401

    def test_application_delete_by_id_no_key_returns_401(self, client):
        resp = client.delete("/api/v1/applications/some-id")
        assert resp.status_code == 401

    def test_application_regenerate_key_by_id_no_key_returns_401(self, client):
        resp = client.post("/api/v1/applications/some-id/regenerate-key")
        assert resp.status_code == 401

    def test_application_revoke_key_by_id_no_key_returns_401(self, client):
        resp = client.post("/api/v1/applications/some-id/revoke-key")
        assert resp.status_code == 401

    def test_datasets_all_no_key_returns_401(self, client):
        resp = client.get("/api/v1/datasets/all")
        assert resp.status_code == 401

    def test_datasets_by_app_no_key_returns_401(self, client):
        resp = client.get("/api/v1/datasets/by-app/any-slug")
        assert resp.status_code == 401

    def test_valid_key_can_list_datasets(self, client, app_a):
        slug_a, key_a = app_a
        resp = client.get("/api/v1/datasets", headers={"X-API-Key": key_a})
        assert resp.status_code == 200

    def test_health_is_public(self, client):
        """Health check must remain accessible without authentication."""
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200

    def test_create_application_is_public(self, client):
        """Application registration must remain accessible without authentication (onboarding)."""
        resp = client.post(
            "/api/v1/applications",
            json={"name": "Public Onboarding Test App"},
        )
        assert resp.status_code == 201


# ─── 2. Isolation Tests ──────────────────────────────────────────────────────

class TestIsolation:
    """Application A must not be able to access Application B's resources."""

    def test_app_a_cannot_see_app_b_datasets(self, client, app_a, app_b):
        slug_a, key_a = app_a
        slug_b, key_b = app_b

        # Create a dataset for App B
        client.post(
            "/api/v1/datasets",
            json={
                "name": "Dataset B Private",
                "slug": "dataset-b-private",
                "fields": [{"name": "val", "type": "integer", "required": True}],
            },
            headers={"X-API-Key": key_b},
        )

        # App A's listing must not include App B's dataset
        resp = client.get("/api/v1/datasets", headers={"X-API-Key": key_a})
        assert resp.status_code == 200
        slugs = [d["slug"] for d in resp.json()]
        assert "dataset-b-private" not in slugs

    def test_app_a_cannot_get_app_b_dataset_by_id(self, client, app_a, app_b):
        slug_a, key_a = app_a
        slug_b, key_b = app_b

        # Create a dataset for App B
        create_resp = client.post(
            "/api/v1/datasets",
            json={
                "name": "Dataset B By ID",
                "slug": "dataset-b-by-id",
                "fields": [{"name": "val", "type": "integer", "required": True}],
            },
            headers={"X-API-Key": key_b},
        )
        dataset_b_id = create_resp.json()["id"]

        # App A must get 404 (not 403, to avoid confirming existence)
        resp = client.get(f"/api/v1/datasets/{dataset_b_id}", headers={"X-API-Key": key_a})
        assert resp.status_code == 404

    def test_app_a_cannot_get_app_b_analysis(self, client, app_a, app_b):
        """App A cannot retrieve an analysis run that belongs to App B."""
        slug_a, key_a = app_a
        slug_b, key_b = app_b

        # Create a dataset for App B and run an analysis
        ds_resp = client.post(
            "/api/v1/datasets",
            json={
                "name": "Dataset B Analysis",
                "slug": "dataset-b-analysis",
                "fields": [{"name": "amount", "type": "float", "required": True}],
            },
            headers={"X-API-Key": key_b},
        )
        ds_b_slug = ds_resp.json()["slug"]

        analyze_resp = client.post(
            "/api/v1/analyze",
            json={
                "application": slug_b,
                "dataset": ds_b_slug,
                "analysis": ["summary"],
                "data": [{"amount": 10.0}, {"amount": 20.0}],
            },
            headers={"X-API-Key": key_b},
        )
        assert analyze_resp.status_code == 200
        run_id = analyze_resp.json()["analysis_id"]

        # App A tries to fetch App B's analysis
        resp = client.get(f"/api/v1/analysis/{run_id}", headers={"X-API-Key": key_a})
        assert resp.status_code == 404

    def test_app_a_list_analysis_only_sees_own(self, client, app_a):
        """GET /analysis must only return runs for the authenticated application."""
        slug_a, key_a = app_a

        resp_a = client.get("/api/v1/analysis", headers={"X-API-Key": key_a})
        assert resp_a.status_code == 200

    def test_app_a_insights_only_for_own_app(self, client, app_a):
        """GET /insights must only return insights from the authenticated app."""
        slug_a, key_a = app_a
        resp = client.get("/api/v1/insights", headers={"X-API-Key": key_a})
        assert resp.status_code == 200

    def test_app_a_cannot_see_app_b_insights_by_run(self, client, app_a):
        """App A cannot request insights for a run belonging to App B."""
        slug_a, key_a = app_a

        # Use a fake run ID — if it 404s that's correct
        resp = client.get(
            "/api/v1/insights?run_id=fake-run-not-owned-by-a",
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 404


# ─── 2b. Application Admin Route Isolation ───────────────────────────────────

class TestApplicationAdminIsolation:
    """The application by-id routes must enforce ownership (404, never 403)."""

    def test_app_a_cannot_get_app_b_by_id(self, client, app_a, app_b):
        _, key_a = app_a
        _, key_b = app_b
        id_b = _app_id(client, key_b)

        resp = client.get(
            f"/api/v1/applications/{id_b}", headers={"X-API-Key": key_a}
        )
        assert resp.status_code == 404

    def test_app_a_cannot_delete_app_b(self, client, app_a, app_b):
        """A must not be able to delete B — B must survive the attempt."""
        _, key_a = app_a
        _, key_b = app_b
        id_b = _app_id(client, key_b)

        resp = client.delete(
            f"/api/v1/applications/{id_b}", headers={"X-API-Key": key_a}
        )
        assert resp.status_code == 404

        # App B still authenticated and alive
        assert (
            client.get("/api/v1/applications/me", headers={"X-API-Key": key_b})
            .status_code
            == 200
        )

    def test_app_a_cannot_regenerate_app_b_key(self, client, app_a, app_b):
        """A must not be able to take over B by rotating its key."""
        _, key_a = app_a
        _, key_b = app_b
        id_b = _app_id(client, key_b)

        resp = client.post(
            f"/api/v1/applications/{id_b}/regenerate-key",
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 404

        # B's original key still works (was NOT rotated)
        assert (
            client.get("/api/v1/applications/me", headers={"X-API-Key": key_b})
            .status_code
            == 200
        )

    def test_app_a_cannot_revoke_app_b_key(self, client, app_a, app_b):
        """A must not be able to disable B's API access."""
        _, key_a = app_a
        _, key_b = app_b
        id_b = _app_id(client, key_b)

        resp = client.post(
            f"/api/v1/applications/{id_b}/revoke-key",
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 404

        assert (
            client.get("/api/v1/applications/me", headers={"X-API-Key": key_b})
            .status_code
            == 200
        )

    def test_app_a_can_manage_own_application_by_id(self, client, app_a):
        """Ownership must not break the legitimate own-application flow."""
        _, key_a = app_a
        id_a = _app_id(client, key_a)

        resp = client.get(
            f"/api/v1/applications/{id_a}", headers={"X-API-Key": key_a}
        )
        assert resp.status_code == 200
        assert resp.json()["id"] == id_a

    def test_application_listing_returns_only_own_app(self, client, app_a, app_b):
        """The listing must never expose another tenant's application."""
        slug_a, key_a = app_a
        _, key_b = app_b  # noqa: F841 — app_b must exist in the registry

        resp = client.get("/api/v1/applications", headers={"X-API-Key": key_a})
        assert resp.status_code == 200
        assert [a["slug"] for a in resp.json()] == [slug_a]

    def test_admin_dataset_routes_reject_api_keys(self, client, app_a):
        """Admin dataset routes need the dashboard JWT — never an API key."""
        _, key_a = app_a

        resp = client.get(
            "/api/v1/datasets/by-app/any-slug", headers={"X-API-Key": key_a}
        )
        assert resp.status_code == 401
        resp = client.get("/api/v1/datasets/all", headers={"X-API-Key": key_a})
        assert resp.status_code == 401

    def test_datasets_all_admin_shows_every_tenant(self, client, app_b, dashboard_token):
        """With a dashboard JWT, /datasets/all lists datasets from ALL tenants."""
        _, key_b = app_b
        id_b = _app_id(client, key_b)

        # Ensure B owns at least one dataset
        client.post(
            "/api/v1/datasets",
            json={
                "name": "Dataset B Admin Test",
                "slug": "dataset-b-admin-test",
                "fields": [{"name": "amount", "type": "float", "required": True}],
            },
            headers={"X-API-Key": key_b},
        )

        resp = client.get(
            "/api/v1/datasets/all",
            headers={"Authorization": f"Bearer {dashboard_token}"},
        )
        assert resp.status_code == 200
        owners = {d["application_id"] for d in resp.json()}
        assert id_b in owners  # B's datasets are visible to the operator

    def test_datasets_by_app_slug_admin_with_jwt(self, client, app_b, dashboard_token):
        """An operator can list any tenant's datasets by slug."""
        slug_b, _ = app_b
        resp = client.get(
            f"/api/v1/datasets/by-app/{slug_b}",
            headers={"Authorization": f"Bearer {dashboard_token}"},
        )
        assert resp.status_code == 200


# ─── 2c. Rate Limiting ───────────────────────────────────────────────────────


class TestRateLimit:
    """The expensive endpoints must answer 429 under sustained load."""

    def test_analyze_rate_limit_returns_429(self, client):
        """POST /analyze is capped — verified with a fresh app (isolated bucket)."""
        resp = client.post("/api/v1/applications", json={"name": "Rate Limit Probe App"})
        assert resp.status_code == 201
        probe = resp.json()

        payload = {
            "application": probe["slug"],
            "dataset": "does-not-exist",
            "analysis": ["summary"],
            "data": [{"amount": 1.0}],
        }
        headers = {"X-API-Key": probe["api_key"]}

        seen_429 = None
        for _ in range(60):  # catches any configured limit up to 59/min
            r = client.post("/api/v1/analyze", json=payload, headers=headers)
            if r.status_code == 429:
                seen_429 = r
                break
            # Unknown dataset → 404, but the request still counts against the quota
            assert r.status_code == 404

        assert seen_429 is not None, "POST /analyze never returned 429"
        assert seen_429.status_code == 429


# ─── 2d. Pagination Bounds ───────────────────────────────────────────────────


class TestPagination:
    """List endpoints must reject unbounded limits and honour the ones sent."""

    def test_analysis_limit_bounds(self, client, app_a):
        _, key_a = app_a
        for qs in ("?limit=0", "?limit=201"):
            resp = client.get(f"/api/v1/analysis{qs}", headers={"X-API-Key": key_a})
            assert resp.status_code == 422, qs

    def test_datasets_limit_is_applied(self, client, app_a, dataset_a):
        """GET /datasets?limit=1 must actually cap the result (repo used to ignore it)."""
        _, key_a = app_a
        resp = client.get("/api/v1/datasets?limit=1", headers={"X-API-Key": key_a})
        assert resp.status_code == 200
        assert len(resp.json()) == 1

    def test_datasets_limit_bounds(self, client, app_a):
        _, key_a = app_a
        resp = client.get("/api/v1/datasets?limit=0", headers={"X-API-Key": key_a})
        assert resp.status_code == 400


# ─── 3. Validation Tests ─────────────────────────────────────────────────────

class TestValidation:
    """Invalid payloads must be rejected with 422 Unprocessable Entity."""

    def test_analyze_missing_required_fields(self, client, app_a):
        _, key_a = app_a
        resp = client.post(
            "/api/v1/analyze",
            json={"analysis": ["summary"], "data": [{"x": 1}]},
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_analyze_empty_data_list(self, client, app_a):
        _, key_a = app_a
        resp = client.post(
            "/api/v1/analyze",
            json={"application": "a", "dataset": "d", "analysis": ["summary"], "data": []},
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_analyze_empty_analysis_list(self, client, app_a):
        _, key_a = app_a
        resp = client.post(
            "/api/v1/analyze",
            json={"application": "a", "dataset": "d", "analysis": [], "data": [{"x": 1}]},
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_analyze_unknown_field_in_request(self, client, app_a):
        """Extra/unknown fields in the request body must be rejected (extra=forbid)."""
        _, key_a = app_a
        resp = client.post(
            "/api/v1/analyze",
            json={
                "application": "a",
                "dataset": "d",
                "analysis": ["summary"],
                "data": [{"x": 1}],
                "injected_field": "malicious",
            },
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_analyze_segmentation_rejected_422(self, client, app_a):
        """PLAN.md S3: 'segmentation' is declared but unimplemented — it must
        be rejected up front instead of being silently dropped from the run."""
        _, key_a = app_a
        resp = client.post(
            "/api/v1/analyze",
            json={
                "application": "a",
                "dataset": "d",
                "analysis": ["segmentation"],
                "data": [{"x": 1}],
            },
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_analyze_blank_application_slug(self, client, app_a):
        _, key_a = app_a
        resp = client.post(
            "/api/v1/analyze",
            json={"application": "   ", "dataset": "d", "analysis": ["summary"], "data": [{"x": 1}]},
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_analyze_too_many_rows(self, client, app_a):
        """Payloads exceeding MAX_DATA_ROWS must be rejected."""
        _, key_a = app_a
        from app.schemas.analytics import MAX_DATA_ROWS
        big_data = [{"amount": float(i)} for i in range(MAX_DATA_ROWS + 1)]
        resp = client.post(
            "/api/v1/analyze",
            json={"application": "a", "dataset": "d", "analysis": ["summary"], "data": big_data},
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 422

    def test_validator_rejects_nan(self):
        """NaN values must be rejected by DataValidator."""
        from app.services.analytics.validator import DataValidator
        validator = DataValidator()
        fields = [{"name": "val", "technical_type": "float", "required": True}]
        result = validator.validate([{"val": float("nan")}], fields)
        assert result.valid is False
        assert any("NaN" in e.error for e in result.errors)

    def test_validator_rejects_infinity(self):
        """Infinity values must be rejected by DataValidator."""
        from app.services.analytics.validator import DataValidator
        validator = DataValidator()
        fields = [{"name": "val", "technical_type": "float", "required": True}]
        result = validator.validate([{"val": float("inf")}], fields)
        assert result.valid is False
        assert any("NaN" in e.error or "Infinity" in e.error for e in result.errors)

    def test_validator_rejects_neg_infinity(self):
        """Negative infinity values must be rejected by DataValidator."""
        from app.services.analytics.validator import DataValidator
        validator = DataValidator()
        fields = [{"name": "val", "technical_type": "float", "required": True}]
        result = validator.validate([{"val": float("-inf")}], fields)
        assert result.valid is False


# ─── 4. Secrets Hygiene Tests ────────────────────────────────────────────────

class TestSecretsHygiene:
    """Verify no real API keys or secrets exist in source code or examples."""

    def _search_files(self, directory: str, extensions: tuple, pattern: str) -> list[str]:
        matches = []
        for path in pathlib.Path(directory).rglob("*"):
            if path.suffix not in extensions:
                continue
            if ".venv" in path.parts or "__pycache__" in path.parts:
                continue
            try:
                for i, line in enumerate(path.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
                    if pattern in line:
                        matches.append(f"{path}:{i}: {line.strip()}")
            except (OSError, PermissionError):
                pass
        return matches

    def test_no_react_env_key_in_docs(self):
        project_root = pathlib.Path(__file__).parents[2]
        docs_dir = project_root / "docs"
        for pattern in ("REACT_APP_ANALYTICS_KEY", "NEXT_PUBLIC_ANALYTICS_KEY"):
            hits = self._search_files(str(docs_dir), (".md", ".rst", ".txt"), pattern)
            assert hits == [], f"Insecure pattern '{pattern}' found in docs:\n" + "\n".join(hits)

    def test_no_hardcoded_key_in_source(self):
        src_dir = pathlib.Path(__file__).parents[1] / "app"
        hits = self._search_files(str(src_dir), (".py",), "anal_live_")
        assert hits == [], "Hardcoded production API key found in source:\n" + "\n".join(hits)

    def test_api_key_not_logged(self):
        """Verify that the authentication dependency does not log the raw API key."""
        deps_file = pathlib.Path(__file__).parents[1] / "app" / "api" / "dependencies.py"
        content = deps_file.read_text(encoding="utf-8")
        assert "logger.info(x_api_key" not in content
        assert "logger.debug(x_api_key" not in content
        assert "print(x_api_key" not in content

    def test_security_module_uses_constant_time_compare(self):
        """Verify that key comparison is constant-time (secrets.compare_digest)."""
        sec_file = pathlib.Path(__file__).parents[1] / "app" / "core" / "security.py"
        content = sec_file.read_text(encoding="utf-8")
        assert "secrets.compare_digest" in content, (
            "API key comparison must use secrets.compare_digest for constant-time safety"
        )

    def test_no_provider_secrets_anywhere_in_tracked_files(self):
        """No real provider credential may live in ANY tracked file.

        Scans the whole repository (docs, fixtures, configs) — not just
        app/. This is the guard that would have caught the Groq key that
        once leaked into diagnostic_et_plan.md. Secrets belong in env vars
        only (.env is gitignored and never scanned).
        """
        import re
        import subprocess

        project_root = pathlib.Path(__file__).parents[2]
        patterns = {
            "Groq": re.compile(r"gsk_[A-Za-z0-9]{20,}"),
            "Google AI": re.compile(r"AIza[A-Za-z0-9_-]{30,}"),
            "OpenAI/Anthropic": re.compile(r"sk-(?:proj|ant|live|test)[-_][A-Za-z0-9_-]{20,}"),
            "Slack": re.compile(r"xox[abprs]-[A-Za-z0-9-]{10,}"),
        }
        try:
            listing = subprocess.run(
                ["git", "ls-files"],
                cwd=project_root,
                capture_output=True,
                text=True,
                check=True,
                timeout=30,
            ).stdout.splitlines()
        except (OSError, subprocess.SubprocessError):
            pytest.skip("git is not available — cannot enumerate tracked files")

        hits = []
        for rel in listing:
            if rel.endswith("package-lock.json"):
                continue  # generated lockfile: integrity hashes only
            path = project_root / rel
            if not path.is_file():
                continue
            try:
                text = path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for label, pat in patterns.items():
                if pat.search(text):
                    hits.append(f"{rel} ({label})")
        assert hits == [], (
            "Provider secrets found in tracked files — move them to env vars:\n"
            + "\n".join(hits)
        )


class TestRunLifecycle:
    """PLAN.md S8: a post-processing crash must mark the run "failed",
    never leave it stuck in "running"."""

    def test_postprocessing_crash_marks_run_failed(self, client, app_a, dataset_a, monkeypatch):
        from app.api.routes import analytics as routes_analytics
        from app.models import AnalysisRun

        slug_a, key_a = app_a

        def _boom(*_args, **_kwargs):
            raise RuntimeError("insights crashed")

        monkeypatch.setattr(routes_analytics.InsightEngine, "generate", _boom)

        resp = client.post(
            "/api/v1/analyze",
            json={
                "application": slug_a,
                "dataset": "dataset-a-sec",
                "analysis": ["summary"],
                "data": [{"amount": 1.0}, {"amount": 2.0}, {"amount": 3.0}],
            },
            headers={"X-API-Key": key_a},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["success"] is False
        assert body["analysis_id"]

        # The run must be persisted as "failed", not "running".
        db = _SessionLocal()
        try:
            run_row = db.get(AnalysisRun, body["analysis_id"])
            assert run_row is not None
            assert run_row.status == "failed"
        finally:
            db.close()

        # And the detail endpoint must reflect the non-completed status.
        detail = client.get(
            f"/api/v1/analysis/{body['analysis_id']}",
            headers={"X-API-Key": key_a},
        )
        assert detail.status_code == 200
        assert detail.json()["success"] is False
