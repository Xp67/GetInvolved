"""Logica condivisa: punteggi migliori, classifiche e avanzamento degli obiettivi."""

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import F, Max, Min, Q, Sum
from django.utils import timezone

from .conf import valore
from .models import Gioco, ObiettivoComunita, Partita, PunteggioMigliore, Versamento


# ── Punteggi migliori ──

def solo_verificate(gioco):
    """Vero se in classifica entrano solo le partite rigiocate dal server (GIOCHI["VERIFICA_OBBLIGATORIA"])."""
    return gioco.slug in (valore("VERIFICA_OBBLIGATORIA") or ())


def partite_di_classifica(gioco, partite):
    """Le partite valide che contano per la classifica del gioco."""
    partite = partite.filter(stato=Partita.VALIDA)
    return partite.filter(verificata=True) if solo_verificate(gioco) else partite


def aggiorna_migliore(partita):
    """Aggiorna il punteggio dell'utente dopo una partita valida. Ritorna (PunteggioMigliore o None, record_personale)."""
    gioco = partita.gioco
    with transaction.atomic():
        attuale = PunteggioMigliore.objects.select_for_update().filter(gioco=gioco, utente=partita.utente).first()
        if solo_verificate(gioco) and not partita.verificata:
            # Valida (conta per gli obiettivi) ma fuori classifica finché il server non l'ha rigiocata.
            return attuale, False
        if attuale is None:
            attuale = PunteggioMigliore.objects.create(
                gioco=gioco, utente=partita.utente, punteggio=partita.punteggio, partita=partita, ottenuto_il=partita.terminata_il
            )
            return attuale, True
        if gioco.modalita_classifica == Gioco.SOMMA:
            attuale.punteggio += partita.punteggio
            attuale.partita = partita
            attuale.ottenuto_il = partita.terminata_il
            attuale.save()
            return attuale, partita.punteggio > 0
        if partita.punteggio > attuale.punteggio:
            attuale.punteggio = partita.punteggio
            attuale.partita = partita
            attuale.ottenuto_il = partita.terminata_il
            attuale.save()
            return attuale, True
        return attuale, False


def ricalcola_migliore(gioco, utente):
    """Ricostruisce il punteggio di un utente dalle sue partite valide (dopo un annullamento)."""
    with transaction.atomic():
        valide = partite_di_classifica(gioco, Partita.objects.filter(gioco=gioco, utente=utente))
        PunteggioMigliore.objects.filter(gioco=gioco, utente=utente).delete()
        if not valide.exists():
            return None
        if gioco.modalita_classifica == Gioco.SOMMA:
            ultima = valide.order_by("-terminata_il").first()
            totale = valide.aggregate(t=Sum("punteggio"))["t"] or 0
            return PunteggioMigliore.objects.create(
                gioco=gioco, utente=utente, punteggio=totale, partita=ultima, ottenuto_il=ultima.terminata_il
            )
        migliore = valide.order_by("-punteggio", "terminata_il").first()
        return PunteggioMigliore.objects.create(
            gioco=gioco, utente=utente, punteggio=migliore.punteggio, partita=migliore, ottenuto_il=migliore.terminata_il
        )


# ── Classifiche ──

def inizio_settimana(adesso=None):
    """Lunedì alle 00:00 della settimana in corso, nel fuso della festa."""
    fuso = ZoneInfo(valore("FUSO_SETTIMANA"))
    locale = timezone.localtime(adesso or timezone.now(), fuso)
    lunedi = locale.date() - timedelta(days=locale.weekday())
    return datetime.combine(lunedi, time.min, tzinfo=fuso)


def _voci_sempre(gioco, solo_utenti=None):
    """Righe (utente_id, nickname, punteggio, ottenuto_il) della classifica di sempre, già ordinate."""
    righe = PunteggioMigliore.objects.filter(gioco=gioco, utente__profilo_giochi__escluso_classifiche=False)
    if solo_utenti is not None:
        righe = righe.filter(utente_id__in=solo_utenti)
    return righe.order_by("-punteggio", "ottenuto_il", "id").values_list(
        "utente_id", "utente__profilo_giochi__nickname", "punteggio", "ottenuto_il"
    )


def _voci_settimana(gioco, adesso=None, solo_utenti=None):
    da = inizio_settimana(adesso)
    partite = partite_di_classifica(
        gioco, Partita.objects.filter(gioco=gioco, terminata_il__gte=da, utente__profilo_giochi__escluso_classifiche=False)
    )
    if solo_utenti is not None:
        partite = partite.filter(utente_id__in=solo_utenti)
    aggregato = Sum("punteggio") if gioco.modalita_classifica == Gioco.SOMMA else Max("punteggio")
    righe = (
        partite.values("utente_id", nickname=F("utente__profilo_giochi__nickname"))
        .annotate(valore=aggregato, primo=Min("terminata_il"))
        .order_by("-valore", "primo", "utente_id")
    )
    return [(r["utente_id"], r["nickname"], r["valore"], r["primo"]) for r in righe]


def classifica(gioco, n=10, periodo="sempre", utente=None, offset=0, solo_utenti=None, ambito="generale"):
    """Le posizioni da ``offset + 1`` a ``offset + n`` e, se c'è un utente, la sua.

    ``solo_utenti``: limita la classifica a questi id (la classifica degli amici: le posizioni
    sono contate fra loro). Solo nickname e punti: nessun dato personale.
    """
    righe = _voci_sempre(gioco, solo_utenti) if periodo == "sempre" else _voci_settimana(gioco, solo_utenti=solo_utenti)
    voci = []
    tua = None
    utente_id = getattr(utente, "pk", None) if utente is not None and utente.is_authenticated else None

    if periodo == "sempre":
        for i, (uid, nick, punti, _) in enumerate(righe[offset:offset + n], start=offset + 1):
            voci.append({"posizione": i, "nickname": nick, "punteggio": punti})
            if uid == utente_id:
                tua = voci[-1]
        if utente_id is not None and tua is None and (solo_utenti is None or utente_id in solo_utenti):
            mio = PunteggioMigliore.objects.filter(
                gioco=gioco, utente_id=utente_id, utente__profilo_giochi__escluso_classifiche=False
            ).select_related("utente__profilo_giochi").first()
            if mio is not None:
                davanti = PunteggioMigliore.objects.filter(gioco=gioco, utente__profilo_giochi__escluso_classifiche=False)
                if solo_utenti is not None:
                    davanti = davanti.filter(utente_id__in=solo_utenti)
                davanti = davanti.filter(
                    Q(punteggio__gt=mio.punteggio)
                    | Q(punteggio=mio.punteggio, ottenuto_il__lt=mio.ottenuto_il)
                    | Q(punteggio=mio.punteggio, ottenuto_il=mio.ottenuto_il, id__lt=mio.id)
                ).count()
                tua = {"posizione": davanti + 1, "nickname": mio.utente.profilo_giochi.nickname, "punteggio": mio.punteggio}
        totale = righe.count()
    else:
        for i, (uid, nick, punti, _) in enumerate(righe, start=1):
            voce = {"posizione": i, "nickname": nick, "punteggio": punti}
            if offset < i <= offset + n:
                voci.append(voce)
            if uid == utente_id:
                tua = voce
        totale = len(righe)

    return {
        "gioco": gioco.slug, "periodo": periodo, "ambito": ambito, "offset": offset, "n": n,
        "partecipanti": totale, "altri": offset + len(voci) < totale, "voci": voci, "tua": tua,
    }


# ── Obiettivi di comunità ──

def valore_obiettivo(obiettivo):
    partite = Partita.objects.filter(
        stato=Partita.VALIDA, terminata_il__gte=obiettivo.inizio, terminata_il__lt=obiettivo.fine
    )
    # Un obiettivo conta le partite del suo gioco o, se è globale, di tutti i giochi del suo evento.
    if obiettivo.gioco_id:
        partite = partite.filter(gioco_id=obiettivo.gioco_id)
    else:
        partite = partite.filter(gioco__evento_id=obiettivo.evento_id)

    if obiettivo.metrica == ObiettivoComunita.PARTITE:
        return partite.count()
    if obiettivo.metrica == ObiettivoComunita.PUNTI:
        return partite.aggregate(t=Sum("punteggio"))["t"] or 0
    if obiettivo.metrica == ObiettivoComunita.GIOCATORI:
        return partite.values("utente_id").distinct().count()

    # Caramelle: quelle delle partite (pesate dal gioco) più i versamenti nel cesto.
    dalle_partite = partite.aggregate(t=Sum(F("caramelle") * F("gioco__peso_caramella")))["t"] or 0
    versamenti = Versamento.objects.filter(creato_il__gte=obiettivo.inizio, creato_il__lt=obiettivo.fine)
    if obiettivo.gioco_id:
        versamenti = versamenti.filter(gioco_id=obiettivo.gioco_id)
    else:
        # Quelli di un gioco seguono l'evento del gioco; quelli senza gioco (premi manuali)
        # contano negli obiettivi globali del loro periodo, come prima.
        versamenti = versamenti.filter(Q(gioco__isnull=True) | Q(gioco__evento_id=obiettivo.evento_id))
    return dalle_partite + (versamenti.aggregate(t=Sum("caramelle"))["t"] or 0)


def avanzamento(obiettivo, adesso=None):
    adesso = adesso or timezone.now()
    attuale = valore_obiettivo(obiettivo)
    raggiunto = attuale >= obiettivo.soglia
    traguardi = []
    for t in obiettivo.traguardi.all():
        preso = attuale >= t.soglia
        traguardi.append({
            "soglia": t.soglia,
            "raggiunto": preso,
            "premio": t.premio if (preso or not t.premio_nascosto) else None,
        })
    if adesso < obiettivo.inizio:
        fase = "in_arrivo"
    elif adesso >= obiettivo.fine:
        fase = "concluso"
    else:
        fase = "in_corso"
    return {
        "id": obiettivo.pk,
        "titolo": obiettivo.titolo,
        "descrizione": obiettivo.descrizione,
        "gioco": obiettivo.gioco.slug if obiettivo.gioco_id else None,
        "metrica": obiettivo.metrica,
        "valore": attuale,
        "soglia": obiettivo.soglia,
        "percentuale": round(min(100.0, 100.0 * attuale / obiettivo.soglia), 2),
        "raggiunto": raggiunto,
        "premio": obiettivo.premio if (raggiunto or not obiettivo.premio_nascosto) else None,
        "traguardi": traguardi,
        "inizio": obiettivo.inizio,
        "fine": obiettivo.fine,
        "fase": fase,
    }
