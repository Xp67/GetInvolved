"""Pagamento dei biglietti con bonifico (add-on Open Banking, guida §28).

L'ordine "bonifico" tiene i posti per qualche giorno con una causale (il codice
dell'ordine). Con l'add-on ELEFIX legge gli accrediti del conto collegato e li manda
all'istanza (``Movimento``): se causale e importo tornano, i biglietti partono da soli.
Senza add-on, o per i bonifici che non si abbinano, lo staff segna l'ordine come pagato.
"""
from django.conf import settings
from django.db import models


class ImpostazioniBonifico(models.Model):
    """Una riga sola (pk=1): cosa vede chi sceglie il bonifico al checkout."""
    attivo = models.BooleanField(default=False, help_text='Offri il bonifico al checkout')
    intestatario = models.CharField(max_length=140, blank=True, default='')
    iban = models.CharField(max_length=34, blank=True, default='')
    banca = models.CharField(max_length=100, blank=True, default='')
    giorni_per_pagare = models.PositiveSmallIntegerField(default=3)
    aggiornate_il = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'impostazioni del bonifico'
        verbose_name_plural = 'impostazioni del bonifico'

    @classmethod
    def load(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    @property
    def utilizzabile(self):
        return self.attivo and bool(self.iban) and bool(self.intestatario) and self.giorni_per_pagare > 0


class Movimento(models.Model):
    """Un accredito sul conto collegato, come arriva da ELEFIX (§28.3)."""
    ESITO_ABBINATO = 'abbinato'
    ESITO_DA_VERIFICARE = 'da_verificare'
    ESITO_NON_TROVATO = 'non_trovato'
    ESITO_IGNORATO = 'ignorato'
    ESITO_CHOICES = [
        (ESITO_ABBINATO, 'Abbinato a un ordine'),
        (ESITO_DA_VERIFICARE, 'Da verificare (importo o ordine non tornano)'),
        (ESITO_NON_TROVATO, 'Nessun ordine nella causale'),
        (ESITO_IGNORATO, 'Non riguarda i biglietti'),
    ]

    # entry_reference di Enable Banking (o impronta h:...): chiave di idempotenza
    external_id = models.CharField(max_length=255, unique=True)
    ambiente = models.CharField(max_length=10, default='sandbox')
    importo_cents = models.BigIntegerField()
    valuta = models.CharField(max_length=3, default='EUR')
    data_valuta = models.DateField(null=True, blank=True)
    causale = models.TextField(blank=True, default='')
    controparte_nome = models.CharField(max_length=200, blank=True, default='')
    controparte_iban = models.CharField(max_length=34, blank=True, default='')

    ordine = models.ForeignKey('biglietteria.Order', null=True, blank=True, on_delete=models.SET_NULL,
                               related_name='movimenti_bancari')
    esito = models.CharField(max_length=15, choices=ESITO_CHOICES, default=ESITO_NON_TROVATO, db_index=True)
    nota = models.CharField(max_length=300, blank=True, default='')
    ricevuto_il = models.DateTimeField(auto_now_add=True)
    gestito_da = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name='+')
    gestito_il = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-ricevuto_il']
        verbose_name_plural = 'movimenti'

    def __str__(self):
        return f'{self.importo_cents / 100:.2f} {self.valuta} · {self.causale[:40]} · {self.esito}'
