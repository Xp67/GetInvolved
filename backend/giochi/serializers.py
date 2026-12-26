import json

from rest_framework import serializers

from .conf import valore
from .models import Gioco, ProfiloGiocatore
from .nickname import errore_nickname, normalizza, pulisci


class GiocoPubblico(serializers.ModelSerializer):
    class Meta:
        model = Gioco
        fields = ["slug", "nome", "attivo", "modalita_classifica", "punteggio_min", "punteggio_max", "durata_min_s", "durata_max_s"]


class Profilo(serializers.ModelSerializer):
    class Meta:
        model = ProfiloGiocatore
        fields = ["nickname"]

    def validate_nickname(self, testo):
        testo = pulisci(testo)
        utente = self.context["request"].user
        motivo = errore_nickname(testo, utente)
        if motivo:
            raise serializers.ValidationError(motivo)
        preso = ProfiloGiocatore.objects.filter(nickname_normalizzato=normalizza(testo)).exclude(utente=utente)
        if preso.exists():
            raise serializers.ValidationError("Questo nickname è già usato.")
        return testo


class Risultato(serializers.Serializer):
    token = serializers.CharField(max_length=500)
    punteggio = serializers.IntegerField()
    durata = serializers.FloatField(required=False, min_value=0, help_text="Secondi di gioco secondo il gioco.")
    caramelle = serializers.IntegerField(required=False, min_value=0, default=0)
    dati = serializers.JSONField(required=False, default=dict)

    def validate_dati(self, dati):
        if not isinstance(dati, dict):
            raise serializers.ValidationError("Deve essere un oggetto JSON.")
        if len(json.dumps(dati, separators=(",", ":"))) > valore("DATI_MAX_BYTE"):
            raise serializers.ValidationError("Dati della partita troppo grandi.")
        return dati
