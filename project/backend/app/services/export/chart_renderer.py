"""Headless Matplotlib chart renderer (Agg backend) for PDF & PPTX presentations."""

from __future__ import annotations

import io
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

THEME_PALETTES: dict[str, dict[str, str]] = {
    "indigo": {
        "primary": "#4F46E5",
        "secondary": "#0EA5E9",
        "accent": "#10B981",
        "warning": "#F59E0B",
        "dark": "#0F172A",
        "muted": "#64748B",
        "light_bg": "#EEF2FF",
    },
    "emerald": {
        "primary": "#059669",
        "secondary": "#0D9488",
        "accent": "#4F46E5",
        "warning": "#D97706",
        "dark": "#064E3B",
        "muted": "#475569",
        "light_bg": "#ECFDF5",
    },
    "slate": {
        "primary": "#1E293B",
        "secondary": "#334155",
        "accent": "#4F46E5",
        "warning": "#D97706",
        "dark": "#0F172A",
        "muted": "#64748B",
        "light_bg": "#F1F5F9",
    },
}


def get_theme_palette(theme_id: str | None) -> dict[str, str]:
    return THEME_PALETTES.get((theme_id or "indigo").lower(), THEME_PALETTES["indigo"])


def _humanize(col: str) -> str:
    return (col or "").replace("_", " ").strip().title()


def render_primary_chart_png(
    results: dict[str, Any],
    *,
    theme_id: str = "indigo",
    language: str = "fr",
) -> bytes | None:
    """Render a crisp 200-DPI PNG chart from trends, grouped segments, or summary metrics."""
    palette = get_theme_palette(theme_id)
    is_en = (language or "fr").lower().startswith("en")

    trends = results.get("trend") or []
    for t in trends:
        series = t.get("series") or []
        if isinstance(series, list) and len(series) >= 2:
            x_vals = [str(pt.get("x") or pt.get("date") or idx + 1)[:12] for idx, pt in enumerate(series[:30])]
            y_vals = [float(pt.get("y") if pt.get("y") is not None else pt.get("value") or 0.0) for pt in series[:30]]
            fig, ax = plt.subplots(figsize=(6.8, 3.3), dpi=200)
            ax.plot(range(len(x_vals)), y_vals, color=palette["primary"], linewidth=2.4, marker="o", markersize=4)
            ax.fill_between(range(len(x_vals)), y_vals, min(y_vals), color=palette["primary"], alpha=0.10)
            step = max(1, len(x_vals) // 6)
            ax.set_xticks(range(0, len(x_vals), step))
            ax.set_xticklabels([x_vals[i] for i in range(0, len(x_vals), step)], fontsize=8, color=palette["muted"])
            ax.tick_params(axis="y", labelsize=8, colors=palette["muted"])
            ax.set_title(
                f"{'Trend' if is_en else 'Évolution'} · {_humanize(t.get('column', ''))}",
                fontsize=10.5,
                fontweight="bold",
                color=palette["dark"],
                pad=10,
            )
            ax.grid(axis="y", linestyle="--", alpha=0.35, color="#CBD5E1")
            for spine in ("top", "right"):
                ax.spines[spine].set_visible(False)
            ax.spines["left"].set_color("#CBD5E1")
            ax.spines["bottom"].set_color("#CBD5E1")
            fig.tight_layout()
            buf = io.BytesIO()
            fig.savefig(buf, format="png", dpi=200, transparent=False, facecolor="white")
            plt.close(fig)
            return buf.getvalue()

    grouped = results.get("grouped") or {}
    groups = grouped.get("groups") or []
    measures = grouped.get("measures") or []
    if isinstance(groups, list) and groups and measures:
        measure_col = measures[0]
        top_groups = groups[:8]
        labels = [str(g.get("group") or g.get("key") or "?")[:18] for g in top_groups][::-1]
        vals = []
        for g in top_groups[::-1]:
            m_info = (g.get("metrics") or {}).get(measure_col) or {}
            vals.append(float(m_info.get("mean") or m_info.get("sum") or 0.0))
        fig, ax = plt.subplots(figsize=(6.8, 3.3), dpi=200)
        ax.barh(labels, vals, color=palette["primary"], height=0.58)
        ax.set_title(
            f"{_humanize(measure_col)} {'by' if is_en else 'par'} {_humanize(grouped.get('group_by', 'Segment'))}",
            fontsize=10.5,
            fontweight="bold",
            color=palette["dark"],
            pad=10,
        )
        ax.tick_params(axis="both", labelsize=8, colors=palette["dark"])
        ax.grid(axis="x", linestyle="--", alpha=0.35, color="#CBD5E1")
        for spine in ("top", "right"):
            ax.spines[spine].set_visible(False)
        fig.tight_layout()
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=200, facecolor="white")
        plt.close(fig)
        return buf.getvalue()

    summary = results.get("summary") or []
    numeric_cards = [s for s in summary if isinstance(s, dict) and s.get("mean") is not None][:6]
    if numeric_cards:
        labels = [_humanize(s.get("column", ""))[:18] for s in numeric_cards]
        vals = [float(s.get("mean") or 0.0) for s in numeric_cards]
        fig, ax = plt.subplots(figsize=(6.8, 3.3), dpi=200)
        bars = ax.bar(labels, vals, color=palette["primary"], width=0.52)
        ax.set_title(
            "Key Metric Averages" if is_en else "Moyennes des Indicateurs Clés",
            fontsize=10.5,
            fontweight="bold",
            color=palette["dark"],
            pad=10,
        )
        ax.tick_params(axis="x", labelsize=8, colors=palette["dark"], rotation=15)
        ax.tick_params(axis="y", labelsize=8, colors=palette["muted"])
        ax.grid(axis="y", linestyle="--", alpha=0.35, color="#CBD5E1")
        for bar in bars:
            height = bar.get_height()
            ax.annotate(
                f"{height:,.1f}".replace(",", " "),
                xy=(bar.get_x() + bar.get_width() / 2, height),
                xytext=(0, 3),
                textcoords="offset points",
                ha="center",
                va="bottom",
                fontsize=7.5,
                color=palette["dark"],
            )
        for spine in ("top", "right"):
            ax.spines[spine].set_visible(False)
        fig.tight_layout()
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=200, facecolor="white")
        plt.close(fig)
        return buf.getvalue()

    return None
