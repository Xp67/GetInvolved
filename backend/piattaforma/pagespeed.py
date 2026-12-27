"""PageSpeed Insights dell'istanza, già misurato da ELEFIX (guida §23, servizio gratuito).

ELEFIX esegue periodicamente gli audit (mobile e desktop) dell'URL dell'istanza, cioè
la home del sito, e li espone in ``GET {ELEFIX_BASE_URL}/api/v1/pagespeed/self/``.
Nessuna ``PAGESPEED_API_KEY`` nel container. Il pannello chiama
``GET /api/elefix/pagespeed/`` e riceve sempre 200: ``available: false`` con un
``reason`` quando i dati non ci sono (sviluppo, ELEFIX giù, nessun audit ancora).
"""
from __future__ import annotations

from django.conf import settings
from django.core.cache import cache

from . import elefix

CACHE_SECONDS = 600  # gli audit di ELEFIX sono periodici (ore): inutile chiedere più spesso
STRATEGIE = ("mobile", "desktop")
# Campi di un run che servono alla scheda (gli altri, es. audit_failures, restano su ELEFIX)
CAMPI_RUN = (
    "url", "strategy", "run_at", "performance_score", "accessibility_score", "best_practices_score",
    "seo_score", "lcp_ms", "fcp_ms", "cls", "tbt_ms", "speed_index_ms", "ttfb_ms", "inp_ms", "error",
)


def _run(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    return {k: raw.get(k) for k in CAMPI_RUN}


def _clamp_days(days) -> int:
    try:
        return min(max(int(days), 1), 90)
    except (TypeError, ValueError):
        return 30


def fetch(days=30) -> dict:
    days = _clamp_days(days)
    if not elefix.configurato():
        return {"available": False, "reason": "elefix_not_configured"}
    key = f"elefix:pagespeed:{days}"
    cached = cache.get(key)
    if cached is not None:
        return cached
    try:
        data = elefix.get_json(f"{settings.ELEFIX_BASE_URL}/api/v1/pagespeed/self/", params={"days": days})
    except elefix.ElefixNonDisponibile as exc:
        return {"available": False, "reason": exc.reason}
    latest = data.get("latest") if isinstance(data.get("latest"), dict) else {}
    runs = [r for r in (_run(x) for x in (data.get("runs") or [])) if r]
    result = {
        "available": bool(runs or any(latest.get(s) for s in STRATEGIE)),
        "days": days,
        "latest": {s: _run(latest.get(s)) for s in STRATEGIE},
        # andamento: una serie per strategia, dal più vecchio, solo il punteggio performance
        "trend": {s: [{"run_at": r["run_at"], "performance_score": r["performance_score"]}
                      for r in sorted((r for r in runs if r["strategy"] == s), key=lambda r: r["run_at"] or "")]
                  for s in STRATEGIE},
    }
    if not result["available"]:
        result["reason"] = "no_runs_yet"
    cache.set(key, result, CACHE_SECONDS)
    return result
