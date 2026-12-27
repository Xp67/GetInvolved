"""Logica delle amicizie: richieste, risposte, inviti, ricerca. Le viste solo traducono in HTTP.

Ogni operazione che cambia una coppia blocca le righe dei due utenti (select_for_update in ordine
di pk), così due richieste incrociate nello stesso momento non creano due righe aperte.
"""

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from giochi.models import ProfiloGiocatore
from giochi.nickname import normalizza

from .conf import valore
from .models import CodiceInvito, RichiestaAmicizia

R = RichiestaAmicizia


class Problema(Exception):
    """Errore da mostrare all'utente: codice, messaggio in italiano, stato HTTP."""

    def __init__(self, codice, messaggio, stato=400):
        super().__init__(messaggio)
        self.codice, self.messaggio, self.stato = codice, messaggio, stato


# ── Letture ──

def ha_nickname(utente):
    return ProfiloGiocatore.objects.filter(utente=utente).exists()


def richiedi_nickname(utente):
    if not ha_nickname(utente):
        raise Problema("nickname_mancante", "Scegli un nickname prima di aggiungere amici.", 409)


def amicizie_di(utente):
    """Le richieste accettate in cui c'è l'utente (in un verso o nell'altro)."""
    return R.objects.filter(Q(da=utente) | Q(a=utente), stato=R.ACCETTATA)


def amici_ids(utente):
    """Gli id degli amici dell'utente (lui escluso)."""
    ids = set()
    for da, a in amicizie_di(utente).values_list("da_id", "a_id"):
        ids.add(a if da == utente.pk else da)
    return ids


def fra(u1, u2):
    """La richiesta aperta (in attesa o accettata) fra due utenti, in qualunque verso."""
    return R.objects.filter(Q(da=u1, a=u2) | Q(da=u2, a=u1), stato__in=R.APERTI).first()


def relazione(io, altro):
    """nessuna | amico | inviata | ricevuta | tu."""
    if io.pk == altro.pk:
        return "tu"
    r = fra(io, altro)
    if r is None:
        return "nessuna"
    if r.stato == R.ACCETTATA:
        return "amico"
    return "inviata" if r.da_id == io.pk else "ricevuta"


def cerca(io, testo):
    """Utenti per nickname: esatto, o per prefisso da RICERCA_MIN_PREFISSO caratteri. Mai l'elenco completo."""
    chiave = normalizza(testo)
    if len(chiave) < 1:
        return []
    profili = ProfiloGiocatore.objects.filter(escluso_classifiche=False).exclude(utente=io).select_related("utente")
    if len(chiave) >= valore("RICERCA_MIN_PREFISSO"):
        trovati = profili.filter(nickname_normalizzato__startswith=chiave)
    else:
        trovati = profili.filter(nickname_normalizzato=chiave)
    # Prima il nickname esatto, poi gli altri in ordine alfabetico.
    elenco = sorted(trovati[: valore("RICERCA_MAX") + 1], key=lambda p: (p.nickname_normalizzato != chiave, p.nickname_normalizzato))
    return elenco[: valore("RICERCA_MAX")]


# ── Scritture ──

def _blocca(u1, u2):
    """Blocca le righe dei due utenti, sempre nello stesso ordine (niente stalli)."""
    list(get_user_model().objects.select_for_update().filter(pk__in=[u1.pk, u2.pk]).order_by("pk"))


def _controlla_amici_max(*utenti):
    for u in utenti:
        if amicizie_di(u).count() >= valore("AMICI_MAX"):
            raise Problema("troppi_amici", "Si è raggiunto il numero massimo di amici.", 409)


def _accetta(richiesta, adesso):
    _controlla_amici_max(richiesta.da, richiesta.a)
    richiesta.stato = R.ACCETTATA
    richiesta.risposta_il = adesso
    richiesta.save(update_fields=["stato", "risposta_il"])
    return richiesta


def manda(io, destinatario, via=R.VIA_RICERCA):
    """Manda una richiesta. Se il destinatario ne aveva già mandata una a me, diventa un'accettazione.

    Ritorna (richiesta, esito) con esito "inviata" o "accettata".
    """
    richiedi_nickname(io)
    if destinatario.pk == io.pk:
        raise Problema("a_te_stesso", "Non puoi mandare una richiesta a te stesso.")
    adesso = timezone.now()
    with transaction.atomic():
        _blocca(io, destinatario)
        aperta = fra(io, destinatario)
        if aperta is not None:
            if aperta.stato == R.ACCETTATA:
                raise Problema("gia_amici", "Siete già amici.", 409)
            if aperta.da_id == io.pk:
                raise Problema("gia_inviata", "Hai già mandato una richiesta a questa persona.", 409)
            return _accetta(aperta, adesso), "accettata"  # reciproca: la sua richiesta diventa amicizia

        rifiuto = R.objects.filter(
            da=io, a=destinatario, stato=R.RIFIUTATA,
            risposta_il__gte=adesso - timedelta(days=valore("GIORNI_DOPO_RIFIUTO")),
        ).exists()
        if rifiuto:
            raise Problema("non_ora", "Per ora non puoi mandare un'altra richiesta a questa persona.", 409)
        if R.objects.filter(da=io, creata_il__gte=adesso - timedelta(days=1)).count() >= valore("RICHIESTE_MAX_GIORNO"):
            raise Problema("troppe_richieste", "Hai mandato troppe richieste oggi: riprova domani.", 429)
        if R.objects.filter(da=io, stato=R.IN_ATTESA).count() >= valore("RICHIESTE_IN_ATTESA_MAX"):
            raise Problema("troppe_in_attesa", "Hai troppe richieste in attesa: annullane qualcuna.", 429)
        _controlla_amici_max(io, destinatario)
        try:
            with transaction.atomic():
                r = R.objects.create(da=io, a=destinatario, via=via)
        except IntegrityError:
            raise Problema("gia_inviata", "Hai già mandato una richiesta a questa persona.", 409)
        return r, "inviata"


def _richiesta_mia(io, pk, ruolo):
    filtro = {"a": io} if ruolo == "ricevuta" else {"da": io}
    r = R.objects.select_for_update().filter(pk=pk, stato=R.IN_ATTESA, **filtro).first()
    if r is None:
        raise Problema("non_trovata", "Richiesta non trovata.", 404)
    return r


def accetta(io, pk):
    richiedi_nickname(io)
    with transaction.atomic():
        r = _richiesta_mia(io, pk, "ricevuta")
        return _accetta(r, timezone.now())


def rifiuta(io, pk):
    with transaction.atomic():
        r = _richiesta_mia(io, pk, "ricevuta")
        r.stato = R.RIFIUTATA
        r.risposta_il = timezone.now()
        r.save(update_fields=["stato", "risposta_il"])
        return r


def annulla(io, pk):
    with transaction.atomic():
        r = _richiesta_mia(io, pk, "inviata")
        r.stato = R.ANNULLATA
        r.risposta_il = timezone.now()
        r.save(update_fields=["stato", "risposta_il"])
        return r


def togli(io, pk):
    """Toglie un amico: l'amicizia pk deve essere dell'utente, in un verso o nell'altro."""
    with transaction.atomic():
        r = R.objects.select_for_update().filter(Q(da=io) | Q(a=io), pk=pk, stato=R.ACCETTATA).first()
        if r is None:
            raise Problema("non_trovata", "Amicizia non trovata.", 404)
        r.stato = R.RIMOSSA
        r.chiusa_il = timezone.now()
        r.save(update_fields=["stato", "chiusa_il"])
        return r


# ── Link d'invito ──

def codice_di(utente):
    codice, _ = CodiceInvito.objects.get_or_create(utente=utente)
    return codice


def rigenera(utente):
    """Un codice nuovo: il link vecchio smette di funzionare."""
    from .models import nuovo_codice

    codice = codice_di(utente)
    codice.codice = nuovo_codice()
    codice.save(update_fields=["codice", "creato_il"])
    return codice


def proprietario(codice):
    """Chi ha questo link d'invito (con nickname e non escluso), o None."""
    c = CodiceInvito.objects.filter(codice=(codice or "").strip().lower()).select_related("utente__profilo_giochi").first()
    if c is None:
        return None
    profilo = getattr(c.utente, "profilo_giochi", None)
    if profilo is None or profilo.escluso_classifiche or not c.utente.is_active:
        return None
    return c.utente


def usa_invito(io, codice):
    """Chi apre il link diventa amico di chi l'ha condiviso: il link è già il suo consenso.

    Ritorna (richiesta, esito) con esito "amici" (appena diventati) o "gia_amici".
    """
    richiedi_nickname(io)
    padrone = proprietario(codice)
    if padrone is None:
        raise Problema("invito_non_valido", "Questo link d'invito non funziona più.", 404)
    if padrone.pk == io.pk:
        raise Problema("a_te_stesso", "È il tuo link d'invito: mandalo ai tuoi amici.")
    adesso = timezone.now()
    with transaction.atomic():
        _blocca(io, padrone)
        aperta = fra(io, padrone)
        if aperta is not None and aperta.stato == R.ACCETTATA:
            return aperta, "gia_amici"
        if aperta is not None:
            return _accetta(aperta, adesso), "amici"  # una richiesta in attesa, in qualunque verso
        if R.objects.filter(da=io, creata_il__gte=adesso - timedelta(days=1)).count() >= valore("RICHIESTE_MAX_GIORNO"):
            raise Problema("troppe_richieste", "Hai aggiunto troppi amici oggi: riprova domani.", 429)
        _controlla_amici_max(io, padrone)
        try:
            with transaction.atomic():
                r = R.objects.create(da=io, a=padrone, via=R.VIA_INVITO, stato=R.ACCETTATA, risposta_il=adesso)
        except IntegrityError:
            raise Problema("gia_amici", "Siete già amici.", 409)
        return r, "amici"
