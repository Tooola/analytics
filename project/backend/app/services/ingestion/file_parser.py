"""Unified multi-format file parser for Studio Upload -> JSON -> Analysis.

Supports:
  - CSV / TSV (.csv, .tsv, .txt)
  - Excel (.xlsx, .xlsm, HTML/TSV .xls exports)
  - JSON (.json)
  - Word (.docx) structured tables + 3-level prose/number check
  - PDF (.pdf) native tables + 3-level prose/number check

Enforces strict 3-level classification:
  1. "not_applicable"            -> pure text with 0 numbers (or empty/scanned)
  2. "insufficient_numeric_data" -> some numbers detected, not enough structured data
  3. "ready"                     -> clean JSON records ready for AnalyticsEngine
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

from fastapi import HTTPException, status

from app.services.ingestion.tabular_normalizer import (
    count_numeric_tokens_in_text,
    normalize_grid_to_records,
    normalize_records_list,
)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB strict limit for shared cPanel safety
MAX_ROWS = 10_000
MAX_PDF_PAGES = 60

ALLOWED_EXTENSIONS = {".csv", ".tsv", ".txt", ".xlsx", ".xlsm", ".xls", ".json", ".docx", ".pdf"}


def _infer_fields_for_preview(data: list[dict[str, Any]]) -> list[dict[str, Any]]:
    from app.api.routes.analytics import _infer_fields

    return _infer_fields(data)


def _decode_text(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _detect_delimiter(sample: str) -> str:
    try:
        dialect = csv.Sniffer().sniff(sample[:8192], delimiters=";,\t|")
        return dialect.delimiter
    except csv.Error:
        counts = {sep: sample[:4096].count(sep) for sep in (";", ",", "\t", "|")}
        best = max(counts, key=counts.get)
        return best if counts[best] > 0 else ","


def _classify_unstructured_text(
    *,
    filename: str,
    file_type: str,
    text: str,
    language: str,
    sources_meta: list[dict[str, Any]] | None = None,
    extra_note: str | None = None,
) -> dict[str, Any]:
    is_en = (language or "fr").lower().startswith("en")
    numeric_tokens = count_numeric_tokens_in_text(text)

    if numeric_tokens == 0:
        msg = (
            "Not applicable: this document contains only text and no numeric data to analyze."
            if is_en
            else "Non applicable : ce document contient uniquement du texte et aucune donnée chiffrée à analyser."
        )
        if extra_note:
            msg = f"{msg} ({extra_note})"
        return {
            "parse_status": "not_applicable",
            "filename": filename,
            "file_type": file_type,
            "message": msg,
            "numeric_tokens_found": 0,
            "sources": sources_meta or [],
            "selected_source_index": 0,
            "rows": [],
            "preview_rows": [],
            "total_rows": 0,
            "columns": [],
            "fields_inferred": [],
            "cleaning_notes": [],
        }

    msg = (
        f"Insufficient numeric data: {numeric_tokens} isolated number(s) were detected, "
        "but they do not form a structured dataset (at least 2 rows and 1 numeric column are required)."
        if is_en
        else f"Données chiffrées insuffisantes : {numeric_tokens} chiffre(s) isolé(s) détecté(s), "
        "mais aucun tableau ou série structurée exploitable (minimum 2 lignes et 1 colonne chiffrée requis)."
    )
    if extra_note:
        msg = f"{msg} ({extra_note})"
    return {
        "parse_status": "insufficient_numeric_data",
        "filename": filename,
        "file_type": file_type,
        "message": msg,
        "numeric_tokens_found": numeric_tokens,
        "sources": sources_meta or [],
        "selected_source_index": 0,
        "rows": [],
        "preview_rows": [],
        "total_rows": 0,
        "columns": [],
        "fields_inferred": [],
        "cleaning_notes": [],
    }


def _build_ready_response(
    *,
    filename: str,
    file_type: str,
    sources_parsed: list[dict[str, Any]],
    selected_idx: int,
    language: str,
) -> dict[str, Any]:
    is_en = (language or "fr").lower().startswith("en")
    chosen = sources_parsed[selected_idx]
    records = chosen["records"]
    notes: list[str] = []
    if chosen.get("excluded_summary_rows"):
        notes.append(
            f"{chosen['excluded_summary_rows']} summary/total row(s) excluded automatically"
            if is_en
            else f"{chosen['excluded_summary_rows']} ligne(s) de total/sous-total exclue(s) automatiquement"
        )
    if chosen.get("skipped_banner_rows"):
        notes.append(
            f"{chosen['skipped_banner_rows']} header title row(s) skipped"
            if is_en
            else f"{chosen['skipped_banner_rows']} ligne(s) d'en-tête décorative(s) ignorée(s)"
        )
    if chosen.get("truncated"):
        notes.append(
            f"Truncated to maximum {MAX_ROWS} rows"
            if is_en
            else f"Limité aux {MAX_ROWS} premières lignes"
        )

    return {
        "parse_status": "ready",
        "filename": filename,
        "file_type": file_type,
        "message": (
            f"{len(records)} structured row(s) ready for analysis."
            if is_en
            else f"{len(records)} ligne(s) structurée(s) prête(s) pour l'analyse."
        ),
        "numeric_tokens_found": chosen["numeric_column_count"],
        "sources": [
            {
                "index": idx,
                "name": src["name"],
                "row_count": len(src["records"]),
                "column_count": len(src["columns"]),
                "numeric_column_count": src["numeric_column_count"],
                "usable": len(src["records"]) >= 2 and src["numeric_column_count"] >= 1,
            }
            for idx, src in enumerate(sources_parsed)
        ],
        "selected_source_index": selected_idx,
        "rows": records,
        "preview_rows": records[:50],
        "total_rows": len(records),
        "columns": chosen["columns"],
        "fields_inferred": _infer_fields_for_preview(records[:100]),
        "cleaning_notes": notes,
    }


def _select_best_source(sources_parsed: list[dict[str, Any]], requested_index: int | None) -> int | None:
    if not sources_parsed:
        return None
    if requested_index is not None and 0 <= requested_index < len(sources_parsed):
        candidate = sources_parsed[requested_index]
        if len(candidate["records"]) >= 2 and candidate["numeric_column_count"] >= 1:
            return requested_index
    usable_indices = [
        idx
        for idx, src in enumerate(sources_parsed)
        if len(src["records"]) >= 2 and src["numeric_column_count"] >= 1
    ]
    if not usable_indices:
        return None
    return max(
        usable_indices,
        key=lambda i: (sources_parsed[i]["numeric_column_count"], len(sources_parsed[i]["records"])),
    )


def parse_uploaded_file(
    raw_bytes: bytes,
    *,
    filename: str,
    source_index: int | None = None,
    exclude_summary_rows: bool = True,
    language: str = "fr",
) -> dict[str, Any]:
    """Parse an uploaded raw file into normalized JSON records or 3-level rejection metadata."""
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Le fichier envoyé est vide.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Fichier trop volumineux (maximum 10 Mo).",
        )

    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Format non supporté ({ext or 'inconnu'}). Formats acceptés : Excel (.xlsx), CSV/TSV, JSON, Word (.docx), PDF.",
        )

    if ext == ".json":
        text = _decode_text(raw_bytes)
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"JSON invalide : {exc}") from exc
        if isinstance(payload, dict):
            if isinstance(payload.get("data"), list):
                payload = payload["data"]
            elif isinstance(payload.get("rows"), list):
                payload = payload["rows"]
            else:
                payload = [payload]
        if not isinstance(payload, list):
            return _classify_unstructured_text(filename=filename, file_type="json", text=text, language=language)
        norm = normalize_records_list(payload, max_rows=MAX_ROWS)
        if len(norm["records"]) >= 1 and norm["numeric_column_count"] >= 1:
            return _build_ready_response(
                filename=filename,
                file_type="json",
                sources_parsed=[{"name": "JSON", **norm}],
                selected_idx=0,
                language=language,
            )
        return _classify_unstructured_text(filename=filename, file_type="json", text=text, language=language)

    if ext in {".csv", ".tsv", ".txt"}:
        text = _decode_text(raw_bytes)
        delimiter = "\t" if ext == ".tsv" else _detect_delimiter(text)
        reader = csv.reader(io.StringIO(text), delimiter=delimiter)
        grid = [row for row in reader]
        norm = normalize_grid_to_records(grid, max_rows=MAX_ROWS, exclude_summary_rows=exclude_summary_rows)
        if len(norm["records"]) >= 2 and norm["numeric_column_count"] >= 1:
            return _build_ready_response(
                filename=filename,
                file_type=ext.lstrip("."),
                sources_parsed=[{"name": filename, **norm}],
                selected_idx=0,
                language=language,
            )
        return _classify_unstructured_text(filename=filename, file_type=ext.lstrip("."), text=text, language=language)

    if ext in {".xlsx", ".xlsm"}:
        import openpyxl

        try:
            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Impossible de lire le fichier Excel : {exc}") from exc
        sources_parsed: list[dict[str, Any]] = []
        raw_text_parts: list[str] = []
        try:
            for sheet in wb.worksheets:
                grid: list[list[Any]] = []
                for idx, row in enumerate(sheet.iter_rows(values_only=True)):
                    row_list = list(row)
                    grid.append(row_list)
                    raw_text_parts.extend(str(c) for c in row_list if c is not None)
                    if idx >= MAX_ROWS + 50:
                        break
                norm = normalize_grid_to_records(grid, max_rows=MAX_ROWS, exclude_summary_rows=exclude_summary_rows)
                sources_parsed.append({"name": sheet.title, **norm})
        finally:
            wb.close()

        best_idx = _select_best_source(sources_parsed, source_index)
        if best_idx is not None:
            return _build_ready_response(
                filename=filename,
                file_type="excel",
                sources_parsed=sources_parsed,
                selected_idx=best_idx,
                language=language,
            )
        return _classify_unstructured_text(
            filename=filename,
            file_type="excel",
            text=" ".join(raw_text_parts),
            language=language,
        )

    if ext == ".xls":
        # Many business exports save TSV or HTML tables with a .xls extension
        text = _decode_text(raw_bytes)
        if "<table" in text.lower():
            import pandas as pd

            try:
                dfs = pd.read_html(io.StringIO(text))
            except Exception:
                dfs = []
            sources_parsed = []
            for idx, df in enumerate(dfs):
                grid = [df.columns.tolist()] + df.values.tolist()
                norm = normalize_grid_to_records(grid, max_rows=MAX_ROWS, exclude_summary_rows=exclude_summary_rows)
                sources_parsed.append({"name": f"Table {idx + 1}", **norm})
            best_idx = _select_best_source(sources_parsed, source_index)
            if best_idx is not None:
                return _build_ready_response(
                    filename=filename,
                    file_type="xls",
                    sources_parsed=sources_parsed,
                    selected_idx=best_idx,
                    language=language,
                )
        if "\t" in text or ";" in text:
            delimiter = "\t" if text.count("\t") >= text.count(";") else ";"
            grid = [row for row in csv.reader(io.StringIO(text), delimiter=delimiter)]
            norm = normalize_grid_to_records(grid, max_rows=MAX_ROWS, exclude_summary_rows=exclude_summary_rows)
            if len(norm["records"]) >= 2 and norm["numeric_column_count"] >= 1:
                return _build_ready_response(
                    filename=filename,
                    file_type="xls",
                    sources_parsed=[{"name": filename, **norm}],
                    selected_idx=0,
                    language=language,
                )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Ancien format binaire .xls non supporté directement. Enregistrez-le au format .xlsx ou .csv puis réessayez.",
        )

    if ext == ".docx":
        import docx

        try:
            document = docx.Document(io.BytesIO(raw_bytes))
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Impossible de lire le document Word : {exc}") from exc

        sources_parsed = []
        for idx, table in enumerate(document.tables):
            grid = [[cell.text.strip() for cell in row.cells] for row in table.rows]
            norm = normalize_grid_to_records(grid, max_rows=MAX_ROWS, exclude_summary_rows=exclude_summary_rows)
            sources_parsed.append({"name": f"Table {idx + 1}", **norm})

        best_idx = _select_best_source(sources_parsed, source_index)
        if best_idx is not None:
            return _build_ready_response(
                filename=filename,
                file_type="word",
                sources_parsed=sources_parsed,
                selected_idx=best_idx,
                language=language,
            )

        all_text = "\n".join(p.text for p in document.paragraphs if p.text.strip())
        for table in document.tables:
            for row in table.rows:
                all_text += "\n" + " ".join(c.text.strip() for c in row.cells if c.text.strip())
        return _classify_unstructured_text(
            filename=filename,
            file_type="word",
            text=all_text,
            language=language,
        )

    # ext == ".pdf"
    import pdfplumber

    sources_parsed = []
    text_chunks: list[str] = []
    try:
        with pdfplumber.open(io.BytesIO(raw_bytes)) as pdf:
            for page_idx, page in enumerate(pdf.pages[:MAX_PDF_PAGES]):
                txt = page.extract_text() or ""
                if txt:
                    text_chunks.append(txt)
                tables = page.extract_tables() or []
                for tbl_idx, table in enumerate(tables):
                    if not table:
                        continue
                    norm = normalize_grid_to_records(table, max_rows=MAX_ROWS, exclude_summary_rows=exclude_summary_rows)
                    sources_parsed.append({"name": f"Page {page_idx + 1} · Table {tbl_idx + 1}", **norm})
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Impossible de lire le fichier PDF : {exc}") from exc

    best_idx = _select_best_source(sources_parsed, source_index)
    if best_idx is not None:
        return _build_ready_response(
            filename=filename,
            file_type="pdf",
            sources_parsed=sources_parsed,
            selected_idx=best_idx,
            language=language,
        )

    full_text = "\n".join(text_chunks)
    scanned_note = (
        "PDF scanné ou sans texte sélectionnable"
        if not full_text.strip() and not (language or "fr").lower().startswith("en")
        else ("Scanned PDF or no selectable text" if not full_text.strip() else None)
    )
    return _classify_unstructured_text(
        filename=filename,
        file_type="pdf",
        text=full_text,
        language=language,
        extra_note=scanned_note,
    )
