"""Nickname pubblici: forma ammessa e filtro sulle parole offensive.

Il filtro è volutamente semplice (elenco di radici, con le sostituzioni più comuni
come 0→o, 1→i, 3→e, 4→a, 5→s, @→a). Non sostituisce il controllo a mano:
gli organizzatori possono cambiare un nickname o escludere l'utente dall'admin.
TODO: allungare l'elenco con chi gestisce la community.
"""

import re
import unicodedata

LUNGHEZZA_MIN = 3
LUNGHEZZA_MAX = 16  # come LUNGHEZZA_NOME della fuga di Zucco

FORMA = re.compile(r"^[A-Za-zÀ-ÖØ-öø-ÿ0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 _.\-]*$")

RISERVATI = {"admin", "amministratore", "staff", "organizzatore", "getinvolved", "getinvolvd", "busthorror", "moderatore", "sistema"}

# Radici offensive (italiano e inglese). Si cercano dentro il nickname normalizzato e senza separatori.
RADICI_OFFENSIVE = (
    "cazz", "minchi", "fottut", "vaffancul", "fancul", "stronz", "puttan", "troia", "mignott", "zoccol",
    "bastard", "coglion", "froci", "ricchion", "terron", "mongolo", "ritardat", "nazist", "hitler",
    "porcodio", "diocan", "dioporc", "pompin", "inculat", "sborr",
    "fuck", "shit", "bitch", "cunt", "nigg", "fagg", "whore", "slut", "pussy",
)
# Le radici corte o ambigue ("negr" in negroni, "duce" in produce) restano fuori: meglio il controllo a mano.

SOSTITUZIONI = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s", "!": "i", "|": "i"})


def normalizza(testo):
    """Forma per confronti: minuscole, senza accenti e senza spazi doppi."""
    testo = unicodedata.normalize("NFKD", testo or "")
    testo = "".join(c for c in testo if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", testo).strip().lower()


def pulisci(testo):
    """Il nickname come verrà salvato: spazi ripuliti, niente caratteri di controllo."""
    testo = unicodedata.normalize("NFC", str(testo or ""))
    testo = "".join(c for c in testo if unicodedata.category(c)[0] != "C" or c == " ")
    return re.sub(r"\s+", " ", testo).strip()


def e_offensivo(testo):
    compatto = re.sub(r"[^a-z]", "", normalizza(testo).translate(SOSTITUZIONI))
    # Lettere ripetute ("cazzzzo") ridotte a due.
    compatto = re.sub(r"(.)\1{2,}", r"\1\1", compatto)
    return any(radice in compatto for radice in RADICI_OFFENSIVE)


def errore_nickname(testo, utente=None):
    """Ritorna None se il nickname va bene, altrimenti il motivo in italiano."""
    if len(testo) < LUNGHEZZA_MIN or len(testo) > LUNGHEZZA_MAX:
        return f"Il nickname deve avere da {LUNGHEZZA_MIN} a {LUNGHEZZA_MAX} caratteri."
    if not FORMA.match(testo):
        return "Usa lettere, numeri, spazi e i segni _ . - (all'inizio una lettera o un numero)."
    norm = normalizza(testo)
    if norm in RISERVATI:
        return "Questo nickname è riservato."
    if e_offensivo(testo):
        return "Questo nickname non è ammesso."
    if utente is not None:
        # Il nickname è pubblico: non deve ripetere email o nome dell'utente.
        email = (getattr(utente, "email", "") or "").lower()
        locale = email.split("@")[0]
        if locale and len(locale) >= LUNGHEZZA_MIN and locale in norm.replace(" ", ""):
            return "Non usare la tua email come nickname: è pubblico."
        nome_completo = normalizza(f"{getattr(utente, 'first_name', '')}{getattr(utente, 'last_name', '')}")
        if getattr(utente, "last_name", "") and nome_completo and nome_completo.replace(" ", "") == norm.replace(" ", ""):
            return "Non usare nome e cognome come nickname: è pubblico."
    return None
