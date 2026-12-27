"""Crea (o lascia com'è) la configurazione iniziale dei giochi del sito in un evento.

    python manage.py crea_giochi              # nell'evento in vetrina
    python manage.py crea_giochi --evento 7   # in un altro evento

I giochi sono dell'evento: ogni evento ha i suoi, con classifiche e obiettivi propri.
Non sovrascrive un gioco che nell'evento esiste già: le modifiche fatte dall'admin restano.
Lo stesso catalogo si usa dal pannello (Gestione evento, sezione Giochi).
"""

from django.core.management.base import BaseCommand, CommandError

from giochi.models import Gioco

GIOCHI = [
    {
        "slug": "zucco",
        "nome": "La fuga di Zucco",
        "modalita_classifica": Gioco.MIGLIORE,
        # Una partita perfetta fa circa 217.000 punti (README di Zucco): margine abbondante.
        "punteggio_max": 400_000,
        "durata_min_s": 3,
        "durata_max_s": 30 * 60,
        # Caramelle: 20 per luna piena; in 200 secondi di corsa non se ne prendono migliaia.
        "caramelle_max_partita": 2_000,
        "peso_caramella": 1,
        "partite_max_minuto": 6,
        "partite_max_giorno": 300,
        "versione_regole": "6",  # VERSIONE di src/sim.js
        "verificatore": "zucco",
    },
    {
        "slug": "escape-room",
        "nome": "Escape room",
        # Provvisorio: il punteggio è la somma delle caramelle dorate guadagnate nei rompicapi.
        "modalita_classifica": Gioco.SOMMA,
        "punteggio_max": 10,
        "durata_min_s": 10,
        "durata_max_s": 6 * 60 * 60,
        "caramelle_max_partita": 10,
        "peso_caramella": 100,  # ogni dorata versa 100 caramelle nel cesto
        "partite_max_minuto": 6,
        "partite_max_giorno": 100,
        "attivo": False,  # da accendere quando il gioco avrà il suo controllo delle risposte sul server
    },
]


class Command(BaseCommand):
    help = "Crea in un evento (predefinito: quello in vetrina) la configurazione iniziale di Zucco e dell'escape room, se mancano."

    def add_arguments(self, parser):
        parser.add_argument("--evento", type=int, help="Id dell'evento. Senza: l'evento in vetrina.")

    def handle(self, *args, **opzioni):
        from api.models import Event
        from giochi.catalogo import crea_nell_evento

        if opzioni.get("evento") is not None:
            evento = Event.objects.filter(pk=opzioni["evento"]).first()
            if evento is None:
                raise CommandError(f"Nessun evento con id {opzioni['evento']}.")
        else:
            from vetrina.services import showcase_event

            evento = showcase_event()
            if evento is None:
                raise CommandError("Nessun evento in vetrina: indica l'evento con --evento <id>.")

        self.stdout.write(f"Evento: {evento} (id {evento.pk})")
        for dati in GIOCHI:
            _, creato = crea_nell_evento(evento, dati["slug"])
            self.stdout.write(f"{dati['slug']}: {'creato' if creato else 'già presente, lasciato com è'}")
