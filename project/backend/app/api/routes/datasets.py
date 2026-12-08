"""Dataset registry CRUD endpoints — all require API Key authentication."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_application_by_api_key, get_pagination, require_dashboard_user
from app.core.config import settings
from app.core.database import get_db
from app.core.ratelimit import limiter
from app.models import Application, Organization, User
from app.repositories.application_repo import ApplicationRepository
from app.repositories.dataset_repo import DatasetRepository
from app.schemas.dataset import DatasetCreate, DatasetRead, DatasetUpdate
from app.services.quota_service import require_writable_org

router = APIRouter(prefix="/datasets", tags=["datasets"])


@router.post("", response_model=DatasetRead, status_code=status.HTTP_201_CREATED)
@limiter.limit(lambda: f"{settings.datasets_create_per_minute}/minute")
def create_dataset(
    body: DatasetCreate,
    request: Request,
    db: Session = Depends(get_db),
    app: Application = Depends(get_application_by_api_key),
) -> DatasetRead:
    """Register a new dataset for the authenticated application."""
    if app.organization_id:
        org = db.get(Organization, app.organization_id)
        if org:
            require_writable_org(db, org)
    dataset_repo = DatasetRepository(db)
    existing = dataset_repo.get_by_slug(app.id, body.slug)
    if existing:
        raise HTTPException(status_code=409, detail="Dataset with this slug already exists")
    dataset = dataset_repo.create_with_fields(
        application_id=app.id,
        name=body.name,
        slug=body.slug,
        description=body.description,
        fields=body.fields,
    )
    return DatasetRead.model_validate(dataset)


@router.get("", response_model=list[DatasetRead])
def list_datasets(
    pagination: dict = Depends(get_pagination),
    db: Session = Depends(get_db),
    app: Application = Depends(get_application_by_api_key),
) -> list[DatasetRead]:
    """List datasets belonging to the authenticated application only.

    Honours skip/limit (bounded by get_pagination) — /datasets/all and
    /datasets/by-app/{slug} stay unpaginated for the dashboard's own app.
    """
    repo = DatasetRepository(db)
    datasets = repo.list_by_application(
        app.id, skip=pagination["skip"], limit=pagination["limit"]
    )
    return [DatasetRead.model_validate(d) for d in datasets]


@router.get("/all", response_model=list[DatasetRead])
def list_all_datasets_admin(
    db: Session = Depends(get_db),
    user: User = Depends(require_dashboard_user),
) -> list[DatasetRead]:
    """List every tenant's datasets — dashboard login required (admin view).

    Cross-tenant on purpose: this backs the operator dashboard. Tenants
    use GET /datasets (own data only) with their API key.
    """
    repo = DatasetRepository(db)
    datasets = repo.list(limit=500)
    return [DatasetRead.model_validate(d) for d in datasets]


@router.get("/by-app/{app_slug}", response_model=list[DatasetRead])
def list_datasets_by_app_slug(
    app_slug: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_dashboard_user),
) -> list[DatasetRead]:
    """List datasets belonging to any application slug — dashboard login required."""
    app = ApplicationRepository(db).get_by_slug(app_slug)
    if app is None:
        raise HTTPException(status_code=404, detail="Application not found")
    repo = DatasetRepository(db)
    datasets = repo.list_by_application(app.id)
    return [DatasetRead.model_validate(d) for d in datasets]



@router.get("/{dataset_id}", response_model=DatasetRead)
def get_dataset(
    dataset_id: str,
    db: Session = Depends(get_db),
    app: Application = Depends(get_application_by_api_key),
) -> DatasetRead:
    """Retrieve a specific dataset — 404 if not found or not owned by the caller."""
    repo = DatasetRepository(db)
    dataset = repo.get_with_fields(dataset_id)
    # Return 404 (not 403) to avoid confirming existence of another app's dataset.
    if dataset is None or dataset.application_id != app.id:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return DatasetRead.model_validate(dataset)


@router.put("/{dataset_id}", response_model=DatasetRead)
def update_dataset(
    dataset_id: str,
    body: DatasetUpdate,
    db: Session = Depends(get_db),
    app: Application = Depends(get_application_by_api_key),
) -> DatasetRead:
    """Update a dataset owned by the authenticated application."""
    if app.organization_id:
        org = db.get(Organization, app.organization_id)
        if org:
            require_writable_org(db, org)
    repo = DatasetRepository(db)
    dataset = repo.get_with_fields(dataset_id)
    if dataset is None or dataset.application_id != app.id:
        raise HTTPException(status_code=404, detail="Dataset not found")
    update_data = body.model_dump(exclude_unset=True)
    dataset = repo.update(dataset, **update_data)
    return DatasetRead.model_validate(dataset)


@router.delete("/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dataset(
    dataset_id: str,
    db: Session = Depends(get_db),
    app: Application = Depends(get_application_by_api_key),
) -> None:
    """Delete a dataset owned by the authenticated application."""
    if app.organization_id:
        org = db.get(Organization, app.organization_id)
        if org:
            require_writable_org(db, org)
    repo = DatasetRepository(db)
    dataset = repo.get_with_fields(dataset_id)
    if dataset is None or dataset.application_id != app.id:
        raise HTTPException(status_code=404, detail="Dataset not found")
    repo.delete(dataset)
