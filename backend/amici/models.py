import secrets

from django.conf import settings
from django.db import models
from django.db.models import Q

ALFABETO = "abcdefghjkmnpqrstuvwxyz23456789"  # senza 0/o, 1/l/i: si legge e si detta bene


def nuovo_codice():
    """Codice del link d'invito: 10 caratteri, circa 50 bit, non indovinabile."""
    return "".join(secrets.choice(ALFABETO) for _ in range(10))


class RichiestaAmicizia(models.Model):
    """Una richiesta di amicizia. L'amicizia è la richiesta accettata: vale nei due versi."""

    IN_ATTESA = "in_attesa"
    ACCETTATA = "accettata"
    RIFIUTATA = "rifiutata"
    ANNULLATA = "annullata"
    RIMOSSA = "rimossa"
    STATI = [
        (IN_ATTESA, "In attesa"),
        (ACCETTATA, "Accettata (amici)"),
        (RIFIUTATA, "Rifiutata"),
        (ANNULLATA, "Annullata da chi l'ha mandata"),
        (RIMOSSA, "Amicizia tolta"),
    ]
    # Gli stati in cui la coppia è "occupata": niente altre richieste fra i due.
    APERTI = (IN_ATTESA, ACCETTATA)

    VIA_RICERCA = "ricerca"
    VIA_INVITO = "invito"
    VIE = [(VIA_RICERCA, "Ricerca per nickname"), (VIA_INVITO, "Link d'invito")]

    da = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="richieste_amicizia_inviate")
    a = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="richieste_amicizia_ricevute")
    stato = models.CharField(max_length=10, choices=STATI, default=IN_ATTESA, db_index=True)
    via = models.CharField(max_length=10, choices=VIE, default=VIA_RICERCA)
    creata_il = models.DateTimeField(auto_now_add=True, db_index=True)
    risposta_il = models.DateTimeField(null=True, blank=True, help_text="Accettata, rifiutata o annullata.")
    chiusa_il = models.DateTimeField(null=True, blank=True, help_text="Amicizia tolta.")

    class Meta:
        verbose_name = "richiesta di amicizia"
        verbose_name_plural = "richieste di amicizia"
        ordering = ["-creata_il"]
        constraints = [
            models.CheckConstraint(condition=~Q(da=models.F("a")), name="amici_non_a_se_stessi"),
            models.UniqueConstraint(
                fields=["da", "a"], condition=Q(stato__in=["in_attesa", "accettata"]), name="amici_una_richiesta_aperta"
            ),
        ]
        indexes = [
            models.Index(fields=["da", "stato"]),
            models.Index(fields=["a", "stato"]),
        ]

    def __str__(self):
        return f"{self.da_id} → {self.a_id} · {self.stato}"

    def altro(self, utente):
        return self.a if self.da_id == utente.pk else self.da


class CodiceInvito(models.Model):
    """Il link d'invito personale: /amici/invito/<codice>. Chi lo apre diventa amico con un clic."""

    utente = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="codice_invito_amici")
    codice = models.CharField(max_length=16, unique=True, default=nuovo_codice)
    creato_il = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "link d'invito"
        verbose_name_plural = "link d'invito"

    def __str__(self):
        return self.codice
