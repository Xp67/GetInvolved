"""Google Business Profile: endpoint del contratto ELEFIX e API del pannello (guida §21).

Chiamati da ELEFIX, autenticati con ``X-Elefix-Auth-Token`` (§21.4), percorsi fissi:

- ``POST /api/v1/integrations/google-business/oauth/complete/`` → salva il refresh_token cifrato
- ``POST /api/v1/integrations/google-business/pull/`` → pull da Google (cron ELEFIX ogni 6 ore)
- ``POST /api/v1/integrations/google-business/disconnect-notify/`` → cancella il collegamento

Pannello, permesso ``services.google_business`` (``/api/elefix/google-business/``):
``stato/``, ``sedi/``, ``sede/``, ``scheda/``, ``sincronizza/``, ``recensioni/``,
``recensioni/<id>/risposta/``, ``scollega/``. Senza add-on ``stato/`` risponde
``{"attivo": false, ...}`` e il pannello nasconde la scheda (fallback del §21).
"""
import hmac
import json
import logging

from django.conf import settings
from django.core.exceptions import ValidationError
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms
from api.permissions import HasAppPermission

from . import addons, google_business as gbp
from .models import RecensioneGoogle

log = logging.getLogger(__name__)

MAX_BODY_BYTES = 16 * 1024


# --- chiamati da ELEFIX --------------------------------------------------------------

def _token_ok(request) -> bool:
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    return bool(token) and hmac.compare_digest(request.headers.get("X-Elefix-Auth-Token", ""), token)


def _json_body(request):
    try:
        if int(request.headers.get("Content-Length") or 0) > MAX_BODY_BYTES:
            return None
    except ValueError:
        return None
    raw = request.read(MAX_BODY_BYTES + 1)
    if len(raw) > MAX_BODY_BYTES:
        return None
    try:
        data = json.loads(raw or b"{}")
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


@csrf_exempt
@require_POST
def oauth_complete(request):
    if not _token_ok(request):
        return JsonResponse({"ok": False, "error": "forbidden"}, status=403)
    data = _json_body(request)
    if data is None:
        return JsonResponse({"ok": False, "error": "invalid_body"}, status=400)
    refresh = data.get("refresh_token")
    if not isinstance(refresh, str) or not refresh.strip() or len(refresh) > 2048:
        return JsonResponse({"ok": False, "error": "refresh_token_required"}, status=400)
    account_id = data.get("account_id") if isinstance(data.get("account_id"), str) else ""
    location_id = data.get("location_id") if isinstance(data.get("location_id"), str) else ""
    gbp.salva_refresh_token(refresh.strip(), account_id.strip(), location_id.strip())
    log.info("Google Business collegato (sede %s)", location_id or "da scegliere")
    return JsonResponse({"ok": True})


@csrf_exempt
@require_POST
def pull(request):
    """Best effort (§21.4.B): ELEFIX non legge la risposta e ignora gli errori."""
    if not _token_ok(request):
        return JsonResponse({"ok": False, "error": "forbidden"}, status=403)
    try:
        esito = gbp.pull()
    except gbp.GoogleBusinessErrore as exc:
        log.info("pull Google Business saltato: %s", exc.code)
        return JsonResponse({"ok": True, "skipped": exc.code})
    except Exception:  # noqa: BLE001 - un errore qui non deve tornare a ELEFIX come 500
        log.exception("pull Google Business fallito")
        return JsonResponse({"ok": True, "skipped": "errore"})
    return JsonResponse({"ok": True, **esito})


@csrf_exempt
@require_POST
def disconnect_notify(request):
    if not _token_ok(request):
        return JsonResponse({"ok": False, "error": "forbidden"}, status=403)
    removed = gbp.scollega()
    log.info("Google Business scollegato da ELEFIX (c'era un collegamento: %s)", removed)
    return JsonResponse({"ok": True, "removed": removed})


# --- pannello -------------------------------------------------------------------------

def _errore(exc: gbp.GoogleBusinessErrore):
    return Response({"code": exc.code, "detail": exc.detail}, status=exc.status)


def _recensione(r: RecensioneGoogle) -> dict:
    return {
        "id": r.id, "autore": r.autore, "voto": r.voto, "testo": r.testo,
        "creata_at": r.creata_at.isoformat() if r.creata_at else None,
        "risposta": r.risposta, "risposta_at": r.risposta_at.isoformat() if r.risposta_at else None,
    }


def stato_pannello(request) -> dict:
    stato = addons.stato(gbp.SLUG)
    conn = gbp.connessione()
    s = gbp.scheda()
    recensioni = RecensioneGoogle.objects.filter(location_id=conn.location_id) if conn and conn.location_id \
        else RecensioneGoogle.objects.all()
    voti = [v for v in recensioni.values_list("voto", flat=True) if v]
    ritorno = "/gestione/dashboard?section=servizi&google=collegato"
    base = getattr(settings, "SITE_URL", "") or ""
    return_to = f"{base}{ritorno}" if base else request.build_absolute_uri(ritorno)
    return {
        "attivo": gbp.addon_attivo(),
        "visibile": stato["visibile"],
        "stato": stato["stato"],
        "in_sospeso": stato["in_sospeso"],
        "link_portale": stato["link"],
        "fallback": stato["fallback"],
        "connect_url": gbp.connect_url(return_to) if gbp.addon_attivo() else "",
        "collegato": conn is not None,
        "sede": None if conn is None else {
            "account_id": conn.account_id, "location_id": conn.location_id, "titolo": conn.location_title,
            "verificata": conn.verified_status, "ultimo_pull": conn.last_pull_at.isoformat() if conn.last_pull_at else None,
            "ultimo_push": conn.last_push_at.isoformat() if conn.last_push_at else None, "errore": conn.last_error,
        },
        "scheda": {"nome": s.nome, "descrizione": s.descrizione, "telefono": s.telefono, "sito": s.sito,
                   "ultimo_conflitto": s.ultimo_conflitto or None},
        "recensioni": {"totale": recensioni.count(),
                       "media": round(sum(voti) / len(voti), 1) if voti else None,
                       "senza_risposta": recensioni.filter(risposta="").count()},
    }


class _GbpView(APIView):
    permission_classes = [HasAppPermission]
    required_permission = Perms.SERVICES_GOOGLE_BUSINESS


class StatoView(_GbpView):
    def get(self, request):
        return Response(stato_pannello(request))


class SediView(_GbpView):
    def get(self, request):
        try:
            return Response({"sedi": gbp.elenco_sedi()})
        except gbp.GoogleBusinessErrore as exc:
            return _errore(exc)


class SedeView(_GbpView):
    def post(self, request):
        try:
            gbp.scegli_sede(str(request.data.get("account_id") or ""), str(request.data.get("location_id") or ""))
            esito = gbp.pull()
        except gbp.GoogleBusinessErrore as exc:
            return _errore(exc)
        return Response({"esito": esito, **stato_pannello(request)})


class SchedaView(_GbpView):
    def put(self, request):
        valori = {k: request.data.get(k) for k in ("nome", "descrizione", "telefono", "sito") if k in request.data}
        if any(v is not None and not isinstance(v, str) for v in valori.values()):
            return Response({"code": "valori_non_validi", "detail": "Valori non validi."}, status=400)
        try:
            esito = gbp.aggiorna_scheda(valori)
        except ValidationError as exc:
            return Response({"code": "valori_non_validi", "detail": "Controlla i campi.",
                             "errori": exc.message_dict}, status=400)
        except gbp.GoogleBusinessErrore as exc:
            return Response({"code": exc.code, "detail": f"Salvato nel pannello, ma non su Google: {exc.detail}",
                             **stato_pannello(request)}, status=exc.status)
        return Response({"esito": esito, **stato_pannello(request)})


class SincronizzaView(_GbpView):
    def post(self, request):
        try:
            esito = gbp.pull_manuale()
        except gbp.GoogleBusinessErrore as exc:
            return _errore(exc)
        return Response({"esito": esito, **stato_pannello(request)})


class RecensioniView(_GbpView):
    def get(self, request):
        conn = gbp.connessione()
        qs = RecensioneGoogle.objects.all()
        if conn and conn.location_id:
            qs = qs.filter(location_id=conn.location_id)
        if request.query_params.get("senza_risposta") == "1":
            qs = qs.filter(risposta="")
        return Response({"recensioni": [_recensione(r) for r in qs[:200]]})


class RispostaView(_GbpView):
    def post(self, request, pk):
        r = get_object_or_404(RecensioneGoogle, pk=pk)
        try:
            return Response(_recensione(gbp.rispondi(r, str(request.data.get("testo") or ""))))
        except gbp.GoogleBusinessErrore as exc:
            return _errore(exc)

    def delete(self, request, pk):
        r = get_object_or_404(RecensioneGoogle, pk=pk)
        try:
            return Response(_recensione(gbp.cancella_risposta(r)))
        except gbp.GoogleBusinessErrore as exc:
            return _errore(exc)


class ScollegaView(_GbpView):
    def post(self, request):
        gbp.scollega()
        return Response(stato_pannello(request))

