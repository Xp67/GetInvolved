"""API del pannello (``/api/giochi/gestione/``): i giochi e gli obiettivi di comunità di un evento.

Permesso ``games.manage`` (solo Super Admin in partenza, come gli altri del sito). Un gioco si
aggiunge all'evento dal catalogo (``catalogo.py``), si accende e si spegne; non si cancella,
perché porta con sé partite e classifica. Gli obiettivi si creano, si modificano e si
eliminano, con i loro traguardi (la lista dei traguardi si riscrive tutta a ogni salvataggio).
"""

from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import Event
from api.permission_registry import Perms

from . import catalogo, servizi
from .models import Gioco, ObiettivoComunita, Partita, Traguardo


class GestisceGiochi(BasePermission):
    message = "Serve il permesso di gestire i giochi dell'evento."

    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and (u.is_super_admin or u.has_app_permission(Perms.GAMES_MANAGE)))


PERMESSI = [IsAuthenticated, GestisceGiochi]


# ── Serializer ──

class GiocoGestione(serializers.ModelSerializer):
    partite_valide = serializers.IntegerField(read_only=True)
    giocatori = serializers.IntegerField(read_only=True)
    nel_catalogo = serializers.SerializerMethodField()
    sul_sito = serializers.SerializerMethodField()

    class Meta:
        model = Gioco
        fields = [
            "id", "evento", "slug", "nome", "attivo", "modalita_classifica", "punteggio_max", "caramelle_max_partita",
            "peso_caramella", "verificatore", "creato_il", "partite_valide", "giocatori", "nel_catalogo", "sul_sito",
        ]
        read_only_fields = [f for f in fields if f not in ("nome", "attivo")]

    def get_nel_catalogo(self, g):
        return catalogo.definizione(g.slug) is not None

    def get_sul_sito(self, g):
        return catalogo.SUL_SITO.get(g.slug, "in_arrivo")


class TraguardoGestione(serializers.ModelSerializer):
    class Meta:
        model = Traguardo
        fields = ["soglia", "premio", "premio_nascosto"]


class ObiettivoGestione(serializers.ModelSerializer):
    traguardi = TraguardoGestione(many=True, required=False)
    gioco = serializers.PrimaryKeyRelatedField(queryset=Gioco.objects.all(), allow_null=True, required=False)
    valore = serializers.SerializerMethodField()

    class Meta:
        model = ObiettivoComunita
        fields = [
            "id", "evento", "titolo", "descrizione", "gioco", "metrica", "soglia", "inizio", "fine", "premio",
            "premio_nascosto", "attivo", "ordine", "traguardi", "valore",
        ]
        read_only_fields = ["id", "evento", "valore"]

    def get_valore(self, o):
        return servizi.valore_obiettivo(o)

    def validate_gioco(self, gioco):
        evento = self.context["evento"]
        if gioco is not None and gioco.evento_id != evento.pk:
            raise serializers.ValidationError("Il gioco è di un altro evento.")
        return gioco

    def validate_traguardi(self, traguardi):
        soglie = [t["soglia"] for t in traguardi]
        if len(set(soglie)) != len(soglie):
            raise serializers.ValidationError("Due traguardi hanno la stessa soglia.")
        return traguardi

    def validate(self, dati):
        inizio = dati.get("inizio", getattr(self.instance, "inizio", None))
        fine = dati.get("fine", getattr(self.instance, "fine", None))
        if inizio and fine and inizio >= fine:
            raise serializers.ValidationError({"fine": "L'obiettivo deve finire dopo l'inizio."})
        soglia = dati.get("soglia", getattr(self.instance, "soglia", None))
        for t in dati.get("traguardi", []):
            if soglia and t["soglia"] >= soglia:
                raise serializers.ValidationError({"traguardi": "Ogni traguardo deve stare sotto la soglia dell'obiettivo."})
        return dati

    def _traguardi(self, obiettivo, traguardi):
        if traguardi is None:
            return
        obiettivo.traguardi.all().delete()
        Traguardo.objects.bulk_create([Traguardo(obiettivo=obiettivo, **t) for t in traguardi])

    @transaction.atomic
    def create(self, dati):
        traguardi = dati.pop("traguardi", [])
        obiettivo = ObiettivoComunita.objects.create(evento=self.context["evento"], **dati)
        self._traguardi(obiettivo, traguardi)
        return obiettivo

    @transaction.atomic
    def update(self, obiettivo, dati):
        traguardi = dati.pop("traguardi", None)
        obiettivo = super().update(obiettivo, dati)
        self._traguardi(obiettivo, traguardi)
        return obiettivo


def giochi_con_numeri(evento):
    return (
        Gioco.objects.filter(evento=evento)
        .annotate(
            partite_valide=Count("partite", filter=Q(partite__stato=Partita.VALIDA)),
            giocatori=Count("partite__utente", filter=Q(partite__stato=Partita.VALIDA), distinct=True),
        )
        .order_by("nome")
    )


# ── Viste ──

class Catalogo(APIView):
    """GET: i giochi che si possono aggiungere a un evento."""

    permission_classes = PERMESSI

    def get(self, request):
        return Response(catalogo.voci())


class GiochiEvento(APIView):
    """GET: i giochi dell'evento, con partite e giocatori. POST ``{"slug": "zucco"}``: aggiunge un gioco del catalogo."""

    permission_classes = PERMESSI

    def get(self, request, evento_id):
        evento = get_object_or_404(Event, pk=evento_id)
        return Response(GiocoGestione(giochi_con_numeri(evento), many=True).data)

    def post(self, request, evento_id):
        evento = get_object_or_404(Event, pk=evento_id)
        slug = str(request.data.get("slug") or "").strip()
        if catalogo.definizione(slug) is None:
            return Response({"codice": "fuori_catalogo", "errore": "Questo gioco non è nel catalogo del sito."}, status=status.HTTP_400_BAD_REQUEST)
        gioco, creato = catalogo.crea_nell_evento(evento, slug)
        if not creato:
            return Response({"codice": "gia_presente", "errore": "Il gioco c'è già in questo evento."}, status=status.HTTP_409_CONFLICT)
        return Response(GiocoGestione(giochi_con_numeri(evento).get(pk=gioco.pk)).data, status=status.HTTP_201_CREATED)


class GiocoDettaglio(APIView):
    """PATCH: accende o spegne il gioco (``attivo``) o ne cambia il nome."""

    permission_classes = PERMESSI

    def patch(self, request, pk):
        gioco = get_object_or_404(Gioco, pk=pk)
        dati = GiocoGestione(gioco, data=request.data, partial=True)
        dati.is_valid(raise_exception=True)
        dati.save()
        return Response(GiocoGestione(giochi_con_numeri(gioco.evento_id).get(pk=gioco.pk)).data)


class ObiettiviEvento(APIView):
    """GET: gli obiettivi di comunità dell'evento (anche spenti). POST: ne crea uno."""

    permission_classes = PERMESSI

    def get(self, request, evento_id):
        evento = get_object_or_404(Event, pk=evento_id)
        obiettivi = ObiettivoComunita.objects.filter(evento=evento).prefetch_related("traguardi")
        return Response(ObiettivoGestione(obiettivi, many=True, context={"evento": evento}).data)

    def post(self, request, evento_id):
        evento = get_object_or_404(Event, pk=evento_id)
        dati = ObiettivoGestione(data=request.data, context={"evento": evento})
        dati.is_valid(raise_exception=True)
        obiettivo = dati.save()
        return Response(ObiettivoGestione(obiettivo, context={"evento": evento}).data, status=status.HTTP_201_CREATED)


class ObiettivoDettaglio(APIView):
    """PATCH: modifica l'obiettivo (con ``traguardi`` riscrive la lista). DELETE: lo elimina."""

    permission_classes = PERMESSI

    def patch(self, request, pk):
        obiettivo = get_object_or_404(ObiettivoComunita.objects.select_related("evento"), pk=pk)
        contesto = {"evento": obiettivo.evento}
        dati = ObiettivoGestione(obiettivo, data=request.data, partial=True, context=contesto)
        dati.is_valid(raise_exception=True)
        dati.save()
        return Response(ObiettivoGestione(obiettivo, context=contesto).data)

    def delete(self, request, pk):
        get_object_or_404(ObiettivoComunita, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
