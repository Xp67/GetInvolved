"""Google Business Profile (guida ELEFIX §21): collegamento, scheda pubblica, recensioni.

Tre modelli separati di proposito: quando ELEFIX disattiva l'add-on
(``disconnect-notify``) si cancella il collegamento col refresh_token, ma la scheda
e le recensioni già lette restano consultabili (regola "il lock non sequestra i dati").
"""
from django.db import models


class GoogleBusinessConnection(models.Model):
    """Il collegamento (una sola riga): refresh_token cifrato e la sede Google scelta."""
    VERIFIED = "VERIFIED"
    UNVERIFIED = "UNVERIFIED"
    SUSPENDED = "SUSPENDED"
    UNKNOWN = "UNKNOWN"
    VERIFIED_CHOICES = [(v, v) for v in (VERIFIED, UNVERIFIED, SUSPENDED, UNKNOWN)]

    # Fernet (piattaforma/cifratura.py): nel database non c'è mai il token in chiaro
    refresh_token_cifrato = models.TextField()
    account_id = models.CharField(max_length=100, blank=True, default="")  # accounts/123
    location_id = models.CharField(max_length=100, blank=True, default="")  # locations/456
    location_title = models.CharField(max_length=200, blank=True, default="")
    verified_status = models.CharField(max_length=12, choices=VERIFIED_CHOICES, default=UNKNOWN)
    connected_at = models.DateTimeField(auto_now_add=True)
    last_pull_at = models.DateTimeField(null=True, blank=True)
    last_push_at = models.DateTimeField(null=True, blank=True)
    # Ultimo problema con Google (token revocato, patch rifiutata...), vuoto se tutto bene
    last_error = models.TextField(blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Collegamento Google Business Profile"

    def __str__(self):
        return f"Google Business {self.location_title or self.location_id or '(sede da scegliere)'}"


class SchedaGoogle(models.Model):
    """Dati pubblici dell'organizzatore sincronizzati con la scheda Google (una sola riga).

    ``sync``: stato per gruppo (``profilo`` = nome e descrizione, ``contatti`` = telefono
    e sito) con l'impronta dei valori all'ultima sincronizzazione, così il pull sa se
    è cambiato Google, il pannello o entrambi (last-write-wins per gruppo, §21.6).
    """
    nome = models.CharField(max_length=100, blank=True, default="")
    descrizione = models.TextField(blank=True, default="", max_length=750)  # limite di Google
    telefono = models.CharField(max_length=30, blank=True, default="")
    sito = models.URLField(blank=True, default="")
    sync = models.JSONField(default=dict, blank=True)
    # Valori del pannello sovrascritti da Google in un conflitto (mostrati una volta)
    ultimo_conflitto = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Scheda Google dell'organizzatore"

    def __str__(self):
        return self.nome or "Scheda Google"


class RecensioneGoogle(models.Model):
    """Recensione letta da Google al pull (il pannello legge da qui, non da Google)."""
    review_name = models.CharField(max_length=300, unique=True)  # accounts/1/locations/2/reviews/3
    location_id = models.CharField(max_length=100, db_index=True)
    autore = models.CharField(max_length=200, blank=True, default="")
    voto = models.PositiveSmallIntegerField(null=True, blank=True)  # 1-5, null = non indicato
    testo = models.TextField(blank=True, default="")
    creata_at = models.DateTimeField(null=True, blank=True)
    aggiornata_at = models.DateTimeField(null=True, blank=True)
    risposta = models.TextField(blank=True, default="")
    risposta_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-creata_at", "-id"]
        verbose_name = "Recensione Google"
        verbose_name_plural = "Recensioni Google"

    def __str__(self):
        return f"{self.voto or '?'}★ {self.autore}"
