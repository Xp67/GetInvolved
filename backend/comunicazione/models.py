"""Comunicazione con chi ha il biglietto: consenso WhatsApp, dispositivi dell'app, avvisi
dell'evento e coda delle notifiche (WhatsApp, push, email di cortesia).

Gli add-on (WhatsApp §18, App Android §26) sono un di più: senza, l'ordine arriva comunque
per email e gli avvisi si leggono sul sito (docs/ELEFIX.md, "Comunicazione e app").
"""
from django.conf import settings
from django.db import models
from django.utils import timezone


class ContattoWhatsApp(models.Model):
    """Numero e consenso di un utente a ricevere i messaggi dell'evento su WhatsApp.

    Il consenso è esplicito (casella non spuntata di default) e si revoca dal profilo o
    rispondendo STOP. Dopo la revoca il numero resta solo come storico, i messaggi no.
    """
    ORIGINE_ORDINE = "ordine"
    ORIGINE_PROFILO = "profilo"
    ORIGINE_CHOICES = [(ORIGINE_ORDINE, "Pagina dell'ordine"), (ORIGINE_PROFILO, "Profilo")]

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="contatto_whatsapp")
    numero = models.CharField(max_length=20)  # E.164, es. +393331112222
    consenso_il = models.DateTimeField(null=True, blank=True)
    # Versione del testo del consenso mostrato (servizi.TESTO_CONSENSO_VERSIONE)
    consenso_versione = models.CharField(max_length=20, blank=True, default="")
    origine = models.CharField(max_length=10, choices=ORIGINE_CHOICES, default=ORIGINE_PROFILO)
    revocato_il = models.DateTimeField(null=True, blank=True)
    aggiornato_il = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "contatto WhatsApp"
        verbose_name_plural = "contatti WhatsApp"

    def __str__(self):
        return f"{self.user} · {self.numero}"

    @property
    def attivo(self):
        return bool(self.numero and self.consenso_il and not self.revocato_il)


class DispositivoPush(models.Model):
    """Un telefono con l'app Android su cui l'utente ha accettato le notifiche.

    Il token FCM va a ELEFIX (che custodisce Firebase, §26.3); qui ne teniamo solo
    l'impronta, per sapere a chi conviene mandare una push e per la deregistrazione.
    """
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="dispositivi_push")
    token_hash = models.CharField(max_length=64, unique=True)
    piattaforma = models.CharField(max_length=20, default="android")
    creato_il = models.DateTimeField(auto_now_add=True)
    ultimo_uso = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name = "dispositivo push"
        verbose_name_plural = "dispositivi push"


class Avviso(models.Model):
    """Avviso dell'evento scritto dallo staff: cambio d'orario, d'ingresso, cancello aperto.

    Si vede sempre sul sito (fallback senza add-on) e, se lo staff lo chiede, parte come
    notifica a chi ha il biglietto.
    """
    TIPO_ORARIO = "orario"
    TIPO_INGRESSO = "ingresso"
    TIPO_CANCELLO = "cancello"
    TIPO_ALTRO = "altro"
    TIPO_CHOICES = [
        (TIPO_ORARIO, "Cambio d'orario"),
        (TIPO_INGRESSO, "Cambio d'ingresso"),
        (TIPO_CANCELLO, "Il cancello è aperto"),
        (TIPO_ALTRO, "Altro"),
    ]
    TITOLO_MAX = 80
    TESTO_MAX = 500

    evento = models.ForeignKey("api.Event", on_delete=models.CASCADE, related_name="avvisi")
    tipo = models.CharField(max_length=10, choices=TIPO_CHOICES)
    titolo = models.CharField(max_length=TITOLO_MAX)
    testo = models.TextField(max_length=TESTO_MAX, blank=True, default="")
    # Visibile sul sito (pagina dell'evento e profilo). Si nasconde, non si cancella.
    pubblicato = models.BooleanField(default=True)
    notifica = models.BooleanField(default=True)
    destinatari = models.PositiveIntegerField(default=0)
    creato_da = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    creato_il = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-creato_il", "-id"]
        verbose_name = "avviso"
        verbose_name_plural = "avvisi"

    def __str__(self):
        return f"{self.get_tipo_display()}: {self.titolo}"


class Notifica(models.Model):
    """Una notifica da mandare a un utente, su tutti i canali che ha (coda, job ogni 30 s).

    Canali, nell'ordine: push (app Android), WhatsApp (se ha dato il consenso), poi email
    di cortesia solo se nessuno dei due è arrivato (promemoria e avvisi; l'ordine ha già
    l'email dei biglietti). Ogni canale scrive il suo esito: un nuovo tentativo non
    rimanda ciò che è già partito.
    """
    TIPO_ORDINE = "ordine"
    TIPO_PROMEMORIA = "promemoria"
    TIPO_AVVISO = "avviso"
    TIPO_CANCELLO = "cancello"
    TIPO_CHOICES = [
        (TIPO_ORDINE, "Ordine confermato"),
        (TIPO_PROMEMORIA, "Promemoria del giorno prima"),
        (TIPO_AVVISO, "Avviso dell'evento"),
        (TIPO_CANCELLO, "Il cancello è aperto"),
    ]
    STATO_DA_INVIARE = "pending"
    STATO_FATTA = "done"
    STATO_FALLITA = "failed"
    STATO_CHOICES = [(STATO_DA_INVIARE, "Da inviare"), (STATO_FATTA, "Fatta"), (STATO_FALLITA, "Fallita")]

    tipo = models.CharField(max_length=12, choices=TIPO_CHOICES)
    # Una notifica per (tipo, utente, oggetto): i job e i segnali possono ripetersi.
    chiave = models.CharField(max_length=120, unique=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifiche")
    evento = models.ForeignKey("api.Event", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    ordine = models.ForeignKey("biglietteria.Order", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    avviso = models.ForeignKey(Avviso, null=True, blank=True, on_delete=models.CASCADE, related_name="notifiche")
    stato = models.CharField(max_length=10, choices=STATO_CHOICES, default=STATO_DA_INVIARE, db_index=True)
    tentativi = models.PositiveIntegerField(default=0)
    prossimo_tentativo = models.DateTimeField(default=timezone.now, db_index=True)
    bloccata_fino = models.DateTimeField(null=True, blank=True)
    # Esito per canale: "" = da provare; poi inviata / non_attivo / nessun_consenso /
    # nessun_dispositivo / staging / errore_<codice> ...
    esito_push = models.CharField(max_length=40, blank=True, default="")
    esito_whatsapp = models.CharField(max_length=40, blank=True, default="")
    esito_email = models.CharField(max_length=40, blank=True, default="")
    wa_message_id = models.CharField(max_length=120, blank=True, default="")
    email_inviata_il = models.DateTimeField(null=True, blank=True, db_index=True)
    ultimo_errore = models.CharField(max_length=300, blank=True, default="")
    creata_il = models.DateTimeField(auto_now_add=True)
    completata_il = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["creata_il", "id"]
        verbose_name = "notifica"
        verbose_name_plural = "notifiche"

    def __str__(self):
        return f"{self.tipo} → {self.user_id} · {self.stato}"


class MessaggioWhatsApp(models.Model):
    """Messaggio arrivato al numero WhatsApp dell'evento (inoltrato da ELEFIX, §18.5).

    Serve al dedup (Meta ritenta) e alla revoca con STOP. Il testo si tiene corto.
    """
    wa_message_id = models.CharField(max_length=120, unique=True)
    numero = models.CharField(max_length=20)
    testo = models.CharField(max_length=500, blank=True, default="")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    revoca = models.BooleanField(default=False)
    ricevuto_il = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-ricevuto_il"]
        verbose_name = "messaggio WhatsApp ricevuto"
        verbose_name_plural = "messaggi WhatsApp ricevuti"
