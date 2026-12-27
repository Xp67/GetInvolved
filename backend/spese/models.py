"""Spese dell'evento, con la foto dello scontrino (add-on AI, guida §30, modalità assistiva).

L'importo lo conferma sempre lo staff: l'AI, se attiva, lo propone leggendo la foto
(``importo_proposto``, ``confidenza``) e la proposta resta accanto per controllo.
La foto sta nel database (``BinaryField``): mai in ``/media/``, che è pubblica.
"""
from django.conf import settings
from django.db import models


class Spesa(models.Model):
    CATEGORIA_CHOICES = [
        ('allestimento', 'Allestimento e scenografia'),
        ('musica', 'Musica, DJ e service audio-luci'),
        ('bar', 'Bar e consumazioni'),
        ('locale', 'Locale e permessi'),
        ('sicurezza', 'Sicurezza e personale'),
        ('promozione', 'Promozione e stampa'),
        ('altro', 'Altro'),
    ]

    evento = models.ForeignKey('api.Event', on_delete=models.CASCADE, related_name='spese')
    descrizione = models.CharField(max_length=200)
    categoria = models.CharField(max_length=15, choices=CATEGORIA_CHOICES, default='altro')
    importo_cents = models.PositiveIntegerField()
    valuta = models.CharField(max_length=3, default='EUR')
    data = models.DateField(null=True, blank=True)
    esercente = models.CharField(max_length=120, blank=True, default='')

    foto = models.BinaryField(null=True, blank=True)
    foto_tipo = models.CharField(max_length=30, blank=True, default='')
    # Proposta dell'AI al momento della lettura (None = inserita a mano)
    importo_proposto_cents = models.PositiveIntegerField(null=True, blank=True)
    confidenza = models.FloatField(null=True, blank=True)
    modello = models.CharField(max_length=80, blank=True, default='')

    creata_da = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                  related_name='+')
    creata_il = models.DateTimeField(auto_now_add=True)
    aggiornata_il = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-data', '-creata_il']
        verbose_name_plural = 'spese'

    def __str__(self):
        return f'{self.descrizione} · {self.importo_cents / 100:.2f} {self.valuta}'

    @property
    def ha_foto(self):
        return bool(self.foto)

    @property
    def letta_da_ai(self):
        return self.importo_proposto_cents is not None
