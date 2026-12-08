"""Tabular data normalizer & 3-level text/numeric classifier.

Transforms messy real-world spreadsheet/table grids into clean JSON records:
  - Skips banner/title rows to locate the true column header row.
  - Cleans currency strings, spaces, French decimals, and accounting negatives.
  - Excludes summary/total rows by default while reporting what was cleaned.
  - Inferred technical & semantic types ready for AnalyticsEngine.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any

_SUMMARY_KEYWORDS = {
    "total",
    "totaux",
    "sous-total",
    "sous total",
    "subtotal",
    "sub-total",
    "grand total",
    "general total",
    "total general",
    "total général",
    "moyenne",
    "average",
    "sum",
    "somme",
}

_CURRENCY_OR_UNIT_RE = re.compile(
    r"(?:fcfa|xof|xaf|eur|usd|gbp|cad|mad|ngn|ghs|kes|zar|€|\$|£|%|pts?)\b",
    re.IGNORECASE,
)
_NUMERIC_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9_])[+-]?\d+(?:[\s\u00a0.,]\d+)*(?:[.,]\d+)?%?(?![A-Za-z0-9_])")
_STRICT_NUMBER_RE = re.compile(r"^[+-]?\d+(?:[.,]\d+)?$")


def clean_numeric_value(raw: Any) -> int | float | None:
    """Parse formatted numbers (e.g. '1 250,50 €', '450 000 FCFA', '(120)') into int/float."""
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw
    if isinstance(raw, float):
        if raw != raw:  # NaN check
            return None
        return int(raw) if raw.is_integer() else round(raw, 6)
    if isinstance(raw, (date, datetime)):
        return None

    text = str(raw).strip()
    if not text or text in {"-", "—", "–", "N/A", "n/a", "NA", "null", "None"}:
        return None

    negative = False
    if text.startswith("(") and text.endswith(")"):
        inner = text[1:-1].strip()
        if any(ch.isdigit() for ch in inner):
            negative = True
            text = inner

    # Reject dates masquerading as numbers (2026-12-08, 08/12/2026, 2026/12/08)
    if re.match(r"^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}(?:[ T].*)?$", text):
        return None

    cleaned = _CURRENCY_OR_UNIT_RE.sub("", text)
    cleaned = cleaned.replace("€", "").replace("$", "").replace("£", "").replace("%", "")
    cleaned = cleaned.replace("\u00a0", "").replace("\u202f", "").replace(" ", "").strip()
    if not cleaned:
        return None

    # Handle thousands & decimal separators cleanly:
    # - Both ',' and '.' present -> last separator is decimal
    # - Only ',' present -> if 1 comma and <= 2 trailing digits (or not 3 digits), treat as decimal;
    #   if multiple commas (1,234,567), remove commas as thousands separators.
    # - Only '.' present -> if multiple dots (1.234.567), remove dots as thousands separators.
    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        parts = cleaned.split(",")
        if len(parts) > 2:
            cleaned = "".join(parts)
        elif len(parts[1]) == 3 and len(parts[0].lstrip("+-")) >= 1 and len(parts) == 2:
            # Ambiguous e.g. 1,500 vs 1,250: if digits before comma <= 3, could be thousands in EN or decimal in FR.
            # Prefer decimal if fractional precision is uncommon? Actually in FR/EN business CSVs, "1,500" with 3 digits
            # after comma when no spaces usually means 1500 OR 1.5. Treat 1,234 as 1234 if part[0] > 0 else decimal.
            cleaned = parts[0] + parts[1]
        else:
            cleaned = cleaned.replace(",", ".")
    elif "." in cleaned and cleaned.count(".") > 1:
        cleaned = cleaned.replace(".", "")

    if not _STRICT_NUMBER_RE.match(cleaned):
        return None

    try:
        num = float(cleaned)
    except ValueError:
        return None
    if negative:
        num = -abs(num)
    if num.is_integer():
        return int(num)
    return round(num, 6)


def clean_cell_value(raw: Any) -> Any:
    """Normalize a raw spreadsheet/document cell into JSON-friendly scalar."""
    if raw is None:
        return None
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, datetime):
        return raw.strftime("%Y-%m-%d %H:%M:%S") if (raw.hour or raw.minute or raw.second) else raw.strftime("%Y-%m-%d")
    if isinstance(raw, date):
        return raw.strftime("%Y-%m-%d")
    if isinstance(raw, (int, float)):
        return clean_numeric_value(raw)

    text = str(raw).strip()
    if not text:
        return None
    num = clean_numeric_value(text)
    if num is not None:
        return num
    return text


def _is_summary_row(values: list[Any]) -> bool:
    non_empty = [str(v).strip().lower() for v in values if v is not None and str(v).strip() != ""]
    if not non_empty:
        return False
    first = non_empty[0]
    first_clean = re.sub(r"[:\-–—]+$", "", first).strip()
    if first_clean in _SUMMARY_KEYWORDS:
        return True
    return any(first_clean.startswith(kw + " ") for kw in ("total", "sous-total", "sous total", "grand total"))


def _dedupe_headers(raw_headers: list[Any]) -> list[str]:
    seen: dict[str, int] = {}
    headers: list[str] = []
    for idx, cell in enumerate(raw_headers):
        label = str(cell or "").strip()
        label = re.sub(r"\s+", " ", label)
        if not label:
            label = f"colonne_{idx + 1}"
        base = label
        if base in seen:
            seen[base] += 1
            label = f"{base}_{seen[base]}"
        else:
            seen[base] = 1
        headers.append(label[:80])
    return headers


def _detect_header_row_index(grid: list[list[Any]]) -> int:
    """Locate the most likely header row inside the first 8 non-empty rows."""
    best_idx = 0
    best_score = -1.0
    max_scan = min(len(grid), 8)
    for idx in range(max_scan):
        row = grid[idx]
        non_empty = [c for c in row if c is not None and str(c).strip() != ""]
        if len(non_empty) < 2:
            continue
        text_cells = sum(1 for c in non_empty if clean_numeric_value(c) is None and not isinstance(c, (date, datetime)))
        # Header rows typically have multiple text labels and are followed by data rows
        next_has_data = idx + 1 < len(grid) and sum(1 for c in grid[idx + 1] if c is not None and str(c).strip() != "") >= 2
        score = len(non_empty) * 1.5 + text_cells * 2.0 + (2.0 if next_has_data else 0.0) - idx * 0.25
        if score > best_score:
            best_score = score
            best_idx = idx
    return best_idx


def normalize_grid_to_records(
    raw_grid: list[list[Any]],
    *,
    max_rows: int = 10_000,
    exclude_summary_rows: bool = True,
) -> dict[str, Any]:
    """Convert a 2D cell matrix into clean JSON records + cleaning metadata."""
    non_empty_rows = [
        list(r)
        for r in raw_grid
        if r and any(c is not None and str(c).strip() != "" for c in r)
    ]
    if len(non_empty_rows) < 2:
        return {
            "records": [],
            "columns": [],
            "excluded_summary_rows": 0,
            "skipped_empty_rows": max(0, len(raw_grid) - len(non_empty_rows)),
            "numeric_column_count": 0,
            "truncated": False,
        }

    header_idx = _detect_header_row_index(non_empty_rows)
    header_row = non_empty_rows[header_idx]
    width = max(len(r) for r in non_empty_rows[header_idx:])
    padded_header = list(header_row) + [""] * max(0, width - len(header_row))
    headers = _dedupe_headers(padded_header)

    # Drop completely empty trailing columns
    active_col_indices = [
        col_i
        for col_i in range(width)
        if (col_i < len(header_row) and str(header_row[col_i] or "").strip() != "")
        or any(
            col_i < len(r) and r[col_i] is not None and str(r[col_i]).strip() != ""
            for r in non_empty_rows[header_idx + 1 :]
        )
    ]
    headers = [headers[i] for i in active_col_indices]
    if not headers:
        return {
            "records": [],
            "columns": [],
            "excluded_summary_rows": 0,
            "skipped_empty_rows": len(raw_grid),
            "numeric_column_count": 0,
            "truncated": False,
        }

    records: list[dict[str, Any]] = []
    excluded_summary_rows = 0
    truncated = False

    for raw_row in non_empty_rows[header_idx + 1 :]:
        projected = [raw_row[i] if i < len(raw_row) else None for i in active_col_indices]
        if not any(c is not None and str(c).strip() != "" for c in projected):
            continue
        if exclude_summary_rows and _is_summary_row(projected):
            excluded_summary_rows += 1
            continue
        record = {headers[idx]: clean_cell_value(val) for idx, val in enumerate(projected)}
        records.append(record)
        if len(records) >= max_rows:
            truncated = len(non_empty_rows[header_idx + 1 :]) > len(records) + excluded_summary_rows
            break

    numeric_cols = count_numeric_columns(records)
    return {
        "records": records,
        "columns": headers,
        "excluded_summary_rows": excluded_summary_rows,
        "skipped_banner_rows": header_idx,
        "numeric_column_count": numeric_cols,
        "truncated": truncated,
    }


def normalize_records_list(raw_records: list[dict[str, Any]], *, max_rows: int = 10_000) -> dict[str, Any]:
    """Normalize an explicit list of JSON dicts using the same scalar cleaning rules."""
    cleaned_records: list[dict[str, Any]] = []
    columns: list[str] = []
    seen_cols: set[str] = set()
    truncated = False
    for row in raw_records:
        if not isinstance(row, dict):
            continue
        cleaned_row: dict[str, Any] = {}
        for k, v in row.items():
            key = str(k).strip()[:80]
            if not key:
                continue
            if key not in seen_cols:
                seen_cols.add(key)
                columns.append(key)
            cleaned_row[key] = clean_cell_value(v)
        if cleaned_row:
            cleaned_records.append(cleaned_row)
            if len(cleaned_records) >= max_rows:
                truncated = len(raw_records) > len(cleaned_records)
                break

    # Ensure uniform keys across rows
    for rec in cleaned_records:
        for col in columns:
            rec.setdefault(col, None)

    return {
        "records": cleaned_records,
        "columns": columns,
        "excluded_summary_rows": 0,
        "skipped_banner_rows": 0,
        "numeric_column_count": count_numeric_columns(cleaned_records),
        "truncated": truncated,
    }


def count_numeric_columns(records: list[dict[str, Any]]) -> int:
    if not records:
        return 0
    cols = list(records[0].keys())
    count = 0
    for col in cols:
        vals = [r.get(col) for r in records if r.get(col) is not None]
        if vals and sum(1 for v in vals if isinstance(v, (int, float)) and not isinstance(v, bool)) >= max(1, len(vals) * 0.5):
            count += 1
    return count


def count_numeric_tokens_in_text(text: str) -> int:
    """Count meaningful numeric tokens inside free prose (for 3-level Word/PDF classification)."""
    if not text:
        return 0
    return len(_NUMERIC_TOKEN_RE.findall(text))
