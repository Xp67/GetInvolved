"""Coda delle notifiche: chi le riceve, quando, su quali canali.

Canali (guida ELEFIX, "Regola di design: fallback obbligatorio senza add-on"):

1. **push** sull'app Android, se l'add-on "App Android" è attivo e l'utente ha un
   telefono registrato;
2. **WhatsApp**, se l'add-on è attivo e l'utente ha dato il consenso col suo numero
   (non per "il cancello è aperto": è una notifica dell'app);
3. **email di cortesia** (categoria ``notification``, add-on "Servizio email") per
   promemoria e avvisi, solo se né la push né WhatsApp sono arrivati: mai due volte
   la stessa cosa (§26.5-bis). L'ordine confermato ha già l'email dei biglietti, che
   è ``account`` e parte sempre.

Senza nessun add-on resta ciò che c'era: l'email dei biglietti e gli avvisi sul sito
(``GET /api/comunicazione/avvisi/``). Ogni esito è registrato per canale, così un
nuovo tentativo non rimanda ciò che è già partito.
"""
import datetime
import logging
from dataclasses import dataclass

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from piattaforma import addons
from . import push, testi, whatsapp
from .models import Avviso, ContattoWhatsApp, Notifica

logger = logging.getLogger(__name__)

TESTO_CONSENSO_VERSIONE = "2026-12"
TESTO_CONSENSO = (
    "Voglio ricevere su WhatsApp la conferma dei biglietti, il promemoria del giorno prima e gli "
    "avvisi sull'evento (cambi d'orario o d'ingresso). Niente pubblicità. Posso smettere quando "
    "voglio dal profilo o rispondendo STOP."
)
LOTTO = 50
BLOCCO_MINUTI = 5
MAX_TENTATIVI = 6
# Attesa prima del tentativo n+1, in minuti: 1, 4, 16, 64, 256
BACKOFF_MINUTI = [1, 4, 16, 64, 256]
ESITI_FINALI_OK = {"inviata"}
CATEGORIA_EMAIL = "notification"


# --- Destinatari ------------------------------------------------------------------

def destinatari(evento, solo_da_entrare=False):
    """Chi ha almeno un biglietto valido dell'evento (``used`` compreso, tranne per il cancello)."""
    from api.models import Ticket, User

    stati = (Ticket.STATUS_VALID,) if solo_da_entrare else Ticket.ACTIVE_STATUSES
    return User.objects.filter(tickets__category__event=evento, tickets__status__in=stati, is_active=True).distinct()


def _accoda_molti(tipo, evento, utenti, prefisso, avviso=None):
    righe = [Notifica(tipo=tipo, chiave=f"{prefisso}:{u.pk}", user=u, evento=evento, avviso=avviso) for u in utenti]
    Notifica.objects.bulk_create(righe, ignore_conflicts=True, batch_size=500)
    return len(righe)


def accoda_ordine_confermato(ordine):
    """Chiamata accanto all'email dei biglietti (segnale su OutboxEmail, apps.py)."""
    Notifica.objects.get_or_create(
        chiave=f"ordine:{ordine.pk}",
        defaults={"tipo": Notifica.TIPO_ORDINE, "user_id": ordine.buyer_id, "evento_id": ordine.event_id, "ordine": ordine},
    )


@transaction.atomic
def crea_avviso(evento, tipo, titolo, testo="", notifica=True, autore=None):
    avviso = Avviso.objects.create(evento=evento, tipo=tipo, titolo=titolo.strip(), testo=(testo or "").strip(),
                                   notifica=notifica, creato_da=autore)
    if notifica:
        cancello = tipo == Avviso.TIPO_CANCELLO
        avviso.destinatari = _accoda_molti(
            Notifica.TIPO_CANCELLO if cancello else Notifica.TIPO_AVVISO, evento,
            destinatari(evento, solo_da_entrare=cancello), f"avviso:{avviso.pk}", avviso=avviso,
        )
        avviso.save(update_fields=["destinatari"])
    return avviso


def _ora_promemoria():
    try:
        h, m = (int(x) for x in (settings.COMUNICAZIONE_PROMEMORIA_ORA or "18:00").split(":", 1))
        return datetime.time(h, m)
    except (ValueError, TypeError):
        return datetime.time(18, 0)


def finestra_promemoria(evento):
    """Da quando a quando ha senso il promemoria: dal giorno prima all'ora scelta fino
    all'inizio della festa (se il container dormiva, recupera al risveglio, §35.2)."""
    if not evento.date:
        return None
    tz = timezone.get_current_timezone()
    inizio = timezone.make_aware(datetime.datetime.combine(evento.date - datetime.timedelta(days=1), _ora_promemoria()), tz)
    fine = timezone.make_aware(datetime.datetime.combine(evento.date, evento.start_time or datetime.time(23, 59)), tz)
    return inizio, fine


def accoda_promemoria(adesso=None):
    """Job: promemoria del giorno prima a chi ha il biglietto. Idempotente."""
    from api.models import Event

    adesso = adesso or timezone.now()
    oggi = timezone.localdate(adesso)
    accodate = 0
    for evento in Event.objects.filter(status="PUBLISHED", date__in=[oggi, oggi + datetime.timedelta(days=1)]):
        finestra = finestra_promemoria(evento)
        if finestra and finestra[0] <= adesso < finestra[1]:
            accodate += _accoda_molti(Notifica.TIPO_PROMEMORIA, evento, destinatari(evento), f"promemoria:{evento.pk}")
    return accodate


# --- Consenso WhatsApp --------------------------------------------------------------

def salva_consenso(user, numero, origine):
    contatto, _ = ContattoWhatsApp.objects.update_or_create(user=user, defaults={
        "numero": numero, "consenso_il": timezone.now(), "consenso_versione": TESTO_CONSENSO_VERSIONE,
        "origine": origine, "revocato_il": None,
    })
    return contatto


def revoca_consenso(user):
    return ContattoWhatsApp.objects.filter(user=user, revocato_il__isnull=True).update(revocato_il=timezone.now())


def contatto_attivo(user):
    c = ContattoWhatsApp.objects.filter(user=user).first()
    return c if c and c.attivo else None


# --- Invio ----------------------------------------------------------------------

@dataclass
class Giro:
    """Stato di un giro della coda: se un servizio non risponde ci si ferma per questo giro
    (le altre righe pagherebbero lo stesso timeout, §26.4), e il budget delle email."""
    push_giu: bool = False
    whatsapp_giu: bool = False
    email_restanti: int = 0


def _budget_email(adesso):
    from biglietteria.models import OutboxEmail

    minuto, giorno = adesso - datetime.timedelta(minutes=1), adesso - datetime.timedelta(days=1)
    al_minuto = (OutboxEmail.objects.filter(sent_at__gte=minuto).count()
                 + Notifica.objects.filter(email_inviata_il__gte=minuto).count())
    al_giorno = (OutboxEmail.objects.filter(sent_at__gte=giorno).count()
                 + Notifica.objects.filter(email_inviata_il__gte=giorno).count())
    return max(0, min(settings.BIGLIETTERIA_EMAIL_PER_MINUTE - al_minuto, settings.BIGLIETTERIA_EMAIL_PER_DAY - al_giorno))


def _ammesso_in_staging(user):
    """Staging ELEFIX (§36.4): niente messaggi veri, solo agli indirizzi di prova."""
    if settings.ELEFIX_ENVIRONMENT != "staging":
        return True
    email = (user.email or "").lower()
    return email.endswith("@example.test") or email in settings.STAGING_EMAIL_ALLOWLIST


def _prova_push(n, c, giro):
    if n.esito_push:
        return
    if not push.configurato():
        n.esito_push = "non_attivo"
    elif not _ammesso_in_staging(n.user):
        n.esito_push = "staging"
    elif not n.user.dispositivi_push.exists():
        n.esito_push = "nessun_dispositivo"
    elif not giro.push_giu:
        e = push.invia(n.user_id, c.titolo, c.corpo, {"url": c.url, "tipo": n.tipo})
        if e.ritentabile:
            giro.push_giu = e.codice == "irraggiungibile"
            n.ultimo_errore = f"push: {e.codice} {e.dettaglio}"[:300]
        else:
            n.esito_push = e.codice


def _prova_whatsapp(n, c, giro):
    if n.esito_whatsapp:
        return
    if n.tipo == Notifica.TIPO_CANCELLO or not c.wa_modello:
        n.esito_whatsapp = "non_previsto"
        return
    contatto = contatto_attivo(n.user)
    if not whatsapp.configurato():
        n.esito_whatsapp = "non_attivo"
    elif contatto is None:
        n.esito_whatsapp = "nessun_consenso"
    elif not _ammesso_in_staging(n.user):
        n.esito_whatsapp = "staging"
    elif not giro.whatsapp_giu:
        e = whatsapp.invia_modello(contatto.numero, c.wa_modello, c.wa_variabili)
        if e.ritentabile:
            giro.whatsapp_giu = e.codice == "irraggiungibile"
            n.ultimo_errore = f"whatsapp: {e.codice} {e.dettaglio}"[:300]
        else:
            n.esito_whatsapp = e.codice
            n.wa_message_id = e.wa_message_id


def _prova_email(n, c, giro):
    from backend.elefix_email import CATEGORY_HEADER, ElefixEmailError

    if n.esito_email or not (n.esito_push and n.esito_whatsapp):
        return  # prima si sa se push o WhatsApp sono arrivati
    if n.tipo in (Notifica.TIPO_ORDINE, Notifica.TIPO_CANCELLO) or not c.email_oggetto:
        n.esito_email = "non_previsto"
    elif n.esito_push in ESITI_FINALI_OK or n.esito_whatsapp in ESITI_FINALI_OK:
        n.esito_email = "non_serve"
    elif not addons.addon_attivo("email_notifications"):
        n.esito_email = "non_attivo"
    elif not n.user.email:
        n.esito_email = "senza_email"
    elif giro.email_restanti > 0:
        giro.email_restanti -= 1
        msg = EmailMultiAlternatives(c.email_oggetto, c.email_testo, settings.DEFAULT_FROM_EMAIL, [n.user.email],
                                     headers={CATEGORY_HEADER: CATEGORIA_EMAIL})
        try:
            msg.send()
            n.esito_email = "inviata"
            n.email_inviata_il = timezone.now()
        except ElefixEmailError as exc:
            if exc.status_code in (402, 403):
                n.esito_email = "non_attivo"  # addon_required / quota: stato di business
            else:
                n.ultimo_errore = f"email: {exc.status_code} {exc}"[:300]
        except Exception as exc:  # noqa: BLE001 - SMTP o backend locale
            n.ultimo_errore = f"email: {exc}"[:300]


def _processa(n, giro):
    c = testi.contenuto(n)
    _prova_push(n, c, giro)
    _prova_whatsapp(n, c, giro)
    _prova_email(n, c, giro)
    adesso = timezone.now()
    n.tentativi += 1
    n.bloccata_fino = None
    if n.esito_push and n.esito_whatsapp and n.esito_email:
        n.stato = Notifica.STATO_FATTA
        n.completata_il = adesso
    elif n.tentativi >= MAX_TENTATIVI:
        n.stato = Notifica.STATO_FALLITA
        n.completata_il = adesso
        n.esito_push = n.esito_push or "errore"
        n.esito_whatsapp = n.esito_whatsapp or "errore"
        n.esito_email = n.esito_email or "errore"
    else:
        minuti = BACKOFF_MINUTI[min(n.tentativi - 1, len(BACKOFF_MINUTI) - 1)]
        n.prossimo_tentativo = adesso + datetime.timedelta(minutes=minuti)
    n.save()


def processa_coda(lotto=LOTTO):
    """Job: un giro della coda. Ritorna quante righe ha toccato."""
    adesso = timezone.now()
    pronte = (Notifica.objects.filter(stato=Notifica.STATO_DA_INVIARE, prossimo_tentativo__lte=adesso)
              .filter(Q(bloccata_fino__isnull=True) | Q(bloccata_fino__lt=adesso))
              .values_list("pk", flat=True)[:lotto])
    giro = Giro(email_restanti=_budget_email(adesso))
    fatte = 0
    for pk in list(pronte):
        # presa con UPDATE condizionato: due processi non mandano la stessa riga
        presa = (Notifica.objects.filter(pk=pk, stato=Notifica.STATO_DA_INVIARE)
                 .filter(Q(bloccata_fino__isnull=True) | Q(bloccata_fino__lt=adesso))
                 .update(bloccata_fino=adesso + datetime.timedelta(minutes=BLOCCO_MINUTI)))
        if not presa:
            continue
        n = Notifica.objects.select_related("user", "evento", "ordine", "avviso").get(pk=pk)
        try:
            _processa(n, giro)
        except Exception:  # noqa: BLE001 - una riga rotta non ferma le altre
            logger.exception("comunicazione: notifica %s non processata", pk)
            Notifica.objects.filter(pk=pk).update(bloccata_fino=None, tentativi=n.tentativi + 1,
                                                  prossimo_tentativo=adesso + datetime.timedelta(minutes=5))
        fatte += 1
    return fatte


# --- Stato per pannello e app -----------------------------------------------------

def stato_app():
    """Cosa serve al web per i gusci (gate §26.12/§31.4, embed d'installazione). Niente segreti."""
    return {
        # Regola zero (§26.0): al browser solo l'indirizzo pubblico di ELEFIX.
        "elefix_public_base_url": settings.ELEFIX_PUBLIC_BASE_URL,
        "slug": settings.ELEFIX_INSTANCE_SLUG,
        "android": {
            "stato": push.stato(),
            "push": push.configurato(),
            "app_id": settings.ANDROID_APP_ID,
            "versione": settings.ANDROID_APP_APK_VERSION,
        },
        "desktop": {
            "stato": settings.ELEFIX_DESKTOP_STATUS or "locked",
            "attivo": addons.addon_attivo("desktop_app"),
            "app_id": settings.DESKTOP_APP_ID,
            "versione": settings.DESKTOP_APP_VERSION,
        },
        "whatsapp": {"attivo": whatsapp.configurato()},
    }
