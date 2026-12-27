"""API delle amicizie (docs/AMICI.md). Espongono solo nickname e avatar: mai email, nome, username, id utente."""


from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from giochi.limiti import JWTFacoltativo
from giochi.models import ProfiloGiocatore
from giochi.nickname import normalizza

from . import servizi
from .conf import valore
from .models import RichiestaAmicizia as R


class _Limite(SimpleRateThrottle):
    chiave_limite = ""
    per_ip = False

    def get_rate(self):
        return valore("LIMITI")[self.chiave_limite]

    def get_cache_key(self, request, view):
        if self.per_ip:
            ident = self.get_ident(request)
        elif request.user and request.user.is_authenticated:
            ident = f"u{request.user.pk}"
        else:
            return None
        return f"amici:{self.chiave_limite}:{ident}"


class CercaUtente(_Limite):
    scope = chiave_limite = "cerca_utente"


class InvitoIP(_Limite):
    scope = chiave_limite = "invito_ip"
    per_ip = True


class ScritturaUtente(_Limite):
    scope = chiave_limite = "scrittura_utente"

    def allow_request(self, request, view):
        if request.method in ("GET", "HEAD", "OPTIONS"):
            return True
        return super().allow_request(request, view)


def errore(p):
    return Response({"codice": p.codice, "errore": p.messaggio}, status=p.stato)


def persona(request, utente):
    """Quello che si vede di un altro utente: nickname e avatar, nient'altro."""
    profilo = getattr(utente, "profilo_giochi", None)
    avatar = getattr(utente, "avatar", None)
    return {
        "nickname": profilo.nickname if profilo else None,
        "avatar": request.build_absolute_uri(avatar.url) if avatar else None,
    }


def _con_profilo(qs):
    return qs.select_related("da__profilo_giochi", "a__profilo_giochi")


def riepilogo(request):
    io = request.user
    profilo = ProfiloGiocatore.objects.filter(utente=io).first()
    amici = sorted(
        (
            {"id": r.pk, **persona(request, r.altro(io)), "dal": r.risposta_il}
            for r in _con_profilo(servizi.amicizie_di(io))
        ),
        key=lambda v: normalizza(v["nickname"] or ""),
    )
    ricevute = [
        {"id": r.pk, **persona(request, r.da), "creata_il": r.creata_il}
        for r in _con_profilo(R.objects.filter(a=io, stato=R.IN_ATTESA))
    ]
    inviate = [
        {"id": r.pk, **persona(request, r.a), "creata_il": r.creata_il}
        for r in _con_profilo(R.objects.filter(da=io, stato=R.IN_ATTESA))
    ]
    return {
        "nickname": profilo.nickname if profilo else None,
        # Il link d'invito c'è solo con il nickname: è il nome che vede chi lo apre.
        "invito": {"codice": servizi.codice_di(io).codice} if profilo else None,
        "amici": amici,
        "ricevute": ricevute,
        "inviate": inviate,
    }


class Base(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScritturaUtente]

    def handle_exception(self, exc):
        if isinstance(exc, servizi.Problema):
            return errore(exc)
        return super().handle_exception(exc)


class RiepilogoView(Base):
    """GET: amici, richieste ricevute e inviate, link d'invito."""

    def get(self, request):
        return Response(riepilogo(request))


class RichiesteView(Base):
    """POST {nickname}: manda una richiesta (o accetta quella reciproca)."""

    def post(self, request):
        testo = request.data.get("nickname") if isinstance(request.data, dict) else None
        if not isinstance(testo, str) or not testo.strip():
            return Response({"codice": "nickname", "errore": "Scrivi il nickname."}, status=status.HTTP_400_BAD_REQUEST)
        profilo = (
            ProfiloGiocatore.objects.filter(nickname_normalizzato=normalizza(testo), escluso_classifiche=False)
            .select_related("utente").first()
        )
        if profilo is None or not profilo.utente.is_active:
            return Response({"codice": "non_trovato", "errore": "Nessun giocatore con questo nickname."}, status=status.HTTP_404_NOT_FOUND)
        r, esito = servizi.manda(request.user, profilo.utente)
        return Response(
            {"esito": esito, "richiesta": r.pk, "persona": persona(request, profilo.utente)},
            status=status.HTTP_201_CREATED if esito == "inviata" else status.HTTP_200_OK,
        )


class AccettaView(Base):
    def post(self, request, pk):
        servizi.accetta(request.user, pk)
        return Response(riepilogo(request))


class RifiutaView(Base):
    def post(self, request, pk):
        servizi.rifiuta(request.user, pk)
        return Response(riepilogo(request))


class RichiestaView(Base):
    """DELETE: annulla una richiesta mandata."""

    def delete(self, request, pk):
        servizi.annulla(request.user, pk)
        return Response(riepilogo(request))


class AmiciziaView(Base):
    """DELETE: toglie un amico."""

    def delete(self, request, pk):
        servizi.togli(request.user, pk)
        return Response(riepilogo(request))


class CercaView(Base):
    """GET ?q=: giocatori per nickname esatto o per prefisso (da 3 caratteri)."""

    throttle_classes = [CercaUtente]

    def get(self, request):
        testo = request.query_params.get("q", "")
        if len(normalizza(testo)) > 16:
            return Response([])
        io = request.user
        risultati = []
        for profilo in servizi.cerca(io, testo):
            risultati.append({**persona(request, profilo.utente), "relazione": servizi.relazione(io, profilo.utente)})
        return Response(risultati)


class InvitoView(Base):
    """GET (pubblico): di chi è il link. POST (con accesso): diventa amico di chi l'ha condiviso."""

    authentication_classes = [JWTFacoltativo]
    throttle_classes = [InvitoIP, ScritturaUtente]

    def get_permissions(self):
        return [AllowAny()] if self.request.method == "GET" else [IsAuthenticated()]

    def get(self, request, codice):
        padrone = servizi.proprietario(codice)
        if padrone is None:
            return Response({"codice": "invito_non_valido", "errore": "Questo link d'invito non funziona più."}, status=status.HTTP_404_NOT_FOUND)
        io = request.user if request.user.is_authenticated else None
        return Response({
            "persona": persona(request, padrone),
            "relazione": servizi.relazione(io, padrone) if io else None,
            "nickname_mio": bool(io and servizi.ha_nickname(io)) if io else None,
        })

    def post(self, request, codice):
        r, esito = servizi.usa_invito(request.user, codice)
        return Response({"esito": esito, "persona": persona(request, r.altro(request.user))})


class RigeneraInvitoView(Base):
    """POST: un nuovo codice d'invito; il link vecchio smette di funzionare."""

    def post(self, request):
        servizi.richiedi_nickname(request.user)
        return Response({"codice": servizi.rigenera(request.user).codice})



