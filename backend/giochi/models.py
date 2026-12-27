import secrets
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models


def nuovo_seme():
    """Seme a 32 bit dato dal server: il gioco lo usa per la sua partita deterministica."""
    return secrets.randbits(32)


class Gioco(models.Model):
    MIGLIORE = "migliore"
    SOMMA = "somma"
    MODALITA = [
        (MIGLIORE, "Miglior punteggio di ogni utente"),
        (SOMMA, "Somma dei punteggi di ogni utente"),
    ]

    # I giochi sono dell'evento: classifiche, partite e obiettivi seguono il gioco, quindi l'evento.
    # Un evento nuovo parte con giochi nuovi e classifiche vuote; quelli vecchi tengono la loro storia.
    # Vuoto solo per i giochi creati quando non c'era nessun evento (migrazione 0002): non vanno mai sul sito.
    evento = models.ForeignKey(
        "api.Event", on_delete=models.CASCADE, null=True, blank=True, related_name="giochi",
        help_text="L'evento del gioco. Sul sito si vedono solo i giochi dell'evento in vetrina.",
    )
    slug = models.SlugField(max_length=50, help_text="Unico dentro l'evento (lo stesso gioco torna con lo stesso slug in ogni evento).")
    nome = models.CharField(max_length=100)
    attivo = models.BooleanField(default=True, help_text="Se spento non si aprono partite nuove; la classifica resta leggibile.")
    modalita_classifica = models.CharField(max_length=10, choices=MODALITA, default=MIGLIORE)

    # Limiti del punteggio e della partita.
    punteggio_min = models.IntegerField(default=0)
    punteggio_max = models.IntegerField(default=1_000_000)
    durata_min_s = models.PositiveIntegerField(default=5, help_text="Durata minima di una partita, in secondi.")
    durata_max_s = models.PositiveIntegerField(default=30 * 60, help_text="Oltre questa durata (più un margine) il token scade.")
    caramelle_max_partita = models.PositiveIntegerField(
        default=0, help_text="Caramelle massime che una partita può versare nel cesto (0 = il gioco non ne dà)."
    )
    peso_caramella = models.PositiveIntegerField(
        default=1, help_text="Quante caramelle del cesto vale una caramella del gioco (escape room: 100 per dorata)."
    )

    # Limiti di partite per utente.
    partite_max_minuto = models.PositiveIntegerField(default=6)
    partite_max_giorno = models.PositiveIntegerField(default=300)

    versione_regole = models.CharField(
        max_length=20, blank=True, help_text="Versione delle regole del gioco (es. VERSIONE di sim.js). Vuota = non controllata."
    )
    verificatore = models.CharField(
        max_length=50, blank=True, help_text="Nome del controllo specifico del gioco (vedi giochi/verificatori.py). Vuoto = solo i controlli comuni."
    )

    creato_il = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "gioco"
        verbose_name_plural = "giochi"
        ordering = ["nome"]
        constraints = [models.UniqueConstraint(fields=["evento", "slug"], name="giochi_slug_unico_per_evento")]

    def __str__(self):
        return f"{self.nome} ({self.evento})" if self.evento_id else self.nome

    def clean(self):
        if self.punteggio_min > self.punteggio_max:
            raise ValidationError("Il punteggio minimo supera il massimo.")
        if self.durata_min_s > self.durata_max_s:
            raise ValidationError("La durata minima supera la massima.")
        from .verificatori import VERIFICATORI

        if self.verificatore and self.verificatore not in VERIFICATORI:
            raise ValidationError({"verificatore": f"Sconosciuto. Disponibili: {', '.join(sorted(VERIFICATORI))}"})


class ProfiloGiocatore(models.Model):
    """Il nickname pubblico: è l'unico dato dell'utente che compare nelle classifiche."""

    utente = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profilo_giochi")
    nickname = models.CharField(max_length=16)
    nickname_normalizzato = models.CharField(max_length=16, unique=True, editable=False)
    escluso_classifiche = models.BooleanField(
        default=False, help_text="Nasconde l'utente da tutte le classifiche (imbrogli, nickname da rivedere)."
    )
    aggiornato_il = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "profilo giocatore"
        verbose_name_plural = "profili giocatore"

    def __str__(self):
        return self.nickname

    def save(self, *args, **kwargs):
        from .nickname import normalizza

        self.nickname_normalizzato = normalizza(self.nickname)
        super().save(*args, **kwargs)


class Partita(models.Model):
    APERTA = "aperta"
    VALIDA = "valida"
    RIFIUTATA = "rifiutata"
    SCADUTA = "scaduta"
    ANNULLATA = "annullata"
    STATI = [
        (APERTA, "Aperta"),
        (VALIDA, "Valida"),
        (RIFIUTATA, "Rifiutata dal server"),
        (SCADUTA, "Scaduta"),
        (ANNULLATA, "Annullata da un organizzatore"),
    ]

    gioco = models.ForeignKey(Gioco, on_delete=models.CASCADE, related_name="partite")
    utente = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="partite_giochi")
    # Identificativo del token firmato: lo rende valido una volta sola e non indovinabile.
    token_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    seme = models.BigIntegerField(default=nuovo_seme)
    stato = models.CharField(max_length=10, choices=STATI, default=APERTA, db_index=True)

    iniziata_il = models.DateTimeField(auto_now_add=True, db_index=True)
    scade_il = models.DateTimeField()
    terminata_il = models.DateTimeField(null=True, blank=True, db_index=True)

    punteggio = models.IntegerField(null=True, blank=True)
    caramelle = models.PositiveIntegerField(default=0)
    durata_dichiarata_s = models.FloatField(null=True, blank=True)
    durata_misurata_s = models.FloatField(null=True, blank=True)
    dati = models.JSONField(default=dict, blank=True, help_text="Dati della partita mandati dal gioco (es. seed e input).")
    verificata = models.BooleanField(
        default=False, help_text="Vero se il server ha ricalcolato il punteggio (es. rigiocando la partita)."
    )
    motivo = models.CharField(max_length=200, blank=True, help_text="Perché è stata rifiutata o annullata.")

    # Solo per gli organizzatori e i limiti per IP: mai nelle risposte pubbliche.
    ip = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        verbose_name = "partita"
        verbose_name_plural = "partite"
        ordering = ["-iniziata_il"]
        indexes = [
            models.Index(fields=["gioco", "stato", "terminata_il"]),
            models.Index(fields=["utente", "gioco", "iniziata_il"]),
            models.Index(fields=["ip", "iniziata_il"]),
        ]

    def __str__(self):
        return f"{self.gioco} · {self.utente_id} · {self.stato}"


class PunteggioMigliore(models.Model):
    """Il punteggio di un utente in un gioco: il migliore o la somma, secondo il gioco. Si ricalcola dalle partite."""

    gioco = models.ForeignKey(Gioco, on_delete=models.CASCADE, related_name="punteggi")
    utente = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="punteggi_giochi")
    punteggio = models.IntegerField()
    partita = models.ForeignKey(Partita, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    ottenuto_il = models.DateTimeField()

    class Meta:
        verbose_name = "punteggio migliore"
        verbose_name_plural = "punteggi migliori"
        constraints = [models.UniqueConstraint(fields=["gioco", "utente"], name="giochi_un_punteggio_per_utente")]
        indexes = [models.Index(fields=["gioco", "-punteggio", "ottenuto_il"])]

    def __str__(self):
        return f"{self.gioco} · {self.utente_id} · {self.punteggio}"


class ObiettivoComunita(models.Model):
    CARAMELLE = "caramelle"
    PARTITE = "partite"
    PUNTI = "punti"
    GIOCATORI = "giocatori"
    METRICHE = [
        (CARAMELLE, "Caramelle nel cesto"),
        (PARTITE, "Partite valide"),
        (PUNTI, "Somma dei punti"),
        (GIOCATORI, "Giocatori diversi"),
    ]

    evento = models.ForeignKey(
        "api.Event", on_delete=models.CASCADE, null=True, blank=True, related_name="obiettivi_giochi",
        help_text="L'evento dell'obiettivo. Con un gioco, è l'evento del gioco.",
    )
    titolo = models.CharField(max_length=120)
    descrizione = models.TextField(blank=True)
    gioco = models.ForeignKey(
        Gioco, on_delete=models.CASCADE, null=True, blank=True, related_name="obiettivi",
        help_text="Vuoto = obiettivo globale, su tutti i giochi dell'evento.",
    )
    metrica = models.CharField(max_length=10, choices=METRICHE, default=CARAMELLE)
    soglia = models.PositiveBigIntegerField(validators=[MinValueValidator(1)])
    inizio = models.DateTimeField()
    fine = models.DateTimeField()
    premio = models.TextField(help_text="Il premio sbloccato, descritto a testo.")
    premio_nascosto = models.BooleanField(default=False, help_text="Il premio si mostra solo a obiettivo raggiunto.")
    attivo = models.BooleanField(default=True)
    ordine = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = "obiettivo di comunità"
        verbose_name_plural = "obiettivi di comunità"
        ordering = ["ordine", "inizio"]

    def __str__(self):
        return self.titolo

    def clean(self):
        if self.inizio and self.fine and self.inizio >= self.fine:
            raise ValidationError("L'obiettivo deve finire dopo l'inizio.")
        if self.gioco_id and self.evento_id and self.gioco.evento_id != self.evento_id:
            raise ValidationError({"gioco": "Il gioco è di un altro evento."})

    def save(self, *args, **kwargs):
        # Un obiettivo di un gioco è sempre dell'evento del gioco.
        if self.gioco_id and not self.evento_id:
            self.evento_id = self.gioco.evento_id
        super().save(*args, **kwargs)


class Traguardo(models.Model):
    """Traguardo intermedio di un obiettivo (es. 25%, 50%, 75%) con il suo premio più piccolo."""

    obiettivo = models.ForeignKey(ObiettivoComunita, on_delete=models.CASCADE, related_name="traguardi")
    soglia = models.PositiveBigIntegerField(validators=[MinValueValidator(1)])
    premio = models.TextField()
    premio_nascosto = models.BooleanField(default=True, help_text="Il premio si svela quando il traguardo è raggiunto.")

    class Meta:
        verbose_name = "traguardo"
        verbose_name_plural = "traguardi"
        ordering = ["soglia"]

    def __str__(self):
        return f"{self.obiettivo} · {self.soglia}"


class Versamento(models.Model):
    """Caramelle versate nel cesto da fonti diverse dalle partite (rompicapi, biglietti, premi manuali)."""

    gioco = models.ForeignKey(Gioco, on_delete=models.SET_NULL, null=True, blank=True, related_name="versamenti")
    utente = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    fonte = models.CharField(max_length=50, help_text="Es. escape-room, biglietto, manuale.")
    caramelle = models.PositiveIntegerField()
    nota = models.CharField(max_length=200, blank=True)
    creato_il = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = "versamento nel cesto"
        verbose_name_plural = "versamenti nel cesto"
        ordering = ["-creato_il"]

    def __str__(self):
        return f"{self.fonte} · {self.caramelle}"
