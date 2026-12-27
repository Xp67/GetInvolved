"""Crea (o lascia com'è) la configurazione iniziale dei due giochi del sito.

    python manage.py crea_giochi

Non sovrascrive un gioco che esiste già: le modifiche fatte dall'admin restano.
"""

from django.core.management.base import BaseCommand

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
    help = "Crea la configurazione iniziale di Zucco e dell'escape room, se mancano."

    def handle(self, *args, **opzioni):
        for dati in GIOCHI:
            dati = dict(dati)
            slug = dati.pop("slug")
            _, creato = Gioco.objects.get_or_create(slug=slug, defaults=dati)
            self.stdout.write(f"{slug}: {'creato' if creato else 'già presente, lasciato com è'}")
