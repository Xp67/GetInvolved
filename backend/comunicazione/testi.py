"""Testi delle notifiche: push, variabili dei modelli WhatsApp, email di cortesia.

I modelli WhatsApp si registrano su Meta con queste variabili, nell'ordine
(docs/ELEFIX.md, "Modelli WhatsApp"):

- ordine      ``{{1}}`` evento, ``{{2}}`` quanti biglietti, ``{{3}}`` link dell'ordine
- promemoria  ``{{1}}`` evento, ``{{2}}`` data, ``{{3}}`` ora, ``{{4}}`` luogo, ``{{5}}`` link
- avviso      ``{{1}}`` evento, ``{{2}}`` titolo dell'avviso, ``{{3}}`` testo, ``{{4}}`` link
"""
from dataclasses import dataclass, field

from django.conf import settings

GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"]
MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre",
        "ottobre", "novembre", "dicembre"]


@dataclass
class Contenuto:
    titolo: str
    corpo: str
    url: str  # percorso relativo del sito, aperto al tocco della push
    wa_modello: str = ""
    wa_variabili: list = field(default_factory=list)
    email_oggetto: str = ""
    email_testo: str = ""


def data_estesa(d):
    if not d:
        return ""
    return f"{GIORNI[d.weekday()]} {d.day} {MESI[d.month - 1]}"


def ora(t):
    return t.strftime("%H:%M") if t else ""


def assoluto(percorso):
    base = (settings.FRONTEND_URL or settings.SITE_URL or "").rstrip("/")
    return f"{base}{percorso}"


def contenuto(notifica):
    from api.models import Ticket

    evento = notifica.evento
    nome = evento.title if evento else (settings.SITE_NAME or "la festa")
    if notifica.tipo == notifica.TIPO_ORDINE:
        ordine = notifica.ordine
        n = ordine.tickets.filter(status__in=Ticket.ACTIVE_STATUSES).count()
        quanti = "1 biglietto" if n == 1 else f"{n} biglietti"
        url = f"/ordini/{ordine.public_id}"
        return Contenuto(
            titolo="Biglietti confermati",
            corpo=f"{quanti} per {nome}: tocca per vedere i QR.",
            url=url,
            wa_modello=settings.WHATSAPP_TEMPLATE_ORDINE,
            wa_variabili=[nome, quanti, assoluto(url)],
        )
    if notifica.tipo == notifica.TIPO_PROMEMORIA:
        quando = data_estesa(evento.date)
        alle = ora(evento.start_time)
        luogo = evento.location or ""
        dettagli = ", ".join(x for x in [quando, f"alle {alle}" if alle else "", luogo] if x)
        corpo = f"Ci vediamo {dettagli}. Tieni pronto il QR del biglietto."
        return Contenuto(
            titolo=f"Domani: {nome}",
            corpo=corpo,
            url="/profile",
            wa_modello=settings.WHATSAPP_TEMPLATE_PROMEMORIA,
            wa_variabili=[nome, quando, alle or "-", luogo or "-", assoluto("/profile")],
            email_oggetto=f"Domani è il giorno: {nome}",
            email_testo=(f"Ciao!\n\n{nome} è domani: {dettagli}.\n\n"
                         f"I tuoi biglietti con il QR sono qui: {assoluto('/profile')}\n"
                         "All'ingresso mostra il QR dal telefono o stampato.\n"),
        )
    avviso = notifica.avviso
    if notifica.tipo == notifica.TIPO_CANCELLO:
        return Contenuto(
            titolo="Il cancello è aperto",
            corpo=(avviso.testo if avviso and avviso.testo else f"{nome}: si entra! Tieni pronto il QR."),
            url="/profile",
        )
    # avviso: cambio d'orario, d'ingresso o altro
    titolo = avviso.titolo if avviso else "Avviso"
    testo = avviso.testo if avviso else ""
    return Contenuto(
        titolo=titolo,
        corpo=testo or f"Novità su {nome}: guarda sul sito.",
        url="/",
        wa_modello=settings.WHATSAPP_TEMPLATE_AVVISO,
        wa_variabili=[nome, titolo, testo or "-", assoluto("/")],
        email_oggetto=f"{nome}: {titolo}",
        email_testo=f"Ciao!\n\n{titolo}\n\n{testo}\n\nTutti i dettagli sul sito: {assoluto('/')}\n",
    )
