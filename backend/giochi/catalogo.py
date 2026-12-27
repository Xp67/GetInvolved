"""I giochi che il sito sa far giocare: il catalogo da cui il pannello li aggiunge a un evento.

La configurazione iniziale di ognuno (limiti, verificatore…) è in ``GIOCHI`` di
``management/commands/crea_giochi.py`` (lì la legge anche ``verificatori/zucco/aggiorna.mjs``);
qui ci sono le righe per il pannello. Il sito ha la sua copia per le schede in
``client/src/giochi/catalogo.ts`` (stessi slug) e i file dei giochi giocabili in
``client/public/giochi/<slug>/``.
"""

from .management.commands.crea_giochi import GIOCHI
from .models import Gioco

# Come il sito mostra il gioco: giocabile (ha i suoi file in client/public/giochi) o in arrivo.
SUL_SITO = {"zucco": "giocabile", "escape-room": "in_arrivo"}

DESCRIZIONI = {
    "zucco": "Corsa a ostacoli notturna: punteggio migliore in classifica, caramelle nel cesto. Partite rigiocate dal server.",
    "escape-room": "Sale da cui uscire risolvendo rompicapi: le caramelle dorate si sommano. Ancora senza controllo delle risposte: nasce spento.",
}


def voci():
    """Il catalogo per il pannello: slug, nome, descrizione, come appare sul sito e se nasce acceso."""
    return [
        {
            "slug": g["slug"],
            "nome": g["nome"],
            "descrizione": DESCRIZIONI.get(g["slug"], ""),
            "sul_sito": SUL_SITO.get(g["slug"], "in_arrivo"),
            "attivo_alla_creazione": g.get("attivo", True),
        }
        for g in GIOCHI
    ]


def definizione(slug):
    """La configurazione iniziale del gioco ``slug`` (senza lo slug), o ``None`` se non è nel catalogo."""
    for g in GIOCHI:
        if g["slug"] == slug:
            dati = dict(g)
            dati.pop("slug")
            return dati
    return None


def crea_nell_evento(evento, slug):
    """Crea il gioco ``slug`` del catalogo nell'evento, se manca. Ritorna (gioco, creato)."""
    dati = definizione(slug)
    if dati is None:
        raise KeyError(slug)
    return Gioco.objects.get_or_create(evento=evento, slug=slug, defaults=dati)
