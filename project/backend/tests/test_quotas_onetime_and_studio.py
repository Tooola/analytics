"""End-to-end tests for anti-pump daily/weekly quotas, strict expiry read-only lockout,
One-Time Pass resource pricing, multi-format Studio ingestion (Excel/CSV/Word/JSON +
3-level classifier), and branded PDF / PowerPoint (.pptx) exports."""

from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

import docx
import openpyxl
import pytest
from fastapi.testclient import TestClient
from pptx import Presentation
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.security import create_client_token
from app.main import app
from app.models.saas_master import Plan
from app.models.saas_tenant import (
    AppNotification,
    Organization,
    OrgMember,
    OrgMemberRole,
    OrgStatus,
)
from app.services.platform_config import set_setting
from app.services.seed_service import seed_all

_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
_SessionLocal = sessionmaker(bind=_engine, expire_on_commit=False)


@pytest.fixture
def client():
    Base.metadata.drop_all(bind=_engine)
    Base.metadata.create_all(bind=_engine)

    def override_get_db():
        db = _SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with _SessionLocal() as db:
        seed_all(db)
        set_setting(db, "payment", "sandbox_checkout_enabled", "true")

    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(get_db, None)


def _create_org_and_token(
    *,
    role: OrgMemberRole = OrgMemberRole.owner,
    plan_slug: str = "starter",
    billing_cycle: str = "monthly",
    max_requests: int = 500,
    max_requests_per_day: int = -1,
    max_requests_per_week: int = -1,
    sub_valid_until: datetime | None = None,
    slug_suffix: str = "1",
):
    with _SessionLocal() as db:
        plan = db.query(Plan).filter(Plan.slug == plan_slug).one()
        org = Organization(
            name=f"Org {slug_suffix}",
            slug=f"org-{slug_suffix}",
            country="BJ",
            currency="XOF",
            plan_id=plan.id,
            billing_cycle=billing_cycle,
            status=OrgStatus.active,
            onboarding_completed=True,
            onboarding_step=5,
            max_requests=max_requests,
            max_requests_per_day=max_requests_per_day,
            max_requests_per_week=max_requests_per_week,
            max_apps=plan.max_apps,
            max_members=plan.max_members,
            history_days=plan.history_days,
            sub_valid_until=sub_valid_until,
            requests_this_month=0,
            billing_month=datetime.now(timezone.utc).strftime("%Y-%m"),
        )
        db.add(org)
        db.flush()
        member = OrgMember(
            org_id=org.id,
            first_name="Ada",
            last_name="Lovelace",
            full_name="Ada Lovelace",
            email=f"member-{slug_suffix}@example.com",
            password_hash="not-used",
            role=role,
            email_verified=True,
            is_active=True,
        )
        db.add(member)
        db.commit()
        token, _ = create_client_token(
            member.id,
            org.id,
            member.email,
            member.role.value,
            email_verified=True,
            onboarding_completed=True,
        )
        return org.id, member.id, {"Authorization": f"Bearer {token}"}


def test_daily_and_weekly_anti_pump_quotas(client):
    org_id, _, headers = _create_org_and_token(
        max_requests=100,
        max_requests_per_day=2,
        max_requests_per_week=3,
        slug_suffix="antipump",
    )
    payload = {"data": [{"mois": "Jan", "ca": 100}, {"mois": "Feb", "ca": 150}], "analysis": ["summary"], "include_ai": False}

    assert client.post("/api/v1/analyze/quick", headers=headers, json=payload).status_code == 200
    assert client.post("/api/v1/analyze/quick", headers=headers, json=payload).status_code == 200

    blocked_day = client.post("/api/v1/analyze/quick", headers=headers, json=payload)
    assert blocked_day.status_code == 429
    assert "journalier" in blocked_day.json()["detail"].lower()

    # Simulate next day in same ISO week -> daily counter resets, weekly hits 3 then blocks
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        org.quota_day = yesterday
        db.commit()

    assert client.post("/api/v1/analyze/quick", headers=headers, json=payload).status_code == 200
    blocked_week = client.post("/api/v1/analyze/quick", headers=headers, json=payload)
    assert blocked_week.status_code == 429
    assert "hebdomadaire" in blocked_week.json()["detail"].lower()


def test_expired_onetime_locks_writes_and_preserves_readonly_history_and_export(client):
    org_id, _, headers = _create_org_and_token(
        billing_cycle="one_time",
        sub_valid_until=datetime.now(timezone.utc) + timedelta(days=5),
        slug_suffix="expiry",
    )

    # Active period within 7 days triggers pre-expiry warning notification once
    me_soon = client.get("/api/v1/client/auth/me", headers=headers)
    assert me_soon.status_code == 200
    assert me_soon.json()["org"]["days_remaining"] == 5
    assert me_soon.json()["org"]["is_read_only"] is False

    # Create a completed Studio analysis while active
    run_res = client.post(
        "/api/v1/client/portal/studio/analyze",
        headers=headers,
        json={
            "label": "Audit Q4",
            "data": [{"mois": "Jan", "ventes": 1000}, {"mois": "Feb", "ventes": 1400}, {"mois": "Mar", "ventes": 1750}],
            "include_ai": True,
            "language": "fr",
        },
    )
    assert run_res.status_code == 200, run_res.text
    run_id = run_res.json()["id"]

    # Expire the organization's period
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        org.sub_valid_until = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    me_expired = client.get("/api/v1/client/auth/me", headers=headers)
    assert me_expired.status_code == 200
    assert me_expired.json()["org"]["status"] == "expired"
    assert me_expired.json()["org"]["is_read_only"] is True

    # Active write/consumption endpoints are locked (HTTP 402)
    assert client.post("/api/v1/client/portal/apps", headers=headers, json={"name": "Blocked App"}).status_code == 402
    assert client.post(
        "/api/v1/client/portal/studio/analyze",
        headers=headers,
        json={"label": "Blocked", "data": [{"x": 1}, {"x": 2}], "include_ai": False},
    ).status_code == 402

    # Read-only consultation & existing exports remain accessible (HTTP 200)
    assert client.get("/api/v1/client/portal/history", headers=headers).status_code == 200
    assert client.get(f"/api/v1/client/portal/history/{run_id}", headers=headers).status_code == 200
    pdf_export = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pdf_slides&theme=indigo",
        headers=headers,
    )
    assert pdf_export.status_code == 200
    assert pdf_export.content.startswith(b"%PDF-")

    with _SessionLocal() as db:
        cats = {n.category for n in db.query(AppNotification).filter(AppNotification.org_id == org_id).all()}
        assert {"subscription_expiring_soon", "subscription_expired"}.issubset(cats)


def test_onetime_quote_scales_with_allocated_resources_and_activates_pass(client):
    base_quote = client.post(
        "/api/v1/public/onetime-quote",
        json={"plan_slug": "starter", "currency": "USD", "duration_days": 30},
    )
    assert base_quote.status_code == 200, base_quote.text
    q_base = base_quote.json()
    assert q_base["discount_percent"] > 0
    assert q_base["gross_usd"] > q_base["net_usd"]

    scaled_quote = client.post(
        "/api/v1/public/onetime-quote",
        json={
            "plan_slug": "starter",
            "currency": "USD",
            "duration_days": 60,
            "extra_requests": 1000,
            "extra_apps": 2,
            "extra_members": 4,
        },
    )
    assert scaled_quote.status_code == 200
    q_scaled = scaled_quote.json()
    assert q_scaled["net_usd"] > q_base["net_usd"]
    assert q_scaled["allocated_limits"]["max_requests"] == q_base["allocated_limits"]["max_requests"] + 1000
    assert q_scaled["allocated_limits"]["max_apps"] == q_base["allocated_limits"]["max_apps"] + 2

    org_id, _, headers = _create_org_and_token(slug_suffix="ot-buy")
    res = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "one_time",
            "provider": "sandbox",
            "duration_days": 45,
            "extra_requests": 500,
            "extra_apps": 1,
        },
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["org"]["billing_cycle"] == "one_time"
    assert data["org"]["max_requests"] == q_base["allocated_limits"]["max_requests"] + 500
    assert data["org"]["max_apps"] == q_base["allocated_limits"]["max_apps"] + 1
    assert data["org"]["days_remaining"] >= 44


def test_studio_upload_parsers_and_3_level_classifier_plus_pptx_export(client):
    org_id, _, headers = _create_org_and_token(slug_suffix="studio")

    # 1. Dirty CSV (semicolon, currency text, Total row)
    csv_bytes = (
        "Mois;Chiffre d'affaires;Marge %\n"
        "Janvier;1 250,50 FCFA;18,5%\n"
        "Février;1 500,00 FCFA;21,0%\n"
        "Mars;1 890,25 FCFA;22,4%\n"
        "Total;4 640,75 FCFA;20,6%\n"
    ).encode("utf-8")
    csv_res = client.post(
        "/api/v1/client/portal/studio/parse-file",
        headers=headers,
        files={"file": ("ventes.csv", csv_bytes, "text/csv")},
    )
    assert csv_res.status_code == 200, csv_res.text
    csv_data = csv_res.json()
    assert csv_data["parse_status"] == "ready"
    assert csv_data["total_rows"] == 3
    assert csv_data["rows"][0]["Chiffre d'affaires"] == 1250.5
    assert csv_data["rows"][2]["Marge %"] == 22.4

    # 2. Messy multi-row Excel (.xlsx)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Revenus"
    ws.append(["RAPPORT CONFIDENTIEL"])
    ws.append([])
    ws.append(["Produit", "Ventes USD", "Unités"])
    ws.append(["Alpha", "$1,200.00", 12])
    ws.append(["Beta", "$2,400.50", 24])
    ws.append(["Total", "$3,600.50", 36])
    xlsx_buf = io.BytesIO()
    wb.save(xlsx_buf)
    xlsx_res = client.post(
        "/api/v1/client/portal/studio/parse-file",
        headers=headers,
        files={"file": ("revenus.xlsx", xlsx_buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert xlsx_res.status_code == 200, xlsx_res.text
    assert xlsx_res.json()["parse_status"] == "ready"
    assert xlsx_res.json()["total_rows"] == 2

    # 3a. Word (.docx) with pure text (0 numbers) -> not_applicable
    doc_text = docx.Document()
    doc_text.add_paragraph("Ceci est un compte rendu rédigé uniquement en prose sans aucune valeur chiffrée.")
    buf_text = io.BytesIO()
    doc_text.save(buf_text)
    res_na = client.post(
        "/api/v1/client/portal/studio/parse-file",
        headers=headers,
        files={"file": ("note.docx", buf_text.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert res_na.status_code == 200
    assert res_na.json()["parse_status"] == "not_applicable"
    assert res_na.json()["numeric_tokens_found"] == 0

    # 3b. Word (.docx) with a few scattered numbers in prose -> insufficient_numeric_data
    doc_partial = docx.Document()
    doc_partial.add_paragraph("Réunion du trimestre avec 3 intervenants et un objectif de croissance de 15 pour cent.")
    buf_partial = io.BytesIO()
    doc_partial.save(buf_partial)
    res_ins = client.post(
        "/api/v1/client/portal/studio/parse-file",
        headers=headers,
        files={"file": ("memo.docx", buf_partial.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert res_ins.status_code == 200
    assert res_ins.json()["parse_status"] == "insufficient_numeric_data"
    assert res_ins.json()["numeric_tokens_found"] >= 2

    # 3c. Word (.docx) with a real numeric table -> ready -> analyze -> export PPTX & PDF A4
    doc_tbl = docx.Document()
    tbl = doc_tbl.add_table(rows=4, cols=3)
    headers_row = ["Région", "CA", "Clients"]
    rows_vals = [["Nord", "12000", "40"], ["Sud", "18500", "55"], ["Ouest", "22000", "68"]]
    for j, h in enumerate(headers_row):
        tbl.cell(0, j).text = h
    for i, r in enumerate(rows_vals, start=1):
        for j, v in enumerate(r):
            tbl.cell(i, j).text = v
    buf_tbl = io.BytesIO()
    doc_tbl.save(buf_tbl)
    res_tbl = client.post(
        "/api/v1/client/portal/studio/parse-file",
        headers=headers,
        files={"file": ("regions.docx", buf_tbl.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert res_tbl.status_code == 200
    assert res_tbl.json()["parse_status"] == "ready"
    assert res_tbl.json()["total_rows"] == 3

    analyzed = client.post(
        "/api/v1/client/portal/studio/analyze",
        headers=headers,
        json={
            "label": "Performance Régionale",
            "data": res_tbl.json()["rows"],
            "source_filename": "regions.docx",
            "source_format": "word",
            "business_context": "Comparatif ventes régionales",
            "include_ai": True,
        },
    )
    assert analyzed.status_code == 200, analyzed.text
    run_id = analyzed.json()["id"]

    pptx_res = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pptx&theme=emerald",
        headers=headers,
    )
    assert pptx_res.status_code == 200
    prs = Presentation(io.BytesIO(pptx_res.content))
    assert len(prs.slides) == 5

    pdf_a4 = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pdf_report&theme=slate&source=history",
        headers=headers,
    )
    assert pdf_a4.status_code == 200
    assert pdf_a4.content.startswith(b"%PDF-")

    # Cross-org isolation on export -> 404
    _, _, other_headers = _create_org_and_token(slug_suffix="other")
    assert client.get(f"/api/v1/client/portal/analyses/{run_id}/export", headers=other_headers).status_code == 404


def test_rbac_gates_studio_upload_and_export(client):
    with _SessionLocal() as db:
        starter = db.query(Plan).filter(Plan.slug == "starter").one()
        org = Organization(
            name="RBAC Studio Org",
            slug="rbac-studio-org",
            country="BJ",
            currency="XOF",
            plan_id=starter.id,
            billing_cycle="monthly",
            status=OrgStatus.active,
            onboarding_completed=True,
            onboarding_step=5,
            max_requests=500,
            max_apps=3,
            max_members=5,
            history_days=90,
        )
        db.add(org)
        db.flush()
        dev = OrgMember(
            org_id=org.id,
            first_name="Dev",
            last_name="User",
            full_name="Dev User",
            email="dev-studio@example.com",
            password_hash="not-used",
            role=OrgMemberRole.developer,
            email_verified=True,
            is_active=True,
        )
        db.add(dev)
        db.commit()
        dev_token, _ = create_client_token(
            dev.id, org.id, dev.email, dev.role.value, email_verified=True, onboarding_completed=True
        )
        dev_headers = {"Authorization": f"Bearer {dev_token}"}

    denied = client.post(
        "/api/v1/client/portal/studio/analyze",
        headers=dev_headers,
        json={"label": "Test", "data": [{"a": 1}, {"a": 2}], "include_ai": False},
    )
    assert denied.status_code == 403


def test_export_branding_quotas_and_extra_exports_addon(client):
    org_id, _, headers = _create_org_and_token(slug_suffix="fayola-brand")

    analyzed = client.post(
        "/api/v1/client/portal/studio/analyze",
        headers=headers,
        json={
            "label": "Bilan Commercial Q4",
            "data": [
                {"Mois": "Jan", "Ventes": 1200, "Marge": 240},
                {"Mois": "Fev", "Ventes": 1500, "Marge": 310},
                {"Mois": "Mar", "Ventes": 1800, "Marge": 390},
            ],
            "include_ai": False,
        },
    )
    assert analyzed.status_code == 200, analyzed.text
    body = analyzed.json()
    run_id = body["id"]
    assert body["export_state"]["studio_used"] == 0
    assert body["export_state"]["can_export_studio"] is True

    # 1. Studio allows 1 free download across all formats; check branding on PPTX
    first_studio = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pptx&theme=indigo&source=studio",
        headers=headers,
    )
    assert first_studio.status_code == 200
    prs = Presentation(io.BytesIO(first_studio.content))
    assert len(prs.slides) == 5

    slide_texts = [
        "\n".join(shape.text for shape in slide.shapes if getattr(shape, "has_text_frame", False))
        for slide in prs.slides
    ]
    all_pptx_text = "\n".join(slide_texts)
    assert "fayola" not in all_pptx_text.lower()
    assert "ITTIQ" not in slide_texts[0]
    assert "Powered by ITTIQ" in slide_texts[1]

    # 2nd Studio download is blocked with 402 (even with a different format)
    second_studio = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pdf_slides&theme=indigo&source=studio",
        headers=headers,
    )
    assert second_studio.status_code == 402

    # 2. History detail exposes export_state and allows 1 free download per format
    detail = client.get(f"/api/v1/client/portal/history/{run_id}", headers=headers)
    assert detail.status_code == 200
    assert detail.json()["export_state"]["can_export_studio"] is False

    for fmt in ("pdf_slides", "pptx", "pdf_report"):
        ok_res = client.get(
            f"/api/v1/client/portal/analyses/{run_id}/export?format={fmt}&source=history",
            headers=headers,
        )
        assert ok_res.status_code == 200, f"Expected first history download for {fmt} to succeed"

    # Re-downloading any already-used format in History returns 402
    repeat_hist = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pdf_slides&source=history",
        headers=headers,
    )
    assert repeat_hist.status_code == 402

    # 3. Purchasing an extraExports add-on pack via bundle items grants 10 credits & unlocks downloads
    addons_list = client.get("/api/v1/client/portal/addons", headers=headers)
    assert addons_list.status_code == 200
    assert any(item["feature"] == "extraExports" for item in addons_list.json()["catalog"])

    purchase = client.post(
        "/api/v1/client/portal/addons/purchase",
        headers=headers,
        json={
            "items": [{"feature": "extraExports", "packs": 1}],
            "validity_days": 30,
            "provider": "sandbox",
        },
    )
    assert purchase.status_code == 200, purchase.text
    assert purchase.json()["purchased"] is True
    assert purchase.json()["org"]["extra_export_credits"] == 10

    unlocked = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export?format=pdf_slides&source=history",
        headers=headers,
    )
    assert unlocked.status_code == 200

    state_after = client.get(
        f"/api/v1/client/portal/analyses/{run_id}/export-state",
        headers=headers,
    )
    assert state_after.status_code == 200
    assert state_after.json()["extra_export_credits"] == 9


def test_onetime_active_pass_blocks_double_pay_and_bills_delta_extension(client):
    org_id, _, headers = _create_org_and_token(slug_suffix="ot-ext")

    # 1. Buy an initial 14-day Starter One-Time Pass
    first = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "one_time",
            "provider": "sandbox",
            "duration_days": 14,
        },
    )
    assert first.status_code == 200, first.text
    first_org = first.json()["org"]
    assert first_org["active_one_time_duration_days"] == 14
    first_end = datetime.fromisoformat(first_org["sub_valid_until"])

    # 2. Quoting the same 14d (or shorter 7d) on active Starter pass -> blocked & 0 amount
    q_same = client.post(
        "/api/v1/client/portal/subscription/onetime-quote",
        headers=headers,
        json={"plan_slug": "starter", "duration_days": 14},
    )
    assert q_same.status_code == 200
    assert q_same.json()["action_blocked"] is True
    assert q_same.json()["billable_days"] == 0
    assert q_same.json()["net_amount"] == 0

    q_shorter = client.post(
        "/api/v1/client/portal/subscription/onetime-quote",
        headers=headers,
        json={"plan_slug": "starter", "duration_days": 7},
    )
    assert q_shorter.status_code == 200
    assert q_shorter.json()["action_blocked"] is True

    # Direct double-payment attempt on active pass <= 14d -> rejected 400
    double_pay = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "one_time",
            "provider": "sandbox",
            "duration_days": 14,
        },
    )
    assert double_pay.status_code == 400

    # 3. Selecting 30 days on active 14d pass bills ONLY the 16-day delta & extends expiry by 16d
    q_full_16 = client.post(
        "/api/v1/public/onetime-quote",
        json={"plan_slug": "starter", "currency": "XOF", "duration_days": 16},
    )
    assert q_full_16.status_code == 200
    expected_delta_xof = q_full_16.json()["net_amount"]

    q_ext = client.post(
        "/api/v1/client/portal/subscription/onetime-quote",
        headers=headers,
        json={"plan_slug": "starter", "duration_days": 30},
    )
    assert q_ext.status_code == 200
    ext_data = q_ext.json()
    assert ext_data["action_blocked"] is False
    assert ext_data["is_active_pass_plan"] is True
    assert ext_data["billable_days"] == 16
    assert ext_data["target_duration_days"] == 30
    assert ext_data["net_amount"] == expected_delta_xof

    ext_pay = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "one_time",
            "provider": "sandbox",
            "duration_days": 30,
        },
    )
    assert ext_pay.status_code == 200, ext_pay.text
    ext_org = ext_pay.json()["org"]
    assert ext_org["active_one_time_duration_days"] == 30
    ext_end = datetime.fromisoformat(ext_org["sub_valid_until"])
    delta_added = (ext_end - first_end).total_seconds() / 86400
    assert 15.9 <= delta_added <= 16.1

    # 4. Switching to a higher plan (Enterprise) is never blocked and activates cleanly
    q_ent = client.post(
        "/api/v1/client/portal/subscription/onetime-quote",
        headers=headers,
        json={"plan_slug": "enterprise", "duration_days": 30},
    )
    assert q_ent.status_code == 200
    assert q_ent.json()["action_blocked"] is False
    assert q_ent.json()["billable_days"] == 30

    upgrade_pay = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={
            "plan_slug": "enterprise",
            "billing_cycle": "one_time",
            "provider": "sandbox",
            "duration_days": 30,
        },
    )
    assert upgrade_pay.status_code == 200
    assert upgrade_pay.json()["org"]["plan_slug"] == "enterprise"
    assert upgrade_pay.json()["org"]["active_one_time_duration_days"] == 30
