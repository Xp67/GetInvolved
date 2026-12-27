"""Richieste di fattura per gli ordini dei biglietti (add-on Fatturazione elettronica SDI, guida §16).

Una richiesta per ordine. Con l'add-on lo staff la emette tramite il broker ELEFIX
(fattura elettronica allo SDI); senza, il cliente ha il documento di cortesia non
fiscale e la richiesta resta allo staff, che emette la fattura col suo gestionale e la
segna come emessa. La fattura non sostituisce il titolo fiscale d'accesso (SIAE).
"""
from django.conf import settings
from django.db import models


class RichiestaFattura(models.Model):
    TIPO_AZIENDA = 'azienda'
    TIPO_PRIVATO = 'privato'
    TIPO_CHOICES = [(TIPO_AZIENDA, 'Azienda o professionista (P.IVA)'), (TIPO_PRIVATO, 'Privato (codice fiscale)')]

    STATO_RICHIESTA = 'richiesta'
    STATO_INVIATA = 'inviata'
    STATO_CONSEGNATA = 'consegnata'
    STATO_SCARTATA = 'scartata'
    STATO_EMESSA_FUORI = 'emessa_fuori'
    STATO_ANNULLATA = 'annullata'
    STATO_CHOICES = [
        (STATO_RICHIESTA, 'Da emettere'),
        (STATO_INVIATA, 'Inviata allo SDI'),
        (STATO_CONSEGNATA, 'Emessa (SDI)'),
        (STATO_SCARTATA, 'Scartata dallo SDI: da correggere'),
        (STATO_EMESSA_FUORI, 'Emessa fuori dal sito'),
        (STATO_ANNULLATA, 'Annullata'),
    ]
    # Il cliente può ancora correggere i dati
    STATI_MODIFICABILI = (STATO_RICHIESTA, STATO_SCARTATA)
    # La fattura c'è (per la nota di credito)
    STATI_EMESSA = (STATO_CONSEGNATA, STATO_EMESSA_FUORI)

    NC_NESSUNA = ''
    NC_INVIATA = 'inviata'
    NC_CONSEGNATA = 'consegnata'
    NC_SCARTATA = 'scartata'
    NC_EMESSA_FUORI = 'emessa_fuori'
    NC_CHOICES = [
        (NC_NESSUNA, 'Nessuna'),
        (NC_INVIATA, 'Nota di credito inviata allo SDI'),
        (NC_CONSEGNATA, 'Nota di credito emessa (SDI)'),
        (NC_SCARTATA, 'Nota di credito scartata'),
        (NC_EMESSA_FUORI, 'Nota di credito emessa fuori dal sito'),
    ]

    order = models.OneToOneField('biglietteria.Order', on_delete=models.CASCADE, related_name='richiesta_fattura')
    tipo = models.CharField(max_length=10, choices=TIPO_CHOICES)
    # Ragione sociale, oppure nome e cognome del privato
    denominazione = models.CharField(max_length=160)
    partita_iva = models.CharField(max_length=20, blank=True, default='')
    codice_fiscale = models.CharField(max_length=16, blank=True, default='')
    codice_destinatario = models.CharField(max_length=7, blank=True, default='')
    pec = models.EmailField(blank=True, default='')
    indirizzo = models.CharField(max_length=200)
    cap = models.CharField(max_length=10)
    comune = models.CharField(max_length=100)
    provincia = models.CharField(max_length=2, blank=True, default='')
    nazione = models.CharField(max_length=2, default='IT')

    stato = models.CharField(max_length=15, choices=STATO_CHOICES, default=STATO_RICHIESTA, db_index=True)
    # Fattura sul broker ELEFIX (vuoto = emessa a mano o non ancora emessa)
    elefix_invoice_id = models.CharField(max_length=100, blank=True, default='', db_index=True)
    # Numero della fattura: da ELEFIX o scritto dallo staff per quelle emesse fuori
    numero = models.CharField(max_length=40, blank=True, default='')
    nota_credito_stato = models.CharField(max_length=15, choices=NC_CHOICES, blank=True, default=NC_NESSUNA)
    nota_credito_id = models.CharField(max_length=100, blank=True, default='', db_index=True)
    nota_credito_numero = models.CharField(max_length=40, blank=True, default='')
    # [{"at", "event", "notice_type", "invoice_id"}], le notifiche SDI più recenti in fondo
    notifiche = models.JSONField(default=list, blank=True)
    ultimo_errore = models.TextField(blank=True, default='')

    richiesta_il = models.DateTimeField(auto_now_add=True)
    aggiornata_il = models.DateTimeField(auto_now=True)
    emessa_il = models.DateTimeField(null=True, blank=True)
    gestita_da = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name='+')

    class Meta:
        ordering = ['-richiesta_il']
        verbose_name = 'richiesta di fattura'
        verbose_name_plural = 'richieste di fattura'

    def __str__(self):
        return f'Fattura ordine {self.order.reference} · {self.denominazione} · {self.stato}'

    @property
    def serve_nota_credito(self):
        """Ordine rimborsato (anche in parte) dopo che la fattura è stata emessa."""
        return (self.stato in self.STATI_EMESSA and self.order.refunded_cents > 0
                and self.nota_credito_stato in (self.NC_NESSUNA, self.NC_SCARTATA))
