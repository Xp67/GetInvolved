from datetime import timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from . import servizi
from . import token as firma_token
from .conf import valore
from .evento import evento_della_richiesta, riassunto
from .limiti import AvvioIP, AvvioUtente, JWTFacoltativo, RisultatoIP, RisultatoUtente
from .models import Gioco, ObiettivoComunita, Partita, ProfiloGiocatore
from .serializers import GiocoPubblico, Profilo, Risultato
from .verificatori import VERIFICATORI, Rifiuto


def errore(codice, messaggio, stato_http):
    return Response({"codice": codice, "errore": messaggio}, status=stato_http)


NESSUN_EVENTO = "Nessun evento in vetrina: i giochi riaprono con il prossimo evento."


def nessun_evento():
    return errore("nessun_evento", NESSUN_EVENTO, status.HTTP_404_NOT_FOUND)


def gioco_inesistente():
    return errore("gioco_inesistente", "Questo gioco non c'è nell'evento.", status.HTTP_404_NOT_FOUND)


def ip_di(request):
    # Lo stesso IP che usano i limiti di DRF (REMOTE_ADDR, già corretto da RealClientIpMiddleware).
    return AvvioIP().get_ident(request) or None


class ElencoGiochi(APIView):
    """GET: i giochi attivi dell'evento in vetrina (lista vuota senza evento). Pubblico."""

    authentication_classes = [JWTFacoltativo]
    permission_classes = [AllowAny]

    def get(self, request):
        evento = evento_della_richiesta(request)
        if evento is None:
            return Response([])
        return Response(GiocoPubblico(Gioco.objects.filter(evento=evento, attivo=True), many=True).data)


class EventoGiochi(APIView):
    """GET: l'evento di cui il sito mostra giochi e classifiche (``{"evento": null}`` se non c'è). Pubblico."""

    authentication_classes = [JWTFacoltativo]
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"evento": riassunto(evento_della_richiesta(request))})


class ProfiloView(APIView):
    """GET / PUT: il nickname pubblico dell'utente."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        profilo = ProfiloGiocatore.objects.filter(utente=request.user).first()
        return Response({"nickname": profilo.nickname if profilo else None})

    def put(self, request):
        profilo = ProfiloGiocatore.objects.filter(utente=request.user).first()
        dati = Profilo(profilo, data=request.data, context={"request": request})
        dati.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                dati.save(utente=request.user)
        except IntegrityError:
            return errore("nickname_usato", "Questo nickname è già usato.", status.HTTP_400_BAD_REQUEST)
        return Response({"nickname": dati.instance.nickname})

    patch = put


class AvvioPartita(APIView):
    """POST: apre una partita e ritorna il token firmato. Serve un utente registrato con un nickname."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [AvvioUtente, AvvioIP]

    def post(self, request, slug):
        # Si gioca solo nell'evento in vetrina, anche lo staff.
        from vetrina.services import showcase_event

        evento = showcase_event()
        if evento is None:
            return nessun_evento()
        gioco = Gioco.objects.filter(evento=evento, slug=slug, attivo=True).first()
        if gioco is None:
            return errore("gioco_inesistente", "Questo gioco non c'è nell'evento o è spento.", status.HTTP_404_NOT_FOUND)
        utente = request.user
        if not ProfiloGiocatore.objects.filter(utente=utente).exists():
            return errore("nickname_mancante", "Scegli un nickname prima di giocare.", status.HTTP_409_CONFLICT)

        adesso = timezone.now()
        ip = ip_di(request)
        mie = Partita.objects.filter(gioco=gioco, utente=utente)
        if mie.filter(iniziata_il__gte=adesso - timedelta(minutes=1)).count() >= gioco.partite_max_minuto:
            return errore("troppe_partite", "Troppe partite in un minuto: riprova tra poco.", status.HTTP_429_TOO_MANY_REQUESTS)
        if mie.filter(iniziata_il__gte=adesso - timedelta(days=1)).count() >= gioco.partite_max_giorno:
            return errore("troppe_partite", "Hai raggiunto il limite di partite di oggi.", status.HTTP_429_TOO_MANY_REQUESTS)
        if ip and Partita.objects.filter(ip=ip, iniziata_il__gte=adesso - timedelta(days=1)).count() >= valore("PARTITE_MAX_IP_GIORNO"):
            return errore("troppe_partite", "Troppe partite da questa rete oggi.", status.HTTP_429_TOO_MANY_REQUESTS)

        scade = adesso + timedelta(seconds=gioco.durata_max_s + valore("MARGINE_TOKEN_S"))
        partita = Partita.objects.create(gioco=gioco, utente=utente, ip=ip, scade_il=scade)
        return Response(
            {"partita": partita.pk, "token": firma_token.firma(partita), "seme": partita.seme, "scade_il": partita.scade_il},
            status=status.HTTP_201_CREATED,
        )


class InvioRisultato(APIView):
    """POST: chiude la partita del token con il suo risultato, dopo i controlli del server."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [RisultatoUtente, RisultatoIP]

    def post(self, request):
        dati = Risultato(data=request.data)
        dati.is_valid(raise_exception=True)
        r = dati.validated_data

        try:
            id_partita, token_id = firma_token.leggi_senza_scadenza(r["token"])
        except firma_token.TokenNonValido:
            return errore("token_non_valido", "Token di partita non valido.", status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            partita = (
                Partita.objects.select_for_update().select_related("gioco").filter(pk=id_partita, token_id=token_id).first()
            )
            if partita is None or partita.utente_id != request.user.pk:
                # Stessa risposta per token di altri: non diciamo che la partita esiste.
                return errore("token_non_valido", "Token di partita non valido.", status.HTTP_400_BAD_REQUEST)
            if partita.stato != Partita.APERTA:
                return errore("token_usato", "Questa partita è già stata inviata.", status.HTTP_409_CONFLICT)

            gioco = partita.gioco
            adesso = timezone.now()
            max_age = gioco.durata_max_s + valore("MARGINE_TOKEN_S")
            scaduto = adesso > partita.scade_il
            if not scaduto:
                try:
                    firma_token.leggi(r["token"], max_age=max_age)
                except firma_token.TokenScaduto:
                    scaduto = True
            if scaduto:
                partita.stato = Partita.SCADUTA
                partita.terminata_il = adesso
                partita.save(update_fields=["stato", "terminata_il"])
                return errore("token_scaduto", "La partita è scaduta.", status.HTTP_410_GONE)

            partita.terminata_il = adesso
            partita.durata_misurata_s = (adesso - partita.iniziata_il).total_seconds()
            partita.durata_dichiarata_s = r.get("durata")
            partita.punteggio = r["punteggio"]
            partita.caramelle = r["caramelle"]
            partita.dati = r["dati"]

            try:
                partita.verificata = self.controlla(partita, r)
            except Rifiuto as rifiuto:
                partita.stato = Partita.RIFIUTATA
                partita.motivo = f"{rifiuto.codice}: {rifiuto.messaggio}"[:200]
                partita.save()
                return errore(rifiuto.codice, rifiuto.messaggio, status.HTTP_422_UNPROCESSABLE_ENTITY)

            partita.stato = Partita.VALIDA
            partita.save()
            migliore, record = servizi.aggiorna_migliore(partita)

        return Response({
            "partita": partita.pk,
            "stato": partita.stato,
            "punteggio": partita.punteggio,
            "caramelle_nel_cesto": partita.caramelle * gioco.peso_caramella,
            "punteggio_classifica": migliore.punteggio if migliore else None,
            "record_personale": record,
            "verificata": partita.verificata,
        })

    @staticmethod
    def controlla(partita, r):
        """Controlli comuni a tutti i giochi, poi quello specifico del gioco. Solleva Rifiuto."""
        gioco = partita.gioco
        tolleranza = valore("TOLLERANZA_DURATA_S")
        misurata = partita.durata_misurata_s
        dichiarata = r.get("durata")

        if misurata < gioco.durata_min_s or (dichiarata is not None and dichiarata < gioco.durata_min_s):
            raise Rifiuto("durata_breve", "Partita troppo breve.")
        if dichiarata is not None and dichiarata > misurata + tolleranza:
            raise Rifiuto("durata_incoerente", "La partita dura più del tempo passato.")
        if not gioco.punteggio_min <= r["punteggio"] <= gioco.punteggio_max:
            raise Rifiuto("punteggio_fuori_limiti", "Punteggio fuori dai limiti del gioco.")
        if r["caramelle"] > gioco.caramelle_max_partita:
            raise Rifiuto("caramelle_fuori_limiti", "Caramelle fuori dai limiti del gioco.")

        if gioco.verificatore:
            verifica = VERIFICATORI.get(gioco.verificatore)
            if verifica is None:
                raise Rifiuto("configurazione", "Gioco configurato male: avvisa gli organizzatori.")
            return bool(verifica(partita, r, tolleranza))
        return False


class ClassificaView(APIView):
    """GET: una pagina della classifica del gioco più la posizione dell'utente, se ha fatto l'accesso. Pubblico.

    ``ambito=amici`` (con accesso): solo l'utente e i suoi amici, con le posizioni contate fra loro.
    """

    authentication_classes = [JWTFacoltativo]
    permission_classes = [AllowAny]

    def get(self, request, slug):
        evento = evento_della_richiesta(request)
        if evento is None:
            return nessun_evento()
        gioco = Gioco.objects.filter(evento=evento, slug=slug).first()
        if gioco is None:
            return gioco_inesistente()
        try:
            n = int(request.query_params.get("n", 10))
        except ValueError:
            n = 10
        n = max(1, min(n, valore("CLASSIFICA_MAX_N")))
        try:
            offset = max(0, int(request.query_params.get("offset", 0)))
        except ValueError:
            offset = 0
        periodo = request.query_params.get("periodo", "sempre")
        if periodo not in ("sempre", "settimana"):
            return errore("periodo", "Periodo: sempre o settimana.", status.HTTP_400_BAD_REQUEST)
        ambito = request.query_params.get("ambito", "generale")
        if ambito not in ("generale", "amici"):
            return errore("ambito", "Ambito: generale o amici.", status.HTTP_400_BAD_REQUEST)
        solo = None
        if ambito == "amici":
            if not request.user.is_authenticated:
                return errore("accesso", "Accedi per vedere la classifica dei tuoi amici.", status.HTTP_401_UNAUTHORIZED)
            from amici.servizi import amici_ids

            solo = amici_ids(request.user) | {request.user.pk}
        dati = servizi.classifica(gioco, n=n, periodo=periodo, utente=request.user, offset=offset, solo_utenti=solo, ambito=ambito)
        dati["evento"] = riassunto(evento)
        return Response(dati)


class ObiettiviView(APIView):
    """GET: avanzamento degli obiettivi di comunità attivi dell'evento in vetrina
    (?gioco=slug per quelli di un gioco più i globali; lista vuota senza evento). Pubblico."""

    authentication_classes = [JWTFacoltativo]
    permission_classes = [AllowAny]

    def get(self, request):
        evento = evento_della_richiesta(request)
        if evento is None:
            return Response([])
        obiettivi = (
            ObiettivoComunita.objects.filter(evento=evento, attivo=True).select_related("gioco").prefetch_related("traguardi")
        )
        slug = request.query_params.get("gioco")
        if slug:
            obiettivi = obiettivi.filter(gioco__slug=slug) | obiettivi.filter(gioco__isnull=True)
        return Response([servizi.avanzamento(o) for o in obiettivi.distinct()])
