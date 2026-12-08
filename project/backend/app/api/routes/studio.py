"""Client Analysis Studio routes: raw file upload -> JSON -> calculation + AI -> presentation-ready run."""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import require_active_client, require_writable_client
from app.api.routes.analytics import _ai_status, _infer_fields
from app.core.database import get_db
from app.core.logging import get_logger
from app.core.ratelimit import limiter
from app.models import AnalysisRun, Insight, Organization, OrgMember
from app.repositories.analysis_repo import AnalysisRunRepository
from app.services.ai.engine import AIEngine
from app.services.analytics.auto_selector import auto_select_analyses
from app.services.analytics.engine import AnalyticsEngine
from app.services.analytics.grouped import build_grouped, grouped_context_line
from app.services.app_access import get_member_accessible_app_ids
from app.services.audit_service import record_org_audit
from app.services.dashboard_auth import ensure_system_quick_test_entities
from app.services.export.export_quota import consume_export_quota, get_run_export_state
from app.services.export.presentation_builder import (
    build_presentation_payload,
    build_presentation_pdf,
    build_presentation_pptx,
)
from app.services.ingestion.file_parser import MAX_UPLOAD_BYTES, parse_uploaded_file
from app.services.ingestion.tabular_normalizer import normalize_records_list
from app.services.insights.engine import InsightEngine
from app.services.quota_service import check_and_consume_quota, has_org_permission

router = APIRouter(prefix="/client/portal/studio", tags=["client-studio"])
export_router = APIRouter(prefix="/client/portal", tags=["client-export"])
logger = get_logger(__name__)


def _require_studio_perm(db: Session, member: OrgMember, org: Organization, perm_key: str) -> None:
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if not has_org_permission(db, org.id, role_val, perm_key):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permission '{perm_key}' requise pour cette action.",
        )


@router.post("/parse-file")
@limiter.limit("30/minute")
async def parse_studio_file(
    request: Request,
    file: UploadFile = File(...),
    source_index: int | None = Form(default=None),
    exclude_summary_rows: bool = Form(default=True),
    language: str = Form(default="fr"),
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Scan and normalize an uploaded raw file (Excel/CSV/Word/PDF/JSON) without consuming quota."""
    member, org = deps
    _require_studio_perm(db, member, org, "upload_analyze_files")

    raw_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Fichier trop volumineux (maximum 10 Mo).",
        )

    return parse_uploaded_file(
        raw_bytes,
        filename=file.filename or "document.csv",
        source_index=source_index,
        exclude_summary_rows=exclude_summary_rows,
        language=language,
    )


class StudioAnalyzeRequest(BaseModel):
    data: list[dict[str, Any]]
    label: str = Field(default="Analyse Studio", min_length=1, max_length=160)
    business_context: str | None = Field(default=None, max_length=1000)
    source_filename: str | None = Field(default=None, max_length=255)
    source_format: str | None = Field(default=None, max_length=40)
    analysis: list[str] = Field(default_factory=lambda: ["auto"])
    group_by: str | None = Field(default=None, max_length=100)
    include_ai: bool = True
    language: str = Field(default="fr", max_length=5)


@router.post("/analyze")
@limiter.limit("30/minute")
def analyze_studio_dataset(
    body: StudioAnalyzeRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Execute deterministic statistics + AI interpretation on validated Studio JSON data."""
    member, org = deps
    _require_studio_perm(db, member, org, "upload_analyze_files")

    if not body.data:
        raise HTTPException(status_code=422, detail="Aucune donnée chiffrée exploitable à analyser.")
    if len(body.data) > 10_000:
        raise HTTPException(status_code=422, detail="Maximum 10 000 lignes par analyse.")

    normalized = normalize_records_list(body.data, max_rows=10_000)
    clean_data = normalized["records"]
    if not clean_data or normalized["numeric_column_count"] < 1:
        raise HTTPException(
            status_code=422,
            detail="Données chiffrées insuffisantes : au moins une colonne numérique est requise pour lancer l'analyse.",
        )

    check_and_consume_quota(db, org.id, background_tasks)

    field_defs = _infer_fields(clean_data)
    analysis_types = list(body.analysis or ["auto"])
    if "auto" in analysis_types:
        analysis_types = auto_select_analyses(clean_data, field_defs)

    analytics_engine = AnalyticsEngine()
    _, results = analytics_engine.analyze(
        data=clean_data,
        fields=field_defs,
        analysis_types=analysis_types,
        language=body.language,
    )

    if body.group_by:
        try:
            results["grouped"] = build_grouped(clean_data, field_defs, body.group_by)
        except Exception as exc:
            logger.warning("Studio grouped analysis failed (group_by=%s): %s", body.group_by, exc)

    insight_engine = InsightEngine()
    insight_dicts = insight_engine.generate(results, dataset_name=body.label, language=body.language)

    ai_text: str | None = None
    if body.include_ai:
        try:
            ai_engine = AIEngine()
            context = ai_engine.build_context(
                application=body.label,
                dataset=body.source_filename or body.label,
                row_count=len(clean_data),
                analysis_results=results,
                insights=insight_dicts,
            )
            inferred_cols = ", ".join(f["name"] for f in field_defs) if field_defs else "non spécifiées"
            context_parts = [
                f"Analyse Studio ({body.source_format or 'json'} : {body.source_filename or body.label}).",
                f"Colonnes détectées : {inferred_cols}.",
            ]
            if body.business_context and body.business_context.strip():
                context_parts.append(f"Contexte métier fourni par l'équipe : {body.business_context.strip()}.")
            segments_line = grouped_context_line(results.get("grouped"))
            if segments_line:
                context_parts.append(segments_line)

            context = context.model_copy(
                update={
                    "business_context": " ".join(context_parts),
                    "language": "en" if (body.language or "fr").lower().startswith("en") else "fr",
                }
            )
            ai_result = ai_engine.interpret(context)
            ai_text = ai_result.model_dump_json()
        except Exception as exc:
            logger.warning("Studio AI failed: %s", exc)

    sys_app_id, sys_ds_id = ensure_system_quick_test_entities(db)
    run_repo = AnalysisRunRepository(db)
    run = run_repo.create_run(
        application_id=sys_app_id,
        dataset_id=sys_ds_id,
        analysis_types=analysis_types,
        row_count=len(clean_data),
        operator_username=member.full_name,
        organization_id=org.id,
    )
    run_repo.add_insights(run, insight_dicts)
    results_with_meta = dict(results)
    results_with_meta["label"] = body.label
    if body.business_context:
        results_with_meta["business_context"] = body.business_context.strip()
    if body.source_filename:
        results_with_meta["source_filename"] = body.source_filename
    if body.source_format:
        results_with_meta["source_format"] = body.source_format
    results_with_meta["fields_inferred"] = field_defs
    results_with_meta["sample_rows"] = clean_data[:25]
    run_repo.complete_run(run, results_with_meta, ai_interpretation=ai_text)

    record_org_audit(
        db,
        org=org,
        actor=member,
        request=request,
        action="studio.analysis_run",
        resource_type="analysis_run",
        resource_id=run.id,
        summary=f"Analyse Studio exécutée sur « {body.label} » ({len(clean_data)} lignes).",
        details={
            "source_filename": body.source_filename,
            "source_format": body.source_format,
            "row_count": len(clean_data),
        },
    )
    db.commit()

    return {
        "id": run.id,
        "success": True,
        "label": body.label,
        "source_filename": body.source_filename,
        "source_format": body.source_format,
        "row_count": len(clean_data),
        "fields_inferred": field_defs,
        "results": results,
        "insights": insight_dicts,
        "ai_interpretation": ai_text,
        "ai_status": _ai_status(body.include_ai, ai_text),
        "export_state": get_run_export_state(db, org.id, run),
    }


@export_router.get("/analyses/{run_id}/export-state")
def get_analysis_export_state(
    run_id: str,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_studio_perm(db, member, org, "export_presentation")
    run = (
        db.query(AnalysisRun)
        .filter(AnalysisRun.id == run_id, AnalysisRun.organization_id == org.id)
        .first()
    )
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analyse introuvable.")
    return get_run_export_state(db, org.id, run)


@export_router.get("/analyses/{run_id}/export")
def export_analysis_presentation(
    run_id: str,
    request: Request,
    format: str = Query(default="pdf_slides", pattern="^(pdf_slides|pdf_report|pptx)$"),
    theme: str = Query(default="indigo", pattern="^(indigo|emerald|slate)$"),
    source: str = Query(default="studio", pattern="^(studio|history)$"),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> Response:
    """Export any completed analysis run (even in read-only expired mode) as branded PDF or PPTX."""
    member, org = deps
    _require_studio_perm(db, member, org, "export_presentation")

    run = (
        db.query(AnalysisRun)
        .filter(AnalysisRun.id == run_id, AnalysisRun.organization_id == org.id)
        .first()
    )
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analyse introuvable.")

    allowed_ids = get_member_accessible_app_ids(db, member, org)
    if allowed_ids is not None:
        sys_app_id, _ = ensure_system_quick_test_entities(db)
        if run.application_id != sys_app_id and run.application_id not in allowed_ids:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Accès refusé à cette analyse.")

    consume_export_quota(db, org.id, run, format_name=format, source=source)

    insights = db.query(Insight).filter(Insight.analysis_run_id == run.id).all()
    lang = "en" if request.headers.get("accept-language", "fr").lower().startswith("en") else "fr"
    payload = build_presentation_payload(run, org, insights, language=lang)
    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", payload["title"]).strip("-").lower() or "presentation"

    if format == "pptx":
        content = build_presentation_pptx(payload, theme_id=theme)
        media_type = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        filename = f"{safe_slug}.pptx"
    else:
        content = build_presentation_pdf(payload, format_mode=format, theme_id=theme)
        media_type = "application/pdf"
        filename = f"{safe_slug}.pdf"

    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
