"""Presentation & Executive Report builder (16:9 Slides PDF, A4 PDF, PowerPoint .pptx)."""

from __future__ import annotations

import io
import json
from datetime import datetime, timezone
from typing import Any

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.util import Inches, Pt
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen import canvas

from app.models import AnalysisRun, Insight, Organization
from app.services.export.chart_renderer import get_theme_palette, render_primary_chart_png


def _hex_to_rl(hex_str: str) -> colors.Color:
    return colors.HexColor(hex_str)


def _hex_to_rgb(hex_str: str) -> RGBColor:
    val = hex_str.lstrip("#")
    return RGBColor(int(val[0:2], 16), int(val[2:4], 16), int(val[4:6], 16))


def _humanize(col: str) -> str:
    return (col or "").replace("_", " ").strip().title()


def _fmt_number(val: Any) -> str:
    if val is None:
        return "—"
    try:
        num = float(val)
        if abs(num) >= 1000:
            return f"{num:,.1f}".replace(",", " ")
        if num.is_integer():
            return str(int(num))
        return f"{num:.2f}"
    except (TypeError, ValueError):
        return str(val)


def build_presentation_payload(
    run: AnalysisRun,
    org: Organization,
    insights: list[Insight],
    *,
    language: str = "fr",
) -> dict[str, Any]:
    """Assemble a clean presentation payload from an AnalysisRun."""
    is_en = (language or "fr").lower().startswith("en")
    try:
        results = json.loads(run.result) if run.result else {}
    except (TypeError, ValueError):
        results = {}

    ai_data: dict[str, Any] = {}
    if run.ai_interpretation:
        try:
            ai_data = json.loads(run.ai_interpretation)
        except (TypeError, ValueError):
            ai_data = {"summary": str(run.ai_interpretation)}

    title = str(results.get("label") or (run.dataset.name if run.dataset else None) or "Analyse Décisionnelle")
    business_context = str(results.get("business_context") or "").strip()
    source_filename = str(results.get("source_filename") or "").strip()
    created_dt = run.created_at or datetime.now(timezone.utc)
    date_label = created_dt.strftime("%d/%m/%Y %H:%M" if not is_en else "%Y-%m-%d %H:%M")

    kpis: list[dict[str, str]] = []
    trend_map = {t.get("column"): t for t in (results.get("trend") or []) if isinstance(t, dict)}
    for s in (results.get("summary") or [])[:4]:
        if not isinstance(s, dict):
            continue
        col = str(s.get("column") or "")
        tr = trend_map.get(col) or {}
        delta = tr.get("change_pct")
        delta_str = f"{delta:+.1f}%" if isinstance(delta, (int, float)) else ""
        kpis.append(
            {
                "label": _humanize(col),
                "value": _fmt_number(s.get("mean") if s.get("mean") is not None else s.get("sum")),
                "sub": (
                    f"{'Avg' if is_en else 'Moy'} · min {_fmt_number(s.get('min'))} / max {_fmt_number(s.get('max'))}"
                    + (f" ({delta_str})" if delta_str else "")
                ),
            }
        )

    if not kpis:
        kpis.append(
            {
                "label": "Records Analyzed" if is_en else "Observations Analysées",
                "value": str(run.row_count),
                "sub": f"{'Status' if is_en else 'Statut'}: {run.status.value if hasattr(run.status, 'value') else run.status}",
            }
        )

    anomalies = [a for a in (results.get("anomaly") or []) if isinstance(a, dict) and (a.get("count") or 0) > 0]
    causality = [c for c in (results.get("causality") or []) if isinstance(c, dict) and c.get("explanation")]
    insight_lines = [i.description for i in insights if i.description][:5]

    summary_text = str(
        ai_data.get("summary")
        or (
            f"Analytical overview of {run.row_count} records ({title})."
            if is_en
            else f"Synthèse analytique de {run.row_count} observations ({title})."
        )
    )
    key_findings = [str(x) for x in (ai_data.get("key_findings") or insight_lines)][:5]
    recommendations = [str(x) for x in (ai_data.get("recommendations") or [])][:5]
    action_plan = [str(x) for x in (ai_data.get("action_plan") or [])][:5]
    risk_assessment = str(ai_data.get("risk_assessment") or ("Low" if is_en else "Maîtrisé"))

    return {
        "title": title,
        "org_name": "",
        "author_name": "",
        "date_label": date_label,
        "row_count": run.row_count,
        "source_filename": source_filename,
        "business_context": business_context,
        "kpis": kpis[:4],
        "summary_text": summary_text,
        "key_findings": key_findings,
        "anomalies": anomalies[:5],
        "causality": causality[:4],
        "recommendations": recommendations,
        "action_plan": action_plan,
        "risk_assessment": risk_assessment,
        "results": results,
        "language": "en" if is_en else "fr",
    }


def _draw_wrapped(
    c: canvas.Canvas,
    text: str,
    x: float,
    y: float,
    max_width: float,
    *,
    font: str = "Helvetica",
    size: float = 10,
    leading: float = 14,
    color: colors.Color = colors.black,
    max_lines: int | None = None,
) -> float:
    c.setFont(font, size)
    c.setFillColor(color)
    lines = simpleSplit(str(text or ""), font, size, max_width)
    if max_lines is not None:
        lines = lines[:max_lines]
    cur_y = y
    for line in lines:
        c.drawString(x, cur_y, line)
        cur_y -= leading
    return cur_y


def _draw_slide_chrome(
    c: canvas.Canvas,
    *,
    width: float,
    height: float,
    slide_num: int,
    total_slides: int,
    org_name: str,
    title: str,
    section_label: str,
    palette: dict[str, str],
) -> None:
    primary = _hex_to_rl(palette["primary"])
    dark = _hex_to_rl(palette["dark"])
    muted = _hex_to_rl(palette["muted"])

    # Clean light background + top accent bar
    c.setFillColor(colors.white)
    c.rect(0, 0, width, height, stroke=0, fill=1)
    c.setFillColor(primary)
    c.rect(0, height - 8, width, 8, stroke=0, fill=1)

    # Header
    c.setFont("Helvetica-Bold", 8.5)
    c.setFillColor(primary)
    c.drawString(36, height - 28, section_label.upper())
    c.setFont("Helvetica-Bold", 16)
    c.setFillColor(dark)
    c.drawString(36, height - 48, title[:75])

    # Subtle divider line
    c.setStrokeColor(colors.HexColor("#E2E8F0"))
    c.setLineWidth(0.8)
    c.line(36, height - 58, width - 36, height - 58)

    # Footer
    c.setStrokeColor(colors.HexColor("#E2E8F0"))
    c.line(36, 26, width - 36, 26)
    c.setFont("Helvetica", 8)
    c.setFillColor(muted)
    c.drawString(36, 12, "Powered by ITTIQ")
    c.drawRightString(width - 36, 12, f"{slide_num} / {total_slides}")


def build_presentation_pdf(
    payload: dict[str, Any],
    *,
    format_mode: str = "pdf_slides",
    theme_id: str = "indigo",
) -> bytes:
    """Render either 16:9 landscape presentation slides or an executive A4 report PDF."""
    is_en = payload["language"] == "en"
    palette = get_theme_palette(theme_id)
    primary = _hex_to_rl(palette["primary"])
    secondary = _hex_to_rl(palette["secondary"])
    dark = _hex_to_rl(palette["dark"])
    muted = _hex_to_rl(palette["muted"])
    light_bg = _hex_to_rl(palette["light_bg"])

    page_size = (11.0 * 72, 6.1875 * 72) if format_mode == "pdf_slides" else A4
    width, height = page_size
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=page_size)
    c.setTitle(payload["title"])

    chart_png = render_primary_chart_png(
        payload["results"],
        theme_id=theme_id,
        language=payload["language"],
    )

    total_slides = 5

    # ── SLIDE 1 : Cover ──
    c.setFillColor(dark)
    c.rect(0, 0, width, height, stroke=0, fill=1)
    c.setFillColor(primary)
    c.rect(0, 0, 18, height, stroke=0, fill=1)
    c.setFillColor(secondary)
    c.rect(18, 0, 6, height, stroke=0, fill=1)

    c.setFillColor(colors.HexColor("#C7D2FE"))
    c.setFont("Helvetica-Bold", 10)
    c.drawString(52, height - 74, "EXECUTIVE ANALYTICS DECK" if is_en else "PRÉSENTATION DÉCISIONNELLE")

    y_after_title = _draw_wrapped(
        c,
        payload["title"],
        52,
        height - 120,
        width - 110,
        font="Helvetica-Bold",
        size=26 if format_mode == "pdf_slides" else 24,
        leading=32,
        color=colors.white,
        max_lines=3,
    )

    meta_line = (
        f"{payload['row_count']} {'records analyzed' if is_en else 'lignes analysées'} · "
        f"{payload['date_label']}"
    )
    if payload["source_filename"]:
        meta_line += f" · {payload['source_filename']}"
    _draw_wrapped(
        c,
        meta_line,
        52,
        y_after_title - 12,
        width - 110,
        font="Helvetica",
        size=10.5,
        leading=15,
        color=colors.HexColor("#CBD5E1"),
        max_lines=2,
    )

    if payload["business_context"]:
        _draw_wrapped(
            c,
            f"{'Context' if is_en else 'Contexte'} : {payload['business_context']}",
            52,
            y_after_title - 52,
            width - 110,
            font="Helvetica-Oblique",
            size=10,
            leading=14,
            color=colors.HexColor("#E2E8F0"),
            max_lines=2,
        )

    # Risk badge on cover
    c.setFillColor(primary)
    c.roundRect(52, 64, 210, 32, 8, stroke=0, fill=1)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 9.5)
    c.drawString(64, 76, f"{'Risk level' if is_en else 'Niveau de risque'} : {payload['risk_assessment'][:20]}")
    c.showPage()

    # ── SLIDE 2 : Executive Summary & KPI Cards ──
    _draw_slide_chrome(
        c,
        width=width,
        height=height,
        slide_num=2,
        total_slides=total_slides,
        org_name=payload["org_name"],
        title="Synthèse Exécutive & Indicateurs Clés" if not is_en else "Executive Summary & Key KPIs",
        section_label="01 · Synthèse Direction" if not is_en else "01 · Executive Overview",
        palette=palette,
    )
    kpis = payload["kpis"]
    gap = 12
    card_w = (width - 72 - gap * (len(kpis) - 1)) / max(1, len(kpis))
    card_y = height - 156
    for idx, kpi in enumerate(kpis):
        cx = 36 + idx * (card_w + gap)
        c.setFillColor(light_bg)
        c.setStrokeColor(colors.HexColor("#E2E8F0"))
        c.roundRect(cx, card_y, card_w, 82, 8, stroke=1, fill=1)
        _draw_wrapped(c, kpi["label"], cx + 10, card_y + 64, card_w - 20, font="Helvetica-Bold", size=8, leading=10, color=muted, max_lines=2)
        c.setFont("Helvetica-Bold", 15)
        c.setFillColor(primary)
        c.drawString(cx + 10, card_y + 34, kpi["value"][:18])
        _draw_wrapped(c, kpi["sub"], cx + 10, card_y + 18, card_w - 20, font="Helvetica", size=7.2, leading=9, color=muted, max_lines=2)

    cur_y = card_y - 22
    c.setFillColor(colors.HexColor("#F8FAFC"))
    c.roundRect(36, cur_y - 74, width - 72, 82, 8, stroke=1, fill=1)
    c.setFont("Helvetica-Bold", 9.5)
    c.setFillColor(primary)
    c.drawString(48, cur_y - 10, "INTERPRÉTATION IA" if not is_en else "AI EXECUTIVE SUMMARY")
    _draw_wrapped(c, payload["summary_text"], 48, cur_y - 26, width - 96, font="Helvetica", size=9.5, leading=13, color=dark, max_lines=4)

    cur_y = cur_y - 96
    c.setFont("Helvetica-Bold", 10)
    c.setFillColor(dark)
    c.drawString(36, cur_y, "Faits Marquants" if not is_en else "Key Findings")
    cur_y -= 16
    for finding in payload["key_findings"][:4]:
        cur_y = _draw_wrapped(c, f"• {finding}", 42, cur_y, width - 84, font="Helvetica", size=9.2, leading=13, color=dark, max_lines=2) - 4
    c.showPage()

    # ── SLIDE 3 : Charts & Dynamics ──
    _draw_slide_chrome(
        c,
        width=width,
        height=height,
        slide_num=3,
        total_slides=total_slides,
        org_name=payload["org_name"],
        title="Tendances & Visualisation des Données" if not is_en else "Data Trends & Visual Analytics",
        section_label="02 · Visualisation" if not is_en else "02 · Visuals",
        palette=palette,
    )
    if chart_png:
        img = ImageReader(io.BytesIO(chart_png))
        chart_h = min(240, height - 180)
        chart_w = width - 72
        c.drawImage(img, 36, height - 74 - chart_h, width=chart_w, height=chart_h, preserveAspectRatio=True, mask="auto")
        text_top = height - 88 - chart_h
    else:
        text_top = height - 86
    if payload["causality"]:
        c.setFont("Helvetica-Bold", 10)
        c.setFillColor(primary)
        c.drawString(36, text_top, "Facteurs Explicatifs Détectés" if not is_en else "Detected Causal Drivers")
        cy = text_top - 16
        for item in payload["causality"][:3]:
            cy = _draw_wrapped(c, f"• {item.get('explanation')}", 42, cy, width - 84, font="Helvetica", size=9, leading=12.5, color=dark, max_lines=2) - 3
    c.showPage()

    # ── SLIDE 4 : Anomalies & Vigilance ──
    _draw_slide_chrome(
        c,
        width=width,
        height=height,
        slide_num=4,
        total_slides=total_slides,
        org_name=payload["org_name"],
        title="Anomalies, Risques & Points de Vigilance" if not is_en else "Anomalies, Risks & Watchpoints",
        section_label="03 · Maîtrise des Risques" if not is_en else "03 · Risk & Anomalies",
        palette=palette,
    )
    ay = height - 88
    if payload["anomalies"]:
        for anom in payload["anomalies"][:4]:
            col_name = _humanize(str(anom.get("column") or ""))
            cnt = anom.get("count", 0)
            reason = anom.get("reason") or ("Comportement atypique détecté" if not is_en else "Atypical behavior detected")
            c.setFillColor(colors.HexColor("#FFFBEB"))
            c.setStrokeColor(colors.HexColor("#FDE68A"))
            c.roundRect(36, ay - 46, width - 72, 54, 7, stroke=1, fill=1)
            c.setFont("Helvetica-Bold", 9.5)
            c.setFillColor(colors.HexColor("#92400E"))
            c.drawString(48, ay - 8, f"{col_name} · {cnt} {'signal(s)' if is_en else 'variation(s) atypique(s)'}")
            _draw_wrapped(c, str(reason), 48, ay - 23, width - 96, font="Helvetica", size=8.8, leading=12, color=dark, max_lines=2)
            ay -= 64
    else:
        c.setFillColor(colors.HexColor("#ECFDF5"))
        c.roundRect(36, ay - 44, width - 72, 54, 7, stroke=0, fill=1)
        c.setFont("Helvetica-Bold", 10)
        c.setFillColor(colors.HexColor("#065F46"))
        c.drawString(
            48,
            ay - 18,
            "Aucune anomalie critique détectée — Les séries évoluent dans leurs plages nominales."
            if not is_en
            else "No critical anomalies detected — Metrics remain within nominal ranges.",
        )
        ay -= 70

    _draw_wrapped(
        c,
        f"{'Overall Risk Assessment' if is_en else 'Évaluation Globale des Risques'} : {payload['risk_assessment']}",
        36,
        max(52, ay - 8),
        width - 72,
        font="Helvetica-Bold",
        size=9.5,
        leading=13,
        color=primary,
        max_lines=3,
    )
    c.showPage()

    # ── SLIDE 5 : Recommendations & Action Plan ──
    _draw_slide_chrome(
        c,
        width=width,
        height=height,
        slide_num=5,
        total_slides=total_slides,
        org_name=payload["org_name"],
        title="Recommandations & Plan d'Action Priorisé" if not is_en else "Recommendations & Prioritized Action Plan",
        section_label="04 · Décisions & Actions" if not is_en else "04 · Decisions & Next Steps",
        palette=palette,
    )
    ry = height - 86
    c.setFont("Helvetica-Bold", 10.5)
    c.setFillColor(primary)
    c.drawString(36, ry, "Recommandations Stratégiques" if not is_en else "Strategic Recommendations")
    ry -= 16
    for rec in (payload["recommendations"] or ["Poursuivre le suivi périodique automatisé."])[:3]:
        ry = _draw_wrapped(c, f"✓ {rec}", 42, ry, width - 84, font="Helvetica", size=9.2, leading=13, color=dark, max_lines=2) - 4

    ry -= 10
    c.setFont("Helvetica-Bold", 10.5)
    c.setFillColor(primary)
    c.drawString(36, ry, "Plan d'Action Opérationnel" if not is_en else "Operational Action Plan")
    ry -= 18
    for idx, step_text in enumerate((payload["action_plan"] or ["Partager ce rapport avec les équipes concernées."])[:4], start=1):
        if ry < 48:
            break
        c.setFillColor(light_bg)
        c.roundRect(36, ry - 26, width - 72, 34, 6, stroke=0, fill=1)
        c.setFont("Helvetica-Bold", 9)
        c.setFillColor(primary)
        c.drawString(46, ry - 8, f"P{idx}")
        _draw_wrapped(c, step_text, 70, ry - 8, width - 116, font="Helvetica", size=8.8, leading=11.5, color=dark, max_lines=2)
        ry -= 42

    c.showPage()
    c.save()
    return buf.getvalue()


def build_presentation_pptx(
    payload: dict[str, Any],
    *,
    theme_id: str = "indigo",
) -> bytes:
    """Build an editable 16:9 PowerPoint (.pptx) presentation deck."""
    is_en = payload["language"] == "en"
    palette = get_theme_palette(theme_id)
    primary_rgb = _hex_to_rgb(palette["primary"])
    dark_rgb = _hex_to_rgb(palette["dark"])
    muted_rgb = _hex_to_rgb(palette["muted"])
    light_rgb = _hex_to_rgb(palette["light_bg"])
    white_rgb = RGBColor(255, 255, 255)

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank_layout = prs.slide_layouts[6]

    def _add_footer(slide, page_num: int) -> None:
        tb = slide.shapes.add_textbox(Inches(0.6), Inches(7.0), Inches(10.0), Inches(0.35))
        p = tb.text_frame.paragraphs[0]
        p.text = "Powered by ITTIQ"
        p.font.size = Pt(9)
        p.font.color.rgb = muted_rgb
        num_tb = slide.shapes.add_textbox(Inches(11.5), Inches(7.0), Inches(1.2), Inches(0.35))
        np = num_tb.text_frame.paragraphs[0]
        np.text = f"{page_num} / 5"
        np.alignment = PP_ALIGN.RIGHT
        np.font.size = Pt(9)
        np.font.color.rgb = muted_rgb

    def _add_header(slide, kicker: str, heading: str) -> None:
        bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(13.333), Inches(0.12))
        bar.fill.solid()
        bar.fill.fore_color.rgb = primary_rgb
        bar.line.fill.background()

        ktb = slide.shapes.add_textbox(Inches(0.6), Inches(0.3), Inches(12.0), Inches(0.3))
        kp = ktb.text_frame.paragraphs[0]
        kp.text = kicker.upper()
        kp.font.size = Pt(10)
        kp.font.bold = True
        kp.font.color.rgb = primary_rgb

        htb = slide.shapes.add_textbox(Inches(0.6), Inches(0.6), Inches(12.0), Inches(0.55))
        hp = htb.text_frame.paragraphs[0]
        hp.text = heading
        hp.font.size = Pt(22)
        hp.font.bold = True
        hp.font.color.rgb = dark_rgb

    # ── SLIDE 1 : Cover ──
    s1 = prs.slides.add_slide(blank_layout)
    bg = s1.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(13.333), Inches(7.5))
    bg.fill.solid()
    bg.fill.fore_color.rgb = dark_rgb
    bg.line.fill.background()

    accent_strip = s1.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(0.28), Inches(7.5))
    accent_strip.fill.solid()
    accent_strip.fill.fore_color.rgb = primary_rgb
    accent_strip.line.fill.background()

    tb_org = s1.shapes.add_textbox(Inches(0.8), Inches(1.0), Inches(11.5), Inches(0.4))
    p_org = tb_org.text_frame.paragraphs[0]
    p_org.text = "EXECUTIVE ANALYTICS DECK" if is_en else "PRÉSENTATION DÉCISIONNELLE"
    p_org.font.size = Pt(12)
    p_org.font.bold = True
    p_org.font.color.rgb = RGBColor(199, 210, 254)

    tb_title = s1.shapes.add_textbox(Inches(0.8), Inches(1.7), Inches(11.5), Inches(2.2))
    tf_title = tb_title.text_frame
    tf_title.word_wrap = True
    p_title = tf_title.paragraphs[0]
    p_title.text = payload["title"]
    p_title.font.size = Pt(36)
    p_title.font.bold = True
    p_title.font.color.rgb = white_rgb

    tb_meta = s1.shapes.add_textbox(Inches(0.8), Inches(4.2), Inches(11.5), Inches(1.0))
    tf_meta = tb_meta.text_frame
    tf_meta.word_wrap = True
    p_meta = tf_meta.paragraphs[0]
    p_meta.text = (
        f"{payload['row_count']} {'records analyzed' if is_en else 'lignes analysées'} · "
        f"{payload['date_label']}"
    )
    p_meta.font.size = Pt(14)
    p_meta.font.color.rgb = RGBColor(203, 213, 225)
    if payload["business_context"]:
        p_ctx = tf_meta.add_paragraph()
        p_ctx.text = f"{'Context' if is_en else 'Contexte'}: {payload['business_context']}"
        p_ctx.font.size = Pt(12)
        p_ctx.font.color.rgb = RGBColor(226, 232, 240)

    badge = s1.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.8), Inches(5.8), Inches(3.8), Inches(0.55))
    badge.fill.solid()
    badge.fill.fore_color.rgb = primary_rgb
    badge.line.fill.background()
    bp = badge.text_frame.paragraphs[0]
    bp.text = f"{'Risk level' if is_en else 'Niveau de risque'}: {payload['risk_assessment'][:25]}"
    bp.font.size = Pt(12)
    bp.font.bold = True
    bp.font.color.rgb = white_rgb

    # ── SLIDE 2 : Summary & KPIs ──
    s2 = prs.slides.add_slide(blank_layout)
    _add_header(
        s2,
        "01 · Synthèse Direction" if not is_en else "01 · Executive Overview",
        "Synthèse Exécutive & Indicateurs Clés" if not is_en else "Executive Summary & Key KPIs",
    )
    kpis = payload["kpis"]
    kpi_gap = 0.25
    total_w = 12.133
    kpi_w = (total_w - kpi_gap * (len(kpis) - 1)) / max(1, len(kpis))
    for idx, kpi in enumerate(kpis):
        x = 0.6 + idx * (kpi_w + kpi_gap)
        card = s2.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(1.4), Inches(kpi_w), Inches(1.5))
        card.fill.solid()
        card.fill.fore_color.rgb = light_rgb
        card.line.color.rgb = RGBColor(226, 232, 240)
        tf = card.text_frame
        tf.word_wrap = True
        p0 = tf.paragraphs[0]
        p0.text = kpi["label"]
        p0.font.size = Pt(10)
        p0.font.bold = True
        p0.font.color.rgb = muted_rgb
        p1 = tf.add_paragraph()
        p1.text = kpi["value"]
        p1.font.size = Pt(22)
        p1.font.bold = True
        p1.font.color.rgb = primary_rgb
        p2 = tf.add_paragraph()
        p2.text = kpi["sub"]
        p2.font.size = Pt(9)
        p2.font.color.rgb = muted_rgb

    sum_box = s2.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.6), Inches(3.15), Inches(12.133), Inches(1.55))
    sum_box.fill.solid()
    sum_box.fill.fore_color.rgb = RGBColor(248, 250, 252)
    sum_box.line.color.rgb = RGBColor(226, 232, 240)
    stf = sum_box.text_frame
    stf.word_wrap = True
    sp0 = stf.paragraphs[0]
    sp0.text = "INTERPRÉTATION IA" if not is_en else "AI EXECUTIVE SUMMARY"
    sp0.font.size = Pt(10)
    sp0.font.bold = True
    sp0.font.color.rgb = primary_rgb
    sp1 = stf.add_paragraph()
    sp1.text = payload["summary_text"]
    sp1.font.size = Pt(12.5)
    sp1.font.color.rgb = dark_rgb

    ftb = s2.shapes.add_textbox(Inches(0.6), Inches(4.9), Inches(12.133), Inches(1.9))
    ftf = ftb.text_frame
    ftf.word_wrap = True
    fp0 = ftf.paragraphs[0]
    fp0.text = "Faits Marquants" if not is_en else "Key Findings"
    fp0.font.size = Pt(12)
    fp0.font.bold = True
    fp0.font.color.rgb = dark_rgb
    for finding in payload["key_findings"][:4]:
        fp = ftf.add_paragraph()
        fp.text = f"• {finding}"
        fp.font.size = Pt(11)
        fp.font.color.rgb = dark_rgb
    _add_footer(s2, 2)

    # ── SLIDE 3 : Charts ──
    s3 = prs.slides.add_slide(blank_layout)
    _add_header(
        s3,
        "02 · Visualisation" if not is_en else "02 · Visual Analytics",
        "Tendances & Visualisation des Données" if not is_en else "Data Trends & Visual Analytics",
    )
    chart_png = render_primary_chart_png(payload["results"], theme_id=theme_id, language=payload["language"])
    if chart_png:
        s3.shapes.add_picture(io.BytesIO(chart_png), Inches(0.8), Inches(1.4), width=Inches(11.7))
    if payload["causality"]:
        ctb = s3.shapes.add_textbox(Inches(0.8), Inches(5.7), Inches(11.7), Inches(1.1))
        ctf = ctb.text_frame
        ctf.word_wrap = True
        cp0 = ctf.paragraphs[0]
        cp0.text = "Facteurs Explicatifs :" if not is_en else "Key Drivers:"
        cp0.font.size = Pt(11)
        cp0.font.bold = True
        cp0.font.color.rgb = primary_rgb
        for drv in payload["causality"][:2]:
            dp = ctf.add_paragraph()
            dp.text = f"• {drv.get('explanation')}"
            dp.font.size = Pt(10.5)
            dp.font.color.rgb = dark_rgb
    _add_footer(s3, 3)

    # ── SLIDE 4 : Anomalies & Vigilance ──
    s4 = prs.slides.add_slide(blank_layout)
    _add_header(
        s4,
        "03 · Maîtrise des Risques" if not is_en else "03 · Risk & Anomalies",
        "Anomalies, Risques & Points de Vigilance" if not is_en else "Anomalies, Risks & Watchpoints",
    )
    atb = s4.shapes.add_textbox(Inches(0.6), Inches(1.45), Inches(12.133), Inches(5.2))
    atf = atb.text_frame
    atf.word_wrap = True
    if payload["anomalies"]:
        for idx, anom in enumerate(payload["anomalies"][:4]):
            p = atf.paragraphs[0] if idx == 0 else atf.add_paragraph()
            col_name = _humanize(str(anom.get("column") or ""))
            p.text = f"• {col_name} ({anom.get('count', 0)}) — {anom.get('reason') or ''}"
            p.font.size = Pt(12)
            p.font.color.rgb = dark_rgb
            p.space_after = Pt(10)
    else:
        p = atf.paragraphs[0]
        p.text = (
            "Aucune anomalie critique détectée — Les séries évoluent dans leurs plages nominales."
            if not is_en
            else "No critical anomalies detected — Metrics remain within nominal ranges."
        )
        p.font.size = Pt(13)
        p.font.bold = True
        p.font.color.rgb = RGBColor(6, 95, 70)
    rp = atf.add_paragraph()
    rp.text = f"{'Overall Risk Assessment' if is_en else 'Évaluation Globale des Risques'}: {payload['risk_assessment']}"
    rp.font.size = Pt(12)
    rp.font.bold = True
    rp.font.color.rgb = primary_rgb
    _add_footer(s4, 4)

    # ── SLIDE 5 : Recommendations & Action Plan ──
    s5 = prs.slides.add_slide(blank_layout)
    _add_header(
        s5,
        "04 · Décisions & Actions" if not is_en else "04 · Decisions & Next Steps",
        "Recommandations & Plan d'Action Priorisé" if not is_en else "Recommendations & Prioritized Action Plan",
    )
    rtb = s5.shapes.add_textbox(Inches(0.6), Inches(1.4), Inches(12.133), Inches(2.5))
    rtf = rtb.text_frame
    rtf.word_wrap = True
    rh = rtf.paragraphs[0]
    rh.text = "Recommandations Stratégiques" if not is_en else "Strategic Recommendations"
    rh.font.size = Pt(13)
    rh.font.bold = True
    rh.font.color.rgb = primary_rgb
    for rec in (payload["recommendations"] or ["Poursuivre le suivi périodique automatisé."])[:4]:
        rp2 = rtf.add_paragraph()
        rp2.text = f"✓ {rec}"
        rp2.font.size = Pt(11.5)
        rp2.font.color.rgb = dark_rgb

    aptb = s5.shapes.add_textbox(Inches(0.6), Inches(4.0), Inches(12.133), Inches(2.8))
    aptf = aptb.text_frame
    aptf.word_wrap = True
    aph = aptf.paragraphs[0]
    aph.text = "Plan d'Action Opérationnel" if not is_en else "Operational Action Plan"
    aph.font.size = Pt(13)
    aph.font.bold = True
    aph.font.color.rgb = primary_rgb
    for idx, step_text in enumerate((payload["action_plan"] or ["Partager ce rapport avec les équipes concernées."])[:4], start=1):
        ap = aptf.add_paragraph()
        ap.text = f"P{idx}. {step_text}"
        ap.font.size = Pt(11.5)
        ap.font.color.rgb = dark_rgb
    _add_footer(s5, 5)

    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()
