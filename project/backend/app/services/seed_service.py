"""Idempotent SaaS catalogue & configuration seed service.

Seeds:
  1. Currency exchange rates (base = 1 USD)
  2. Public plans + internal VIP/custom plan:
       - Free:       50 req/month ($0)
       - Starter:   500 req/month ($29/mo, $24/mo yearly)
       - Enterprise: 1000 req/month ($99/mo, $82/mo yearly) [x2 bond]
       - Custom VIP: unlimited (back-office only)
  3. Add-on catalog
  4. Default CMS content for Landing Page
"""

from __future__ import annotations

import json

from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.models.saas_master import AddonCatalog, CmsContent, CurrencyRate, Plan, PlanTier

logger = get_logger("seed_service")

DEFAULT_CURRENCIES = [
    {"code": "USD", "symbol": "$", "name_fr": "Dollar US", "name_en": "US Dollar", "rate_from_usd": 1.0, "decimals": 2},
    {"code": "EUR", "symbol": "€", "name_fr": "Euro", "name_en": "Euro", "rate_from_usd": 0.92, "decimals": 2},
    {"code": "XOF", "symbol": "FCFA", "name_fr": "Franc CFA (UEMOA)", "name_en": "West African CFA Franc", "rate_from_usd": 605.0, "decimals": 0},
    {"code": "XAF", "symbol": "FCFA", "name_fr": "Franc CFA (CEMAC)", "name_en": "Central African CFA Franc", "rate_from_usd": 605.0, "decimals": 0},
    {"code": "NGN", "symbol": "₦", "name_fr": "Naira Nigérian", "name_en": "Nigerian Naira", "rate_from_usd": 1650.0, "decimals": 0},
    {"code": "GHS", "symbol": "₵", "name_fr": "Cedi Ghanéen", "name_en": "Ghanaian Cedi", "rate_from_usd": 15.5, "decimals": 2},
    {"code": "KES", "symbol": "KSh", "name_fr": "Shilling Kényan", "name_en": "Kenyan Shilling", "rate_from_usd": 129.0, "decimals": 0},
    {"code": "MAD", "symbol": "DH", "name_fr": "Dirham Marocain", "name_en": "Moroccan Dirham", "rate_from_usd": 10.0, "decimals": 2},
    {"code": "ZAR", "symbol": "R", "name_fr": "Rand Sud-Africain", "name_en": "South African Rand", "rate_from_usd": 18.2, "decimals": 2},
    {"code": "GBP", "symbol": "£", "name_fr": "Livre Sterling", "name_en": "British Pound", "rate_from_usd": 0.79, "decimals": 2},
    {"code": "CAD", "symbol": "CA$", "name_fr": "Dollar Canadien", "name_en": "Canadian Dollar", "rate_from_usd": 1.38, "decimals": 2},
]

DEFAULT_PLANS = [
    {
        "slug": "free",
        "name_fr": "Gratuit / Découverte",
        "name_en": "Free / Trial",
        "description_fr": "Pour tester le moteur et prototyper sans engagement",
        "description_en": "To test the engine and prototype risk-free",
        "tier": PlanTier.free,
        "monthly_price_usd": 0.0,
        "yearly_price_usd": 0.0,
        "base_currency": "USD",
        "max_requests": 50,
        "max_requests_per_day": 10,
        "max_requests_per_week": 25,
        "max_apps": 1,
        "max_members": 1,
        "history_days": 7,
        "trial_days": 14,
        "one_time_enabled": False,
        "one_time_discount_percent": 0.0,
        "one_time_duration_days": 14,
        "ai_enabled": True,
        "ai_priority": False,
        "support_level": "community",
        "features_json": json.dumps(["quick_test", "statistical_engine", "ai_insights"]),
        "addon_prices_json": json.dumps({}),
        "is_free": True,
        "is_custom": False,
        "is_public": True,
        "is_featured": False,
        "is_active": True,
        "display_order": 1,
    },
    {
        "slug": "starter",
        "name_fr": "Starter PME",
        "name_en": "Starter SMB",
        "description_fr": "Idéal pour les PME, startups et applications en croissance",
        "description_en": "Ideal for SMBs, startups and growing apps",
        "tier": PlanTier.starter,
        "monthly_price_usd": 29.0,
        "yearly_price_usd": 24.0,
        "base_currency": "USD",
        "max_requests": 500,
        "max_requests_per_day": 30,
        "max_requests_per_week": 150,
        "max_apps": 3,
        "max_members": 5,
        "history_days": 90,
        "trial_days": 0,
        "one_time_enabled": True,
        "one_time_discount_percent": 25.0,
        "one_time_duration_days": 30,
        "ai_enabled": True,
        "ai_priority": False,
        "support_level": "email",
        "features_json": json.dumps(["quick_test", "statistical_engine", "ai_insights", "period_comparison", "sdk_access"]),
        "addon_prices_json": json.dumps({"extraRequests": 4.0, "extraApps": 5.0, "extraMembers": 5.0}),
        "is_free": False,
        "is_custom": False,
        "is_public": True,
        "is_featured": True,
        "is_active": True,
        "display_order": 2,
    },
    {
        "slug": "enterprise",
        "name_fr": "Entreprise",
        "name_en": "Enterprise",
        "description_fr": "Pour les plateformes SaaS et organisations à fort volume",
        "description_en": "For SaaS platforms and established organizations",
        "tier": PlanTier.enterprise,
        "monthly_price_usd": 99.0,
        "yearly_price_usd": 82.0,
        "base_currency": "USD",
        "max_requests": 1000,
        "max_requests_per_day": 80,
        "max_requests_per_week": 400,
        "max_apps": 10,
        "max_members": 20,
        "history_days": 365,
        "trial_days": 0,
        "one_time_enabled": True,
        "one_time_discount_percent": 30.0,
        "one_time_duration_days": 30,
        "ai_enabled": True,
        "ai_priority": True,
        "support_level": "chat_dedicated",
        "features_json": json.dumps(["quick_test", "statistical_engine", "ai_insights", "period_comparison", "sdk_access", "causality_engine", "ai_priority"]),
        "addon_prices_json": json.dumps({"extraRequests": 3.0, "extraApps": 4.0, "extraMembers": 4.0}),
        "is_free": False,
        "is_custom": False,
        "is_public": True,
        "is_featured": False,
        "is_active": True,
        "display_order": 3,
    },
    {
        "slug": "custom",
        "name_fr": "VIP / Sur-Mesure",
        "name_en": "VIP / Custom",
        "description_fr": "Déploiement dédié & volumes illimités gérés par ITTIQ",
        "description_en": "Dedicated deployment & unlimited volumes managed by ITTIQ",
        "tier": PlanTier.custom,
        "monthly_price_usd": 0.0,
        "yearly_price_usd": 0.0,
        "base_currency": "USD",
        "max_requests": -1,
        "max_requests_per_day": -1,
        "max_requests_per_week": -1,
        "max_apps": -1,
        "max_members": -1,
        "history_days": -1,
        "trial_days": 0,
        "one_time_enabled": False,
        "one_time_discount_percent": 0.0,
        "one_time_duration_days": 30,
        "ai_enabled": True,
        "ai_priority": True,
        "support_level": "account_manager",
        "features_json": json.dumps(["all_features", "on_premise", "sla_99_9"]),
        "addon_prices_json": json.dumps({}),
        "is_free": False,
        "is_custom": True,
        "is_public": False,
        "is_featured": False,
        "is_active": True,
        "display_order": 4,
    },
]

DEFAULT_ADDONS = [
    {
        "feature": "extraRequests",
        "label_fr": "+500 analyses / mois",
        "label_en": "+500 analyses / month",
        "unit_fr": "par pack de 500 requêtes",
        "unit_en": "per 500 requests pack",
        "unit_quantity": 500,
        "default_price_usd": 4.0,
        "icon_lucide": "Zap",
        "available_plans_json": json.dumps(["starter", "enterprise"]),
    },
    {
        "feature": "extraApps",
        "label_fr": "+1 Application connectée",
        "label_en": "+1 Connected Application",
        "unit_fr": "par application",
        "unit_en": "per application",
        "unit_quantity": 1,
        "default_price_usd": 5.0,
        "icon_lucide": "Layers",
        "available_plans_json": json.dumps(["starter", "enterprise"]),
    },
    {
        "feature": "extraMembers",
        "label_fr": "+2 Collaborateurs",
        "label_en": "+2 Team Members",
        "unit_fr": "par pack de 2 membres",
        "unit_en": "per 2 members pack",
        "unit_quantity": 2,
        "default_price_usd": 5.0,
        "icon_lucide": "Users",
        "available_plans_json": json.dumps(["starter", "enterprise"]),
    },
    {
        "feature": "extendedHistory",
        "label_fr": "+90 jours d'historique",
        "label_en": "+90 days history retention",
        "unit_fr": "par tranche de 90 jours",
        "unit_en": "per 90-day extension",
        "unit_quantity": 90,
        "default_price_usd": 8.0,
        "icon_lucide": "Clock",
        "available_plans_json": json.dumps(["starter", "enterprise"]),
    },
    {
        "feature": "extraExports",
        "label_fr": "+10 exports présentation",
        "label_en": "+10 presentation exports",
        "unit_fr": "par pack de 10 téléchargements (PDF / PPTX)",
        "unit_en": "per 10-download pack (PDF / PPTX)",
        "unit_quantity": 10,
        "default_price_usd": 6.0,
        "icon_lucide": "Download",
        "available_plans_json": json.dumps(["free", "starter", "enterprise"]),
    },
]

DEFAULT_CMS = [
    ("hero", "badge", "Moteur d'Intelligence Décisionnelle & Causale", "Decision & Causal Intelligence Engine"),
    ("hero", "title_1", "Transformez vos données en", "Turn your data into"),
    ("hero", "title_2", "décisions stratégiques", "strategic decisions"),
    ("hero", "subtitle", "Plateforme universelle d'analyses statistiques automatisées, détection de signaux faibles et explications causales par IA. Intégrez la décision intelligente en 1 appel API.", "Universal platform for automated statistical analysis, weak-signal detection and causal AI explanations. Integrate decision intelligence in 1 API call."),
    ("pricing", "title", "Des tarifs transparents pour chaque étape de croissance", "Transparent pricing for every stage of growth"),
    ("pricing", "subtitle", "Commencez gratuitement avec 50 analyses/mois, puis évoluez selon votre devise locale.", "Start free with 50 analyses/month, then scale in your local currency."),
    ("cta_final", "title", "Prêt à transformer vos données en leviers de croissance ?", "Ready to turn your data into growth levers?"),
    ("cta_final", "subtitle", "Créez votre espace organisation en quelques étapes et connectez vos données.", "Create your organization workspace in a few steps and connect your data."),
]


def seed_all(db: Session) -> None:
    """Seed currencies, plans, add-on catalog, and default CMS content idempotently."""
    added = 0

    for c in DEFAULT_CURRENCIES:
        if not db.query(CurrencyRate).filter(CurrencyRate.code == c["code"]).first():
            db.add(CurrencyRate(**c))
            added += 1

    for p in DEFAULT_PLANS:
        if not db.query(Plan).filter(Plan.slug == p["slug"]).first():
            db.add(Plan(**p))
            added += 1

    for a in DEFAULT_ADDONS:
        if not db.query(AddonCatalog).filter(AddonCatalog.feature == a["feature"]).first():
            db.add(AddonCatalog(**a))
            added += 1

    for section, key, val_fr, val_en in DEFAULT_CMS:
        if not db.query(CmsContent).filter(CmsContent.section == section, CmsContent.key == key).first():
            db.add(CmsContent(section=section, key=key, value_fr=val_fr, value_en=val_en))
            added += 1

    if added:
        db.commit()
        logger.info("Seeded %d initial SaaS record(s) (currencies/plans/addons/cms).", added)
    else:
        logger.debug("SaaS catalogue already seeded.")
