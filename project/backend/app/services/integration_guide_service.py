"""Dynamic integration guide generator per organization application & role."""

from __future__ import annotations

from html import escape
from typing import Any, Sequence

from fastapi import Request

from app.core.config import settings
from app.models import Application
from app.models.saas_tenant import Organization


def resolve_api_base_url(request: Request | None = None) -> str:
    """Resolve the public API base URL from incoming request headers or config."""
    if request is not None:
        forwarded_host = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip()
        host = forwarded_host or (request.headers.get("host") or "").strip()
        forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
        scheme = forwarded_proto if forwarded_proto in {"http", "https"} else (request.url.scheme or "https")
        if host and not host.startswith(("testserver", "localhost", "127.0.0.1")):
            return f"{scheme}://{host}".rstrip("/")
        origin = (request.headers.get("origin") or "").strip().rstrip("/")
        if origin and "localhost" not in origin and "127.0.0.1" not in origin:
            return origin
    return (settings.api_base_url or "http://127.0.0.1:8000").rstrip("/")


def build_application_integration_guide(
    org: Organization,
    apps: Sequence[Application],
    *,
    api_base_url: str,
    language: str = "fr",
    role: str = "developer",
    raw_api_key: str | None = None,
) -> dict[str, Any]:
    """Build bilingual Markdown, plain-text, and HTML integration docs for 1..N apps."""
    is_en = (language or "fr").strip().lower().startswith("en")
    role_norm = (role or "developer").strip().lower()
    primary_app = apps[0] if apps else None
    key_placeholder = raw_api_key or "<VOTRE_CLE_API>" if not is_en else (raw_api_key or "<YOUR_API_KEY>")
    if raw_api_key:
        key_note = (
            "Keep this key in an environment variable (`OPEN_ANALYTICS_API_KEY`). Never expose it in client-side browser code."
            if is_en
            else "Conservez cette clé dans une variable d'environnement (`OPEN_ANALYTICS_API_KEY`). Ne l'exposez jamais côté navigateur."
        )
    else:
        key_note = (
            "Ask your workspace administrator for the `X-API-Key` value (or regenerate one in Applications & API keys if authorized)."
            if is_en
            else "Demandez la valeur de la clé `X-API-Key` à votre administrateur (ou régénérez-la dans Applications & clés API si votre rôle l'autorise)."
        )

    app_lines_md = []
    app_lines_html = []
    for a in apps:
        desc = f" — {a.description}" if a.description else ""
        app_lines_md.append(f"- **{a.name}** (`{a.slug}`){desc}")
        app_lines_html.append(
            f"<li><strong>{escape(a.name)}</strong> (<code>{escape(a.slug)}</code>){escape(desc)}</li>"
        )
    if not app_lines_md:
        none_txt = "No application assigned yet" if is_en else "Aucune application assignée pour le moment"
        app_lines_md.append(f"- {none_txt}")
        app_lines_html.append(f"<li>{escape(none_txt)}</li>")

    title = (
        f"Integration Guide — {primary_app.name}"
        if (primary_app and len(apps) == 1 and is_en)
        else (
            f"Guide d'intégration — {primary_app.name}"
            if (primary_app and len(apps) == 1)
            else (f"Integration Guide — {org.name}" if is_en else f"Guide d'intégration — {org.name}")
        )
    )

    if role_norm == "viewer":
        if is_en:
            markdown = f"""# {title}

Organization: **{org.name}** (`{org.slug}`)
Role: **Viewer** (read-only workspace access)

## Assigned Applications
{chr(10).join(app_lines_md)}

## How to Use Your Workspace
1. Sign in to the client portal to inspect analyses, executive summaries, and history filtered to your assigned applications.
2. You can run interactive Quick Tests if allowed by your organization permissions, without modifying production API keys.
"""
        else:
            markdown = f"""# {title}

Organisation : **{org.name}** (`{org.slug}`)
Rôle : **Viewer** (consultation seule)

## Applications assignées
{chr(10).join(app_lines_md)}

## Utilisation de votre espace
1. Connectez-vous au portail client pour consulter les analyses, synthèses IA et historiques filtrés sur vos applications assignées.
2. Selon les permissions définies par votre organisation, vous pouvez consulter les rapports sans exposer ni modifier les clés API de production.
"""
    else:
        if is_en:
            markdown = f"""# {title}

Organization: **{org.name}** (`{org.slug}`)
API Base URL: `{api_base_url}`

## Assigned Applications
{chr(10).join(app_lines_md)}

## 1. Authentication (`X-API-Key`)
Send your application key in the `X-API-Key` HTTP header on server-side requests:
- Header: `X-API-Key: {key_placeholder}`
- {key_note}

## 2. Quick Integration (cURL)
```bash
curl -X POST "{api_base_url}/api/v1/analyze/quick" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: {key_placeholder}" \\
  -d '{{
    "label": "{primary_app.slug if primary_app else "app-sync"}",
    "language": "en",
    "include_ai": true,
    "data": [
      {{"date": "2026-12-01", "revenue": 1240, "orders": 28}},
      {{"date": "2026-12-02", "revenue": 1590, "orders": 34}}
    ]
  }}'
```

## 3. JavaScript / Node.js (`fetch` or SDK)
```javascript
const response = await fetch("{api_base_url}/api/v1/analyze/quick", {{
  method: "POST",
  headers: {{
    "Content-Type": "application/json",
    "X-API-Key": process.env.OPEN_ANALYTICS_API_KEY,
  }},
  body: JSON.stringify({{
    label: "{primary_app.slug if primary_app else "app-sync"}",
    language: "en",
    include_ai: true,
    data: [
      {{ date: "2026-12-01", revenue: 1240, orders: 28 }},
      {{ date: "2026-12-02", revenue: 1590, orders: 34 }},
    ],
  }}),
}});
const report = await response.json();
console.log(report.ai_interpretation?.executive_summary);
```

## 4. Python (`requests`)
```python
import os, requests

resp = requests.post(
    "{api_base_url}/api/v1/analyze/quick",
    headers={{"X-API-Key": os.environ["OPEN_ANALYTICS_API_KEY"]}},
    json={{
        "label": "{primary_app.slug if primary_app else "app-sync"}",
        "language": "en",
        "include_ai": True,
        "data": [
            {{"date": "2026-12-01", "revenue": 1240, "orders": 28}},
            {{"date": "2026-12-02", "revenue": 1590, "orders": 34}},
        ],
    }},
    timeout=30,
)
resp.raise_for_status()
print(resp.json().get("ai_interpretation", {{}}).get("executive_summary"))
```

## 5. Main Endpoints & Status Codes
- `GET {api_base_url}/api/v1/applications/me` — verify application key
- `POST {api_base_url}/api/v1/analyze/quick` — instant JSON analysis + AI insights
- `POST {api_base_url}/api/v1/datasets` & `POST {api_base_url}/api/v1/analyze` — persisted datasets
- `401/403`: invalid/archived key or quota reached · `422`: invalid JSON payload · `429`: rate limit
"""
        else:
            markdown = f"""# {title}

Organisation : **{org.name}** (`{org.slug}`)
URL de base API : `{api_base_url}`

## Applications assignées
{chr(10).join(app_lines_md)}

## 1. Authentification (`X-API-Key`)
Transmettez la clé d'application dans l'en-tête HTTP `X-API-Key` depuis votre backend :
- En-tête : `X-API-Key: {key_placeholder}`
- {key_note}

## 2. Test rapide (cURL)
```bash
curl -X POST "{api_base_url}/api/v1/analyze/quick" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: {key_placeholder}" \\
  -d '{{
    "label": "{primary_app.slug if primary_app else "app-sync"}",
    "language": "fr",
    "include_ai": true,
    "data": [
      {{"date": "2026-12-01", "ventes": 1240, "commandes": 28}},
      {{"date": "2026-12-02", "ventes": 1590, "commandes": 34}}
    ]
  }}'
```

## 3. JavaScript / Node.js
```javascript
const response = await fetch("{api_base_url}/api/v1/analyze/quick", {{
  method: "POST",
  headers: {{
    "Content-Type": "application/json",
    "X-API-Key": process.env.OPEN_ANALYTICS_API_KEY,
  }},
  body: JSON.stringify({{
    label: "{primary_app.slug if primary_app else "app-sync"}",
    language: "fr",
    include_ai: true,
    data: [
      {{ date: "2026-12-01", ventes: 1240, commandes: 28 }},
      {{ date: "2026-12-02", ventes: 1590, commandes: 34 }},
    ],
  }}),
}});
const report = await response.json();
console.log(report.ai_interpretation?.executive_summary);
```

## 4. Python (`requests`)
```python
import os, requests

resp = requests.post(
    "{api_base_url}/api/v1/analyze/quick",
    headers={{"X-API-Key": os.environ["OPEN_ANALYTICS_API_KEY"]}},
    json={{
        "label": "{primary_app.slug if primary_app else "app-sync"}",
        "language": "fr",
        "include_ai": True,
        "data": [
            {{"date": "2026-12-01", "ventes": 1240, "commandes": 28}},
            {{"date": "2026-12-02", "ventes": 1590, "commandes": 34}},
        ],
    }},
    timeout=30,
)
resp.raise_for_status()
print(resp.json().get("ai_interpretation", {{}}).get("executive_summary"))
```

## 5. Endpoints principaux & codes HTTP
- `GET {api_base_url}/api/v1/applications/me` — vérifier la clé de l'application
- `POST {api_base_url}/api/v1/analyze/quick` — analyse instantanée JSON + synthèse IA
- `POST {api_base_url}/api/v1/datasets` & `POST {api_base_url}/api/v1/analyze` — jeux de données persistés
- `401/403` : clé invalide/archivée ou quota atteint · `422` : format JSON invalide · `429` : limite de requêtes/min
"""

    email_curl_sample = (
        f"curl -X POST \"{api_base_url}/api/v1/analyze/quick\" \\\n"
        f"  -H \"Content-Type: application/json\" \\\n"
        f"  -H \"X-API-Key: {key_placeholder}\" \\\n"
        f"  -d '{{\"label\":\"{primary_app.slug if primary_app else 'app'}\",\"language\":\"{'en' if is_en else 'fr'}\",\"data\":[{{\"date\":\"2026-12-01\",\"value\":100}}]}}'"
    )
    guide_html = (
        f"<p><strong>{escape('Assigned applications' if is_en else 'Applications assignées')} :</strong></p>"
        f"<ul>{''.join(app_lines_html)}</ul>"
        + (
            f"<p><strong>URL API :</strong> <code>{escape(api_base_url)}</code></p>"
            f"<p>{escape(key_note)}</p>"
            f"<pre style=\"background:#0f172a;color:#e2e8f0;padding:14px;border-radius:10px;"
            f"font-size:12px;overflow:auto;\">{escape(email_curl_sample)}</pre>"
            if role_norm != "viewer"
            else f"<p>{escape('Sign in to view analyses and history for these applications.' if is_en else 'Connectez-vous pour consulter les analyses et historiques de ces applications.')}</p>"
        )
    )

    return {
        "title": title,
        "api_base_url": api_base_url,
        "role": role_norm,
        "apps": [{"id": a.id, "name": a.name, "slug": a.slug} for a in apps],
        "apps_summary": ", ".join(a.name for a in apps) or ("None" if is_en else "Aucune"),
        "markdown": markdown.strip(),
        "guide_html": guide_html,
        "guide_text": markdown.strip(),
    }
