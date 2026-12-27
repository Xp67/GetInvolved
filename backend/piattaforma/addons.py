"""Add-on ELEFIX: catalogo, stato e visibilità. Il punto unico che le funzioni usano.

Guida prodotti ELEFIX, "Servizi e Add-on", §19 (listing aggregato) e §20 (ui-flags).

API per il resto del backend (vedi docs/ELEFIX.md, "Add-on: helper condiviso")::

    from piattaforma import addons

    addons.addon_attivo("whatsapp")       # bool, dalle env dell'add-on: niente rete
    addons.sezione_visibile("whatsapp")   # bool, ui-flags §20 (cache 60 s, fail-open)
    addons.mostra_sezione("whatsapp")     # attivo E visibile: per nascondere una sezione
    addons.stato("whatsapp")              # dict per la UI: stato, link al portale, fallback

Regole (non cambiarle senza rileggere la guida):

- **Entitlement dalle env**: ``*_ENABLED`` / ``*_STATUS`` sono il contratto runtime;
  ELEFIX le rigenera e ricrea il container a ogni cambio. ``addon_attivo`` non fa
  chiamate di rete: si può usare in ogni richiesta.
- **ui-flags fail-open** (§20.5-20.6): si nasconde una sezione solo se il suo valore
  è esattamente ``False``. ELEFIX giù, token mancante, chiave assente = visibile.
- **Listing solo per la panoramica** (§19): stato vivo con ``subscribe_url`` e
  ``manage_url``; se non risponde la pagina ripiega sulle env.

Per aggiungere un add-on: una voce in ``CATALOGO`` (e lo slug nei tipi di
``shared/src/elefixAddons.ts``). Uno slug sconosciuto che arriva da ELEFIX si mostra
comunque, con le etichette di ELEFIX (§19.5: mai andare in errore).
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass

from django.conf import settings
from django.core.cache import cache

from . import elefix

log = logging.getLogger(__name__)

UI_FLAGS_CACHE_KEY = "elefix:addons:ui_flags"
LISTING_CACHE_KEY = "elefix:addons:listing"
CACHE_SECONDS = 60  # §20.4: le ui-flags cambiano di rado, ELEFIX non mette cache
FAIL_CACHE_SECONDS = 30  # ELEFIX giù: per un po' non lo si richiama a ogni richiesta

# Stati per la UI (pannello e sito)
ATTIVO = "attivo"
NON_ATTIVO = "non_attivo"
NON_DISPONIBILE = "non_disponibile"

STATI_ATTIVI = ("active", "grace")


@dataclass(frozen=True)
class AddonInfo:
    slug: str
    nome: str
    sezione: str  # sezione della guida ELEFIX
    gruppo: str  # groups[*].key di §19.5 (o il nostro, per gli add-on non ancora nel listing)
    sblocca: str  # cosa sblocca in GetInvolved
    fallback: str  # cosa succede senza (regola "fallback obbligatorio")
    env_enabled: str
    env_status: str = ""
    env_subscribe: str = ""
    solo_team: bool = False  # grant manuale del team ELEFIX, non ancora a listino
    dove: str = ""  # dove si vede in GetInvolved quando è attivo


# Ordine = ordine della tabella "Add-on a pagamento" della guida.
CATALOGO: dict[str, AddonInfo] = {a.slug: a for a in (
    AddonInfo(
        "invoicing_sdi", "Fatturazione elettronica SDI", "§16", "invoicing",
        "Fattura elettronica allo SDI per chi la chiede al checkout o dalla pagina dell'ordine "
        "(aziende, associazioni), con la nota di credito dopo un rimborso.",
        "Documento di cortesia in PDF, non fiscale: lo staff emette la fattura col suo gestionale "
        "e la segna come emessa.",
        "INVOICING_ENABLED", dove="Pannello → Fatture; sito → pagina dell'ordine",
    ),
    AddonInfo(
        "booking_subscription", "Abbonamento Booking", "§17", "payments",
        "Fasce «prenota ora, paga all'ingresso»: il posto si tiene senza pagamento online.",
        "Solo fasce con pagamento online. Allo scadere dell'abbonamento le fasce all'ingresso "
        "tornano a pagamento online da sole; le prenotazioni fatte restano valide.",
        "BOOKING_SUBSCRIPTION_ACTIVE", "BOOKING_SUBSCRIPTION_STATUS", "BOOKING_SUBSCRIPTION_SUBSCRIBE_URL",
        dove="Gestione evento → Biglietti, scanner",
    ),
    AddonInfo(
        "whatsapp", "WhatsApp Business", "§18", "notifications",
        "Conferma dei biglietti, promemoria del giorno prima e avvisi della festa su WhatsApp, "
        "per chi dà il consenso (pagina dell'ordine o profilo; STOP per smettere).",
        "Biglietti via email e nell'area personale; avvisi in cima al sito. Il consenso non compare.",
        "WHATSAPP_ENABLED", "WHATSAPP_STATUS", "WHATSAPP_SUBSCRIBE_URL",
        dove="Pannello → Avvisi e app; sito → ordine e profilo",
    ),
    AddonInfo(
        "google_business", "Google Business Profile", "§21", "integrations",
        "Scheda Google dell'organizzatore (nome, descrizione, contatti) aggiornata dal pannello, "
        "recensioni lette e risposte da qui.",
        "Sezione nascosta: la scheda e le recensioni si gestiscono direttamente su Google.",
        "GOOGLE_BUSINESS_ENABLED", "GOOGLE_BUSINESS_STATUS",
        dove="Servizi ELEFIX → Google Business Profile",
    ),
    AddonInfo(
        "email_notifications", "Servizio email", "§22", "notifications",
        "Email di cortesia (promemoria, avvisi) oltre a quelle dei biglietti.",
        "Le email dei biglietti e dell'account restano gratuite; il resto si legge nell'area personale.",
        "EMAIL_NOTIFICATIONS_ENABLED", "EMAIL_NOTIFICATIONS_STATUS", "EMAIL_NOTIFICATIONS_SUBSCRIBE_URL",
        dove="Avvisi dello staff (pannello → Avvisi e app)",
    ),
    AddonInfo(
        "google_maps", "Google Maps", "§25", "integrations",
        "Suggerimenti degli indirizzi nel campo Luogo degli eventi.",
        "Indirizzo scritto a mano, senza suggerimenti né coordinate.",
        "GOOGLE_MAPS_ENABLED", "GOOGLE_MAPS_STATUS", "GOOGLE_MAPS_SUBSCRIBE_URL",
        dove="Gestione evento → Luogo",
    ),
    AddonInfo(
        "android_app", "App Android", "§26", "apps",
        "App Android del sito con le notifiche: biglietti, promemoria, avvisi e «il cancello è aperto».",
        "Il sito resta l'esperienza completa, anche dal telefono; avvisi in cima al sito e per email.",
        "ELEFIX_PUSH_ENABLED", "ELEFIX_PUSH_STATUS", "ELEFIX_PUSH_SUBSCRIBE_URL",
        dove="Pannello → Avvisi e app",
    ),
    AddonInfo(
        "signature", "Firma elettronica (SES)", "§27", "documents",
        "Liberatoria foto e video e consenso dei genitori firmati online, con un codice via email.",
        "Si scarica il PDF, si firma a mano e si carica la copia; lo staff la verifica.",
        "SIGNATURE_ENABLED", "SIGNATURE_STATUS", "SIGNATURE_SUBSCRIBE_URL",
        dove="Pannello → Liberatorie; sito → pagina dell'ordine",
    ),
    AddonInfo(
        "open_banking", "Open Banking", "§28", "payments",
        "Bonifici dei biglietti riconosciuti da soli dalla causale: i biglietti partono senza "
        "passaggi a mano.",
        "Il bonifico resta al checkout; lo staff lo vede in banca e segna l'ordine come pagato.",
        "OPEN_BANKING_ENABLED", solo_team=True, dove="Pannello → Bonifici",
    ),
    AddonInfo(
        "ai", "AI (analisi documenti)", "§30", "documents",
        "Importo, esercente e data letti dalla foto dello scontrino delle spese dell'evento; "
        "lo staff conferma.",
        "Importo della spesa scritto a mano: l'AI precompila, non sostituisce mai il campo.",
        "ELEFIX_AI_ENABLED", "ELEFIX_AI_STATUS", "ELEFIX_AI_SUBSCRIBE_URL",
        dove="Pannello → Spese dell'evento",
    ),
    AddonInfo(
        "desktop_app", "App per Windows", "§31", "apps",
        "App per Windows sul pannello, per cassa e scanner: si apre da sola e si aggiorna da sola.",
        "Il pannello dal browser fa tutto.",
        "ELEFIX_DESKTOP_ENABLED", "ELEFIX_DESKTOP_STATUS", "ELEFIX_DESKTOP_SUBSCRIBE_URL",
        dove="Pannello → Avvisi e app",
    ),
    AddonInfo(
        "google_wallet", "Google Wallet", "§37", "wallet",
        "Pulsante «Aggiungi a Google Wallet» sui biglietti.",
        "QR del biglietto nella pagina dell'ordine, nell'email e nel PDF; pulsante nascosto.",
        "GOOGLE_WALLET_ENABLED", "GOOGLE_WALLET_STATUS", "GOOGLE_WALLET_SUBSCRIBE_URL",
        solo_team=True, dove="Sito → I miei biglietti",
    ),
)}

GRUPPI = {
    "notifications": "Notifiche",
    "payments": "Pagamenti",
    "invoicing": "Fatturazione",
    "integrations": "Integrazioni esterne",
    "wallet": "Biglietti e Wallet",
    "apps": "App",
    "documents": "Documenti",
}


# --- env (entitlement) ------------------------------------------------------------

def _valore(nome: str):
    """Valore di settings se c'è (così i test lo cambiano con override_settings), altrimenti env."""
    if not nome:
        return ""
    if hasattr(settings, nome):
        return getattr(settings, nome)
    return os.getenv(nome, "")


def _vero(valore) -> bool:
    if isinstance(valore, bool):
        return valore
    return str(valore or "").strip().lower() in ("1", "true", "yes", "on")


def stato_env(slug: str) -> str:
    """``active`` / ``grace`` / ``locked`` secondo le env dell'add-on (contratto runtime)."""
    info = CATALOGO.get(slug)
    if info is None or not _vero(_valore(info.env_enabled)):
        return "locked"
    status = str(_valore(info.env_status) or "").strip().lower()
    if status == "locked":  # env incoerenti: vince il "no" (fail-closed sull'entitlement)
        return "locked"
    return "grace" if status == "grace" else "active"


def addon_attivo(slug: str) -> bool:
    """L'add-on è utilizzabile (attivo o in grace). Solo env: nessuna chiamata a ELEFIX."""
    return stato_env(slug) in STATI_ATTIVI


# --- ui-flags §20 -----------------------------------------------------------------

def ui_flags(refresh: bool = False) -> dict[str, bool]:
    """``addon_visibility`` di ELEFIX: solo le chiavi toccate dal cliente. Mai un'eccezione."""
    if not refresh:
        cached = cache.get(UI_FLAGS_CACHE_KEY)
        if cached is not None:
            return cached
    try:
        data = elefix.get_json(elefix.url_istanza("ui-flags/"))
        raw = data.get("addon_visibility")
        flags = {str(k): v for k, v in raw.items() if isinstance(v, bool)} if isinstance(raw, dict) else {}
        cache.set(UI_FLAGS_CACHE_KEY, flags, CACHE_SECONDS)
        return flags
    except elefix.ElefixNonDisponibile as exc:
        if exc.reason != "elefix_not_configured":
            log.warning("ui-flags ELEFIX non disponibili (%s): tutto visibile", exc.reason)
        cache.set(UI_FLAGS_CACHE_KEY, {}, FAIL_CACHE_SECONDS)
        return {}


def sezione_visibile(slug: str) -> bool:
    """Nascosta solo se il cliente l'ha spenta dal portale (valore esattamente False)."""
    return ui_flags().get(slug) is not False


def mostra_sezione(slug: str) -> bool:
    """Per le sezioni che esistono solo con l'add-on: attivo e non nascosto dal cliente."""
    return addon_attivo(slug) and sezione_visibile(slug)


# --- listing §19 ------------------------------------------------------------------

def listing(refresh: bool = False) -> dict[str, dict] | None:
    """Add-on di ELEFIX per slug (con ``group_key``/``group_label``), None se non disponibile."""
    if not refresh:
        cached = cache.get(LISTING_CACHE_KEY)
        if cached is not None:
            return cached or None
    try:
        data = elefix.get_json(elefix.url_istanza("addons/"))
    except elefix.ElefixNonDisponibile as exc:
        if exc.reason != "elefix_not_configured":
            log.warning("listing add-on ELEFIX non disponibile (%s)", exc.reason)
        cache.set(LISTING_CACHE_KEY, {}, FAIL_CACHE_SECONDS)
        return None
    per_slug: dict[str, dict] = {}
    groups = data.get("groups")
    for group in groups if isinstance(groups, list) else []:
        if not isinstance(group, dict):
            continue
        for addon in group.get("addons") or []:
            if isinstance(addon, dict) and addon.get("slug"):
                per_slug[str(addon["slug"])] = {
                    **addon, "group_key": str(group.get("key") or ""), "group_label": str(group.get("label") or ""),
                }
    cache.set(LISTING_CACHE_KEY, per_slug, CACHE_SECONDS)
    return per_slug


# --- stato per la UI --------------------------------------------------------------

def _str(v) -> str:
    return v if isinstance(v, str) else ""


def _stato(slug: str, remoto: dict | None, listing_ok: bool, flags: dict) -> dict:
    info = CATALOGO.get(slug)
    env_state = stato_env(slug)
    if remoto and remoto.get("state") in ("active", "grace", "locked", "available"):
        elefix_state = remoto["state"]
    else:
        elefix_state = None

    if elefix_state in STATI_ATTIVI or env_state in STATI_ATTIVI:
        stato_ui = ATTIVO
    elif elefix_state in ("locked", "available") or (elefix.configurato() and info is not None):
        stato_ui = NON_ATTIVO
    else:
        stato_ui = NON_DISPONIBILE
    in_sospeso = (elefix_state or env_state) == "grace"

    portale = elefix.portale_url()
    subscribe = _str((remoto or {}).get("subscribe_url")) or _str(_valore(info.env_subscribe) if info else "") or portale
    manage = _str((remoto or {}).get("manage_url")) or subscribe
    # Le env si rigenerano al riavvio del container: per ~30 s dopo un acquisto ELEFIX
    # dice "attivo" ma il container non lo sa ancora (§17.4).
    in_attesa_riavvio = elefix_state in STATI_ATTIVI and env_state not in STATI_ATTIVI and info is not None

    return {
        "slug": slug,
        "nome": info.nome if info else (_str((remoto or {}).get("name")) or slug),
        "descrizione": _str((remoto or {}).get("description")),
        "icona": _str((remoto or {}).get("icon")),
        "sezione_guida": info.sezione if info else "",
        "gruppo": info.gruppo if info else (_str((remoto or {}).get("group_key")) or "altro"),
        "gruppo_label": GRUPPI.get(info.gruppo if info else "", "") or _str((remoto or {}).get("group_label")) or "Altro",
        "stato": stato_ui,
        "stato_elefix": elefix_state,
        "stato_env": env_state,
        "in_sospeso": in_sospeso,
        "in_attesa_riavvio": in_attesa_riavvio,
        "visibile": flags.get(slug) is not False,
        "sblocca": info.sblocca if info else _str((remoto or {}).get("description")),
        "fallback": info.fallback if info else "",
        "dove": info.dove if info else "",
        "solo_team": bool(info and info.solo_team),
        "conosciuto": info is not None,
        # §19.6: manage_url se attivo o in grace, subscribe_url altrimenti
        "link": manage if stato_ui == ATTIVO else subscribe,
        "link_label": "Gestisci su ELEFIX" if stato_ui == ATTIVO else (
            "Chiedi l'attivazione su ELEFIX" if info and info.solo_team else "Attiva su ELEFIX"),
        "dettagli": (remoto or {}).get("details") if isinstance((remoto or {}).get("details"), dict) else {},
        "listing_disponibile": listing_ok,
    }


def stato(slug: str) -> dict:
    """Stato di un add-on per la UI (usa listing e ui-flags in cache)."""
    remoti = listing()
    return _stato(slug, (remoti or {}).get(slug), remoti is not None, ui_flags())


def panoramica(refresh: bool = False) -> dict:
    """Tutti gli add-on (catalogo + eventuali slug nuovi di ELEFIX) per la pagina Servizi ELEFIX."""
    remoti = listing(refresh=refresh)
    flags = ui_flags(refresh=refresh)
    slugs = list(CATALOGO) + [s for s in (remoti or {}) if s not in CATALOGO]
    return {
        "elefix_configurato": elefix.configurato(),
        "listing_disponibile": remoti is not None,
        "portale_url": elefix.portale_url(),
        "addons": [_stato(s, (remoti or {}).get(s), remoti is not None, flags) for s in slugs],
    }


def flag_pubblici() -> dict[str, dict]:
    """Per il sito e per chi non è staff: solo ``attivo`` e ``visibile``, niente URL né dettagli."""
    flags = ui_flags()
    return {slug: {"attivo": addon_attivo(slug), "visibile": flags.get(slug) is not False} for slug in CATALOGO}
