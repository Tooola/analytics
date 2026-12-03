"""Client and Master in-app notification and browser push APIs."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import require_active_client, require_dashboard_user
from app.core.database import get_db
from app.models import User
from app.models.saas_tenant import AppNotification, Organization, OrgMember, PushSubscription
from app.services.notifications_service import ensure_vapid_keys, validate_push_endpoint

client_router = APIRouter(prefix="/client/notifications", tags=["client-notifications"])
master_router = APIRouter(prefix="/master/notifications", tags=["master-notifications"])


class PushSubscriptionRequest(BaseModel):
    endpoint: str = Field(..., min_length=20, max_length=2048)
    keys: dict[str, str]


def _notification_payload(db: Session, target_type: str, target_id: str) -> dict[str, Any]:
    notifications = (
        db.query(AppNotification)
        .filter(
            AppNotification.target_type == target_type,
            AppNotification.target_id == target_id,
        )
        .order_by(AppNotification.created_at.desc())
        .limit(50)
        .all()
    )
    unread_count = (
        db.query(func.count(AppNotification.id))
        .filter(
            AppNotification.target_type == target_type,
            AppNotification.target_id == target_id,
            AppNotification.read_at.is_(None),
        )
        .scalar()
        or 0
    )
    return {
        "notifications": [
            {
                "id": item.id,
                "category": item.category,
                "title_fr": item.title_fr,
                "title_en": item.title_en,
                "body_fr": item.body_fr,
                "body_en": item.body_en,
                "action_url": item.action_url,
                "read_at": item.read_at.isoformat() if item.read_at else None,
                "created_at": item.created_at.isoformat() if item.created_at else None,
            }
            for item in notifications
        ],
        "unread_count": unread_count,
    }


def _mark_all_read(db: Session, target_type: str, target_id: str) -> int:
    now = datetime.now(timezone.utc)
    count = (
        db.query(AppNotification)
        .filter(
            AppNotification.target_type == target_type,
            AppNotification.target_id == target_id,
            AppNotification.read_at.is_(None),
        )
        .update({"read_at": now}, synchronize_session=False)
    )
    db.commit()
    return count


def _mark_one_read(db: Session, target_type: str, target_id: str, notification_id: str) -> None:
    notification = (
        db.query(AppNotification)
        .filter(
            AppNotification.id == notification_id,
            AppNotification.target_type == target_type,
            AppNotification.target_id == target_id,
        )
        .first()
    )
    if not notification:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    if notification.read_at is None:
        notification.read_at = datetime.now(timezone.utc)
        db.commit()


def _subscribe(
    db: Session,
    *,
    target_type: str,
    target_id: str,
    body: PushSubscriptionRequest,
    request: Request,
) -> dict[str, bool]:
    try:
        endpoint = validate_push_endpoint(body.endpoint)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported browser push endpoint.") from exc
    p256dh = body.keys.get("p256dh", "").strip()
    auth = body.keys.get("auth", "").strip()
    if not p256dh or not auth:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Push subscription keys are missing.")

    row = db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).first()
    if row:
        row.target_type = target_type
        row.target_id = target_id
        row.p256dh = p256dh
        row.auth = auth
        row.user_agent = (request.headers.get("user-agent") or "")[:500] or None
    else:
        row = PushSubscription(
            target_type=target_type,
            target_id=target_id,
            endpoint=endpoint,
            p256dh=p256dh,
            auth=auth,
            user_agent=(request.headers.get("user-agent") or "")[:500] or None,
        )
        db.add(row)
    db.commit()
    return {"subscribed": True}


def _unsubscribe(db: Session, target_type: str, target_id: str, endpoint: str) -> dict[str, bool]:
    row = (
        db.query(PushSubscription)
        .filter(
            PushSubscription.endpoint == endpoint,
            PushSubscription.target_type == target_type,
            PushSubscription.target_id == target_id,
        )
        .first()
    )
    if row:
        db.delete(row)
        db.commit()
    return {"unsubscribed": True}


def _public_key(db: Session) -> dict[str, str]:
    public_key, _, _ = ensure_vapid_keys(db)
    return {"public_key": public_key}


@client_router.get("")
def list_client_notifications(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, _ = deps
    return _notification_payload(db, "client", member.id)


@client_router.post("/{notification_id}/read")
def read_client_notification(
    notification_id: str,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, _ = deps
    _mark_one_read(db, "client", member.id, notification_id)
    return {"read": True}


@client_router.post("/read-all")
def read_all_client_notifications(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    member, _ = deps
    return {"read": _mark_all_read(db, "client", member.id)}


@client_router.get("/push/public-key")
def client_push_public_key(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    return _public_key(db)


@client_router.post("/push/subscription")
def subscribe_client_push(
    body: PushSubscriptionRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, _ = deps
    return _subscribe(db, target_type="client", target_id=member.id, body=body, request=request)


@client_router.delete("/push/subscription")
def unsubscribe_client_push(
    endpoint: str,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, _ = deps
    return _unsubscribe(db, "client", member.id, endpoint)


@master_router.get("")
def list_master_notifications(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return _notification_payload(db, "master", current_user.id)


@master_router.post("/{notification_id}/read")
def read_master_notification(
    notification_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    _mark_one_read(db, "master", current_user.id, notification_id)
    return {"read": True}


@master_router.post("/read-all")
def read_all_master_notifications(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    return {"read": _mark_all_read(db, "master", current_user.id)}


@master_router.get("/push/public-key")
def master_push_public_key(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    return _public_key(db)


@master_router.post("/push/subscription")
def subscribe_master_push(
    body: PushSubscriptionRequest,
    request: Request,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    return _subscribe(db, target_type="master", target_id=current_user.id, body=body, request=request)


@master_router.delete("/push/subscription")
def unsubscribe_master_push(
    endpoint: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    return _unsubscribe(db, "master", current_user.id, endpoint)
