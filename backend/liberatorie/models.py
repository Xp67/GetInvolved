"""Liberatorie dell'evento legate ai biglietti (add-on Firma elettronica SES, guida §27).

- **Foto e video**: consenso alle riprese della serata e all'uso delle foto (contest
  dei travestimenti compreso).
- **Minori**: consenso di un genitore per un titolare minorenne, se l'evento li ammette.

Con l'add-on il titolare firma online con OTP (``metodo='ses'``); senza, scarica il PDF,
lo firma a mano e carica la copia firmata, che lo staff verifica (``metodo='manuale'``).
I documenti stanno nel database (``BinaryField``): mai in ``/media/``, che è pubblica,
e così finiscono nel backup notturno di ELEFIX.
"""
import uuid

from django.conf import settings
from django.db import models

from . import testi


class ImpostazioniLiberatorie(models.Model):
    evento = models.OneToOneField('api.Event', on_delete=models.CASCADE, related_name='impostazioni_liberatorie')
    foto_video_attiva = models.BooleanField(default=False)
    testo_foto_video = models.TextField(default=testi.FOTO_VIDEO)
    minori_ammessi = models.BooleanField(default=False)
    testo_minori = models.TextField(default=testi.MINORI)
    aggiornate_il = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'impostazioni delle liberatorie'
        verbose_name_plural = 'impostazioni delle liberatorie'

    def tipi_attivi(self):
        tipi = []
        if self.foto_video_attiva:
            tipi.append(Liberatoria.TIPO_FOTO_VIDEO)
        if self.minori_ammessi:
            tipi.append(Liberatoria.TIPO_MINORI)
        return tipi

    def testo(self, tipo):
        return self.testo_foto_video if tipo == Liberatoria.TIPO_FOTO_VIDEO else self.testo_minori


class Liberatoria(models.Model):
    TIPO_FOTO_VIDEO = 'foto_video'
    TIPO_MINORI = 'minori'
    TIPO_CHOICES = [(TIPO_FOTO_VIDEO, 'Liberatoria foto e video'), (TIPO_MINORI, 'Consenso del genitore (minorenni)')]

    METODO_SES = 'ses'
    METODO_MANUALE = 'manuale'
    METODO_CHOICES = [(METODO_SES, 'Firma elettronica (OTP)'), (METODO_MANUALE, 'Firmata a mano e caricata')]

    STATO_DA_FIRMARE = 'da_firmare'
    STATO_INVIATA = 'inviata'
    STATO_CARICATA = 'caricata'
    STATO_FIRMATA = 'firmata'
    STATO_RIFIUTATA = 'rifiutata'
    STATO_CHOICES = [
        (STATO_DA_FIRMARE, 'Da firmare'),
        (STATO_INVIATA, 'In firma online'),
        (STATO_CARICATA, 'Copia firmata caricata: da verificare'),
        (STATO_FIRMATA, 'Firmata'),
        (STATO_RIFIUTATA, 'Copia rifiutata: da rifare'),
    ]

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    ticket = models.ForeignKey('api.Ticket', on_delete=models.CASCADE, related_name='liberatorie')
    tipo = models.CharField(max_length=12, choices=TIPO_CHOICES)
    metodo = models.CharField(max_length=8, choices=METODO_CHOICES, default=METODO_MANUALE)
    stato = models.CharField(max_length=12, choices=STATO_CHOICES, default=STATO_DA_FIRMARE, db_index=True)

    # Chi firma: il titolare maggiorenne, o il genitore per il minore
    firmatario_nome = models.CharField(max_length=80)
    firmatario_cognome = models.CharField(max_length=80)
    firmatario_email = models.EmailField()
    firmatario_telefono = models.CharField(max_length=20, blank=True, default='')
    firmatario_codice_fiscale = models.CharField(max_length=16, blank=True, default='')
    minore_nome = models.CharField(max_length=160, blank=True, default='')
    minore_data_nascita = models.DateField(null=True, blank=True)

    # Il testo esatto firmato (le impostazioni dell'evento possono cambiare dopo)
    testo = models.TextField()
    documento = models.BinaryField()
    documento_firmato = models.BinaryField(null=True, blank=True)
    documento_firmato_tipo = models.CharField(max_length=50, blank=True, default='')

    elefix_request_id = models.CharField(max_length=100, blank=True, default='', db_index=True)
    signer_url = models.URLField(max_length=2000, blank=True, default='')
    ambiente = models.CharField(max_length=12, blank=True, default='')
    ultimo_errore = models.TextField(blank=True, default='')
    nota_verifica = models.CharField(max_length=300, blank=True, default='')

    richiesta_da = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                     related_name='+')
    verificata_da = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                      related_name='+')
    firmata_il = models.DateTimeField(null=True, blank=True)
    creata_il = models.DateTimeField(auto_now_add=True)
    aggiornata_il = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-creata_il']
        verbose_name_plural = 'liberatorie'
        constraints = [models.UniqueConstraint(fields=['ticket', 'tipo'], name='liberatorie_una_per_tipo')]

    def __str__(self):
        return f'{self.get_tipo_display()} · {self.ticket.ticket_code} · {self.stato}'

    @property
    def order_ref(self):
        """Riferimento opaco per ricollegare la callback di ELEFIX (§27.2)."""
        return f'LIB-{self.public_id}'

    @property
    def ha_firmato(self):
        return bool(self.documento_firmato)
