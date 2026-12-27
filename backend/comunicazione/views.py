"""API della comunicazione: sito (avvisi, consenso WhatsApp, dispositivi dell'app) e pannello
(stato degli add-on, avvisi, collegamento del numero WhatsApp). Webhook WhatsApp in
``webhook.py``. Documentazione: docs/ELEFIX.md, "Comunicazione e app".
"""
import hashlib
import logging

from django.conf import settings
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from api.models import Event
from api.permission_registry import Perms

from piattaforma import addons
from . import push, servizi, whatsapp
from .models import Avviso, ContattoWhatsApp, DispositivoPush, Notifica

logger = logging.getLogger(__name__)

ADDON_RICHIESTO = {"code": "addon_required"}


class GestisceComunicazione(BasePermission):
    message = "Serve il permesso di gestire avvisi e app dell'evento."

    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and (u.is_super_admin or u.has_app_permission(Perms.COMMS_MANAGE)))


class _PerUtente(SimpleRateThrottle):
    rate = "30/min"

    def get_cache_key(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return None
        return f"comunicazione:{self.scope}:u{request.user.pk}"


class ConsensoRate(_PerUtente):
    scope = "consenso"


class DispositiviRate(_PerUtente):
    scope = "dispositivi"


def _evento_corrente():
    from vetrina import services as vetrina_services

    try:
        return vetrina_services.showcase_event()
    except Exception:  # noqa: BLE001
        return None


# --- Sito ---------------------------------------------------------------------------

class AvvisoPubblico(serializers.ModelSerializer):
    class Meta:
        model = Avviso
        fields = ["id", "evento", "tipo", "titolo", "testo", "creato_il"]


class AvvisiPubbliciView(APIView):
    """GET /api/comunicazione/avvisi/[?evento=<id>]: gli avvisi pubblicati, i più recenti prima.

    È il canale che c'è sempre (fallback senza WhatsApp né app): la pagina dell'evento e il
    profilo li mostrano in alto. "Il cancello è aperto" vale solo il giorno della festa.
    """
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        evento_id = request.query_params.get("evento")
        if evento_id and str(evento_id).isdigit():
            evento = Event.objects.filter(pk=evento_id, status__in=["PUBLISHED", "CONCLUDED"]).first()
        else:
            evento = _evento_corrente()
        if evento is None:
            return Response({"avvisi": []})
        avvisi = Avviso.objects.filter(evento=evento, pubblicato=True)
        if evento.date and timezone.localdate() > evento.date:
            avvisi = avvisi.exclude(tipo=Avviso.TIPO_CANCELLO)
        return Response({"avvisi": AvvisoPubblico(avvisi[:10], many=True).data})


class ConsensoInput(serializers.Serializer):
    numero = serializers.CharField(max_length=30)
    consenso = serializers.BooleanField()
    origine = serializers.ChoiceField(choices=[c[0] for c in ContattoWhatsApp.ORIGINE_CHOICES],
                                      default=ContattoWhatsApp.ORIGINE_PROFILO)

    def validate_numero(self, value):
        numero = whatsapp.normalizza_numero(value)
        if not numero:
            raise serializers.ValidationError("Scrivi il numero col prefisso, per esempio +39 333 123 4567.")
        return numero

    def validate_consenso(self, value):
        if value is not True:
            raise serializers.ValidationError("Serve il consenso per ricevere i messaggi su WhatsApp.")
        return value


def _stato_consenso(user):
    c = ContattoWhatsApp.objects.filter(user=user).first()
    return {
        "disponibile": whatsapp.configurato(),
        "attivo": bool(c and c.attivo),
        "numero": c.numero if c and c.attivo else "",
        "consenso_il": c.consenso_il if c and c.attivo else None,
        "testo_consenso": servizi.TESTO_CONSENSO,
        "numero_evento": settings.WHATSAPP_FROM_NUMBER if whatsapp.configurato() else "",
    }


class ConsensoWhatsAppView(APIView):
    """GET/PUT/DELETE /api/comunicazione/whatsapp/: numero e consenso dell'utente.

    Senza add-on: ``disponibile: false`` e il sito non mostra niente (le notifiche
    arrivano per email e sul sito). PUT senza add-on: 403 ``addon_required``.
    DELETE revoca sempre, anche ad add-on spento.
    """
    permission_classes = [IsAuthenticated]
    throttle_classes = [ConsensoRate]

    def get(self, request):
        return Response(_stato_consenso(request.user))

    def put(self, request):
        if not whatsapp.configurato():
            return Response({**ADDON_RICHIESTO, "detail": "I messaggi WhatsApp non sono attivi su questo sito."},
                            status=status.HTTP_403_FORBIDDEN)
        s = ConsensoInput(data=request.data)
        s.is_valid(raise_exception=True)
        servizi.salva_consenso(request.user, s.validated_data["numero"], s.validated_data["origine"])
        return Response(_stato_consenso(request.user))

    def delete(self, request):
        servizi.revoca_consenso(request.user)
        return Response(_stato_consenso(request.user))


def _token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class RegistraDispositivoView(APIView):
    """POST /api/push/devices/ {token, platform}: l'app Android registra il suo token FCM (§26.4).

    Lo inoltriamo a ELEFIX col token dell'istanza, che l'app non deve vedere.
    Add-on spento: 403 ``addon_required`` (l'app non offre le notifiche).
    """
    permission_classes = [IsAuthenticated]
    throttle_classes = [DispositiviRate]

    def post(self, request):
        if not push.configurato():
            return Response({**ADDON_RICHIESTO, "detail": "Notifiche dell'app non attive."}, status=status.HTTP_403_FORBIDDEN)
        token = str(request.data.get("token") or "").strip()
        piattaforma = str(request.data.get("platform") or "android").strip()[:20] or "android"
        if not token or len(token) > 4096:
            return Response({"detail": "token mancante o non valido"}, status=status.HTTP_400_BAD_REQUEST)
        if not push.registra_dispositivo(token, str(request.user.pk), piattaforma):
            return Response({"status": "error"}, status=status.HTTP_502_BAD_GATEWAY)
        DispositivoPush.objects.update_or_create(token_hash=_token_hash(token), defaults={
            "user": request.user, "piattaforma": piattaforma, "ultimo_uso": timezone.now(),
        })
        return Response({"status": "ok"})


class RimuoviDispositivoView(APIView):
    """POST /api/push/devices/unregister/ {token}: al logout, prima di chiudere la sessione."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [DispositiviRate]

    def post(self, request):
        token = str(request.data.get("token") or "").strip()
        if token:
            DispositivoPush.objects.filter(token_hash=_token_hash(token), user=request.user).delete()
            if push.configurato():
                push.rimuovi_dispositivo(token)
        return Response({"status": "ok"})


class AppConfigView(APIView):
    """GET /api/comunicazione/app/: configurazione pubblica per i gusci Android e Windows."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response(servizi.stato_app())


# --- Pannello -----------------------------------------------------------------------

def _contatori():
    per_canale = {}
    for campo in ("esito_push", "esito_whatsapp", "esito_email"):
        righe = Notifica.objects.values(campo).annotate(n=Count("id"))
        per_canale[campo.replace("esito_", "")] = {r[campo] or "in_coda": r["n"] for r in righe}
    return {
        "consensi_whatsapp": ContattoWhatsApp.objects.filter(consenso_il__isnull=False, revocato_il__isnull=True).count(),
        "dispositivi_app": DispositivoPush.objects.count(),
        "notifiche_in_coda": Notifica.objects.filter(stato=Notifica.STATO_DA_INVIARE).count(),
        "per_canale": per_canale,
    }


class StatoGestioneView(APIView):
    """GET /api/comunicazione/gestione/stato/: un riquadro per add-on, letto dalle env di ELEFIX."""
    permission_classes = [IsAuthenticated, GestisceComunicazione]

    def get(self, request):
        app = servizi.stato_app()
        return Response({
            "whatsapp": {
                "attivo": whatsapp.configurato(),
                "stato": whatsapp.stato(),
                "numero": settings.WHATSAPP_FROM_NUMBER,
                "phone_number_id": settings.WHATSAPP_PHONE_NUMBER_ID,
                "subscribe_url": settings.WHATSAPP_SUBSCRIBE_URL,
                "modelli": {
                    "ordine": settings.WHATSAPP_TEMPLATE_ORDINE,
                    "promemoria": settings.WHATSAPP_TEMPLATE_PROMEMORIA,
                    "avviso": settings.WHATSAPP_TEMPLATE_AVVISO,
                    "lingua": settings.WHATSAPP_TEMPLATE_LINGUA,
                },
            },
            "android": {
                **app["android"],
                "apk_url": settings.ANDROID_APP_APK_URL,
                "subscribe_url": settings.ELEFIX_PUSH_SUBSCRIBE_URL,
            },
            "desktop": {
                **app["desktop"],
                "installer_url": settings.DESKTOP_APP_INSTALLER_URL,
                "subscribe_url": settings.ELEFIX_DESKTOP_SUBSCRIBE_URL,
            },
            "login_google": {
                "attivo": bool(settings.SOCIAL_LOGIN_ENABLED and settings.SOCIAL_LOGIN_BASE_URL),
                "provider": settings.SOCIAL_LOGIN_PROVIDERS,
                "policy": settings.SOCIAL_LOGIN_ACCOUNT_POLICY,
                "domini": settings.SOCIAL_LOGIN_ALLOWED_DOMAINS,
            },
            "email_notifiche": {
                "attivo": addons.addon_attivo("email_notifications"),
                "subscribe_url": settings.EMAIL_NOTIFICATIONS_SUBSCRIBE_URL,
            },
            "promemoria_ora": settings.COMUNICAZIONE_PROMEMORIA_ORA,
            "elefix_public_base_url": app["elefix_public_base_url"],
            "slug": app["slug"],
            "contatori": _contatori(),
        })


class CollegaWhatsAppView(APIView):
    """POST /api/comunicazione/gestione/whatsapp/collega/: "Connetti il tuo numero" (§18.4).

    Genera ora l'URL firmato di ELEFIX (vale 15 minuti) e lo restituisce al pannello, che
    ci manda il browser. Al ritorno ELEFIX aggiunge ``?whatsapp_signup=ok``.
    """
    permission_classes = [IsAuthenticated, GestisceComunicazione]

    def post(self, request):
        base = (settings.SITE_URL or request.build_absolute_uri("/")).rstrip("/")
        try:
            return Response(whatsapp.avvia_collegamento(f"{base}/gestione/dashboard?section=comunicazione"))
        except whatsapp.CollegamentoErrore as exc:
            return Response({"code": exc.code, "detail": exc.detail}, status=exc.status)


class AvvisoGestione(serializers.ModelSerializer):
    esiti = serializers.SerializerMethodField()

    class Meta:
        model = Avviso
        fields = ["id", "evento", "tipo", "titolo", "testo", "pubblicato", "notifica", "destinatari", "creato_il", "esiti"]
        read_only_fields = ["destinatari", "creato_il", "esiti"]

    def validate_titolo(self, value):
        value = " ".join(value.split())
        if not value:
            raise serializers.ValidationError("Scrivi un titolo.")
        return value

    def get_esiti(self, avviso):
        q = avviso.notifiche
        return {
            "push": q.filter(esito_push="inviata").count(),
            "whatsapp": q.filter(esito_whatsapp="inviata").count(),
            "email": q.filter(esito_email="inviata").count(),
            "in_coda": q.filter(stato=Notifica.STATO_DA_INVIARE).count(),
        }


class AvvisiGestioneView(APIView):
    """GET/POST /api/comunicazione/gestione/avvisi/?evento=<id>."""
    permission_classes = [IsAuthenticated, GestisceComunicazione]

    def get(self, request):
        q = Avviso.objects.all()
        if str(request.query_params.get("evento") or "").isdigit():
            q = q.filter(evento_id=request.query_params["evento"])
        return Response(AvvisoGestione(q[:100], many=True).data)

    def post(self, request):
        s = AvvisoGestione(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        avviso = servizi.crea_avviso(d["evento"], d["tipo"], d["titolo"], d.get("testo", ""),
                                     notifica=d.get("notifica", True), autore=request.user)
        if not d.get("pubblicato", True):
            avviso.pubblicato = False
            avviso.save(update_fields=["pubblicato"])
        return Response(AvvisoGestione(avviso).data, status=status.HTTP_201_CREATED)


class AvvisoGestioneDettaglioView(APIView):
    """PATCH /api/comunicazione/gestione/avvisi/<id>/ {pubblicato}: si nasconde, non si cancella
    (le notifiche partite restano nello storico)."""
    permission_classes = [IsAuthenticated, GestisceComunicazione]

    def patch(self, request, pk):
        avviso = get_object_or_404(Avviso, pk=pk)
        if "pubblicato" in request.data:
            avviso.pubblicato = bool(request.data.get("pubblicato"))
            avviso.save(update_fields=["pubblicato"])
        return Response(AvvisoGestione(avviso).data)


def anteprima_destinatari(evento):
    return {
        "biglietti": servizi.destinatari(evento).count(),
        "da_entrare": servizi.destinatari(evento, solo_da_entrare=True).count(),
        "whatsapp": servizi.destinatari(evento).filter(
            Q(contatto_whatsapp__consenso_il__isnull=False) & Q(contatto_whatsapp__revocato_il__isnull=True)).count(),
        "app": servizi.destinatari(evento).filter(dispositivi_push__isnull=False).distinct().count(),
    }


class DestinatariView(APIView):
    """GET /api/comunicazione/gestione/destinatari/?evento=<id>: quanti riceverebbero un avviso."""
    permission_classes = [IsAuthenticated, GestisceComunicazione]

    def get(self, request):
        evento = get_object_or_404(Event, pk=request.query_params.get("evento") or 0)
        return Response(anteprima_destinatari(evento))
