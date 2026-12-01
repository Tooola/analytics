"""Country, Dial Code, Currency & Dynamic Price Conversion Service.

Countries map to:
  - ISO-2 code (used in UI & Organization.country)
  - Dial code (+229, +225, +33, +1, ...)
  - Default currency (XOF, XAF, EUR, USD, NGN, GHS, KES, ...)
  - Suggested State/Region & City choices for UX convenience

NOTE on Payment Methods (explicit business rule):
  Payment methods are NEVER filtered or hidden based on country.
  All enabled payment methods (PayPal, PawaPay Mobile Money, Sandbox) are
  shown so the client has complete freedom to choose how to pay.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from app.models.saas_master import CurrencyRate
from app.services.platform_config import get_bool


@dataclass(frozen=True)
class CountryInfo:
    code: str
    name_fr: str
    name_en: str
    dial_code: str
    currency: str
    regions: tuple[str, ...]
    sample_cities: tuple[str, ...]


COUNTRIES: tuple[CountryInfo, ...] = (
    CountryInfo(
        "BJ", "Bénin", "Benin", "+229", "XOF",
        ("Atlantique", "Littoral", "Ouémé", "Borgou", "Alibori", "Zou", "Collines", "Mono", "Couffo", "Donga", "Atacora", "Plateau"),
        ("Cotonou", "Porto-Novo", "Parakou", "Abomey-Calavi", "Kandi", "Natitingou", "Bohicon"),
    ),
    CountryInfo(
        "CI", "Côte d'Ivoire", "Ivory Coast", "+225", "XOF",
        ("Abidjan", "Yamoussoukro", "Vallée du Bandama", "Haut-Sassandra", "San-Pédro", "Savanes"),
        ("Abidjan", "Bouaké", "Yamoussoukro", "Daloa", "San-Pédro", "Korhogo"),
    ),
    CountryInfo(
        "SN", "Sénégal", "Senegal", "+221", "XOF",
        ("Dakar", "Thiès", "Saint-Louis", "Diourbel", "Kaolack", "Ziguinchor"),
        ("Dakar", "Pikine", "Thiès", "Saint-Louis", "Touba", "Ziguinchor"),
    ),
    CountryInfo(
        "TG", "Togo", "Togo", "+228", "XOF",
        ("Maritime", "Plateaux", "Centrale", "Kara", "Savanes"),
        ("Lomé", "Sokodé", "Kara", "Kpalimé", "Atakpamé"),
    ),
    CountryInfo(
        "BF", "Burkina Faso", "Burkina Faso", "+226", "XOF",
        ("Centre", "Hauts-Bassins", "Cascades", "Nord", "Sahel"),
        ("Ouagadougou", "Bobo-Dioulasso", "Koudougou", "Banfora"),
    ),
    CountryInfo(
        "ML", "Mali", "Mali", "+223", "XOF",
        ("Bamako", "Koulikoro", "Sikasso", "Ségou", "Mopti", "Kayes"),
        ("Bamako", "Sikasso", "Ségou", "Mopti", "Kayes"),
    ),
    CountryInfo(
        "NE", "Niger", "Niger", "+227", "XOF",
        ("Niamey", "Zinder", "Maradi", "Tahoua", "Dosso", "Agadez"),
        ("Niamey", "Zinder", "Maradi", "Tahoua", "Agadez"),
    ),
    CountryInfo(
        "CM", "Cameroun", "Cameroon", "+237", "XAF",
        ("Littoral", "Centre", "Ouest", "Nord", "Sud-Ouest", "Nord-Ouest", "Extrême-Nord"),
        ("Douala", "Yaoundé", "Bafoussam", "Garoua", "Bamenda", "Limbé"),
    ),
    CountryInfo(
        "GA", "Gabon", "Gabon", "+241", "XAF",
        ("Estuaire", "Haut-Ogooué", "Ogooué-Maritime", "Woleu-Ntem"),
        ("Libreville", "Port-Gentil", "Franceville", "Oyem"),
    ),
    CountryInfo(
        "CG", "Congo-Brazzaville", "Republic of the Congo", "+242", "XAF",
        ("Brazzaville", "Pointe-Noire", "Bouenza", "Cuvette"),
        ("Brazzaville", "Pointe-Noire", "Dolisie"),
    ),
    CountryInfo(
        "CD", "RD Congo", "DR Congo", "+243", "USD",
        ("Kinshasa", "Haut-Katanga", "Nord-Kivu", "Sud-Kivu", "Kongo-Central"),
        ("Kinshasa", "Lubumbashi", "Goma", "Bukavu", "Matadi"),
    ),
    CountryInfo(
        "NG", "Nigeria", "Nigeria", "+234", "NGN",
        ("Lagos", "Abuja FCT", "Rivers", "Kano", "Oyo", "Ogun"),
        ("Lagos", "Abuja", "Port Harcourt", "Kano", "Ibadan"),
    ),
    CountryInfo(
        "GH", "Ghana", "Ghana", "+233", "GHS",
        ("Greater Accra", "Ashanti", "Western", "Northern", "Central"),
        ("Accra", "Kumasi", "Tamale", "Takoradi"),
    ),
    CountryInfo(
        "KE", "Kenya", "Kenya", "+254", "KES",
        ("Nairobi", "Mombasa", "Kisumu", "Nakuru", "Uasin Gishu"),
        ("Nairobi", "Mombasa", "Kisumu", "Nakuru", "Eldoret"),
    ),
    CountryInfo(
        "MA", "Maroc", "Morocco", "+212", "MAD",
        ("Casablanca-Settat", "Rabat-Salé-Kénitra", "Marrakech-Safi", "Tanger-Tétouan"),
        ("Casablanca", "Rabat", "Marrakech", "Tanger", "Fès"),
    ),
    CountryInfo(
        "ZA", "Afrique du Sud", "South Africa", "+27", "ZAR",
        ("Gauteng", "Western Cape", "KwaZulu-Natal", "Eastern Cape"),
        ("Johannesburg", "Cape Town", "Durban", "Pretoria"),
    ),
    CountryInfo(
        "FR", "France", "France", "+33", "EUR",
        ("Île-de-France", "Auvergne-Rhône-Alpes", "Nouvelle-Aquitaine", "Occitanie", "Hauts-de-France", "Grand Est", "PACA", "Bretagne"),
        ("Paris", "Lyon", "Marseille", "Toulouse", "Bordeaux", "Lille", "Nantes"),
    ),
    CountryInfo(
        "BE", "Belgique", "Belgium", "+32", "EUR",
        ("Bruxelles-Capitale", "Flandre", "Wallonie"),
        ("Bruxelles", "Anvers", "Liège", "Gand", "Namur"),
    ),
    CountryInfo(
        "CH", "Suisse", "Switzerland", "+41", "EUR",
        ("Genève", "Vaud", "Zurich", "Berne", "Valais"),
        ("Genève", "Lausanne", "Zurich", "Berne", "Bâle"),
    ),
    CountryInfo(
        "CA", "Canada", "Canada", "+1", "CAD",
        ("Québec", "Ontario", "Colombie-Britannique", "Alberta"),
        ("Montréal", "Québec", "Toronto", "Ottawa", "Vancouver"),
    ),
    CountryInfo(
        "US", "États-Unis", "United States", "+1", "USD",
        ("California", "New York", "Texas", "Florida", "Massachusetts", "Washington"),
        ("New York", "San Francisco", "Austin", "Miami", "Seattle"),
    ),
    CountryInfo(
        "GB", "Royaume-Uni", "United Kingdom", "+44", "GBP",
        ("Greater London", "Manchester", "West Midlands", "Scotland"),
        ("London", "Manchester", "Birmingham", "Edinburgh"),
    ),
)

_COUNTRY_BY_CODE: dict[str, CountryInfo] = {c.code: c for c in COUNTRIES}


def get_country(code: str | None) -> CountryInfo:
    if code and code.upper() in _COUNTRY_BY_CODE:
        return _COUNTRY_BY_CODE[code.upper()]
    return _COUNTRY_BY_CODE["BJ"]


def list_countries_payload(db: Session) -> list[dict[str, Any]]:
    rates = {r.code: r for r in db.query(CurrencyRate).filter(CurrencyRate.is_active == True).all()}  # noqa: E712
    items = []
    for c in COUNTRIES:
        rate = rates.get(c.currency)
        items.append(
            {
                "code": c.code,
                "name_fr": c.name_fr,
                "name_en": c.name_en,
                "dial_code": c.dial_code,
                "currency": c.currency,
                "currency_symbol": rate.symbol if rate else c.currency,
                "currency_decimals": rate.decimals if rate else 2,
                "regions": list(c.regions),
                "sample_cities": list(c.sample_cities),
            }
        )
    return items


def resolve_currency_rate(db: Session, currency_code: str | None) -> CurrencyRate:
    code = (currency_code or "USD").upper()
    rate = db.query(CurrencyRate).filter(CurrencyRate.code == code, CurrencyRate.is_active == True).first()  # noqa: E712
    if rate:
        return rate
    fallback = db.query(CurrencyRate).filter(CurrencyRate.code == "USD").first()
    if fallback:
        return fallback
    return CurrencyRate(
        code="USD",
        symbol="$",
        name_fr="Dollar US",
        name_en="US Dollar",
        rate_from_usd=1.0,
        decimals=2,
        is_active=True,
    )


def convert_usd_amount(db: Session, amount_usd: float, target_currency: str) -> dict[str, Any]:
    """Convert an amount in USD to the target currency using DB rates & proper rounding."""
    rate = resolve_currency_rate(db, target_currency)
    raw = float(amount_usd) * float(rate.rate_from_usd)
    if rate.decimals == 0:
        # Round zero-decimal African currencies (XOF, XAF, NGN) cleanly to nearest 50 or 100 when > 500
        if raw == 0:
            amount = 0.0
        elif rate.code in ("XOF", "XAF"):
            amount = float(int(round(raw / 100.0) * 100))
        else:
            amount = float(round(raw))
    else:
        amount = round(raw, rate.decimals)

    return {
        "amount": amount,
        "amount_usd": round(float(amount_usd), 2),
        "currency": rate.code,
        "symbol": rate.symbol,
        "decimals": rate.decimals,
        "rate_from_usd": rate.rate_from_usd,
    }


def get_enabled_payment_methods(db: Session) -> list[dict[str, Any]]:
    """Return ALL enabled payment methods on the platform — no country filtering."""
    methods = []
    if get_bool(db, "payment", "paypal_enabled", True):
        methods.append(
            {
                "id": "paypal",
                "name_fr": "PayPal / Carte Bancaire",
                "name_en": "PayPal / Credit Card",
                "description_fr": "Paiement international sécurisé par compte PayPal ou Visa/Mastercard (facturé en USD).",
                "description_en": "Secure international payment via PayPal account or Visa/Mastercard (billed in USD).",
                "requires_phone": False,
                "badge": "International",
            }
        )
    if get_bool(db, "payment", "pawapay_enabled", True):
        methods.append(
            {
                "id": "pawapay",
                "name_fr": "Mobile Money (PawaPay)",
                "name_en": "Mobile Money (PawaPay)",
                "description_fr": "MTN MoMo, Moov Money, Orange Money, Wave, M-Pesa selon votre opérateur.",
                "description_en": "MTN MoMo, Moov Money, Orange Money, Wave, M-Pesa depending on your carrier.",
                "requires_phone": True,
                "badge": "Mobile Money",
            }
        )
    if get_bool(db, "payment", "sandbox_checkout_enabled", True):
        methods.append(
            {
                "id": "sandbox",
                "name_fr": "Validation Instantanée (Mode Test)",
                "name_en": "Instant Test Checkout (Sandbox)",
                "description_fr": "Simule un paiement réussi immédiatement pour tester votre espace organisation.",
                "description_en": "Immediately simulates a successful payment to test your workspace.",
                "requires_phone": False,
                "badge": "Test / Sandbox",
            }
        )
    return methods
