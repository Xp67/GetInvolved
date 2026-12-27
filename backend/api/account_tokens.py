"""Link monouso per impostare la password: magic-link di ELEFIX e reset.

Un solo meccanismo (modello ``api.AccountToken``) per due usi:

- **primo amministratore** (guida prodotti ELEFIX §10): ELEFIX genera il token,
  lo passa a ``manage.py issue_magic_link`` dentro il container e manda lui
  l'email con ``https://<istanza>/setup-account?token=<token>``. Il comando
  crea (o ritrova) l'account del proprietario col ruolo Super Admin; la pagina
  ``/setup-account`` gli fa scegliere la password, lo fa entrare e avvisa
  ELEFIX (``onboarding-callback``);
- **password dimenticata**: il sito genera il token e lo manda per email
  (broker ELEFIX, categoria ``account``, dalla coda ``OutboxEmail``) con il
  link ``/reimposta-password?token=<token>``.

Regole comuni: token opaco di 256 bit, nel DB solo lo sha256, una volta sola
(consumo con un UPDATE condizionato: due richieste insieme non lo usano
entrambe), scadenza, confronto a tempo costante. Cambiare la password così
invalida anche le sessioni JWT già aperte (``backend/auth_tokens.py``).
"""
from __future__ import annotations

import hashlib
import hmac
import html
import logging
import secrets
from dataclasses import dataclass
from datetime import timedelta

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone, translation

from .models import AccountToken, Role

logger = logging.getLogger(__name__)

SUPER_ADMIN_ROLE = 'Super Admin'
# Lunghezza minima del token che accettiamo da ELEFIX: token_urlsafe(32) ne fa 43.
MIN_TOKEN_LENGTH = 32
MAX_TOKEN_LENGTH = 256
CALLBACK_TIMEOUT = (3, 5)


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


def new_raw_token() -> str:
    return secrets.token_urlsafe(32)


def reset_lifetime() -> timedelta:
    return timedelta(minutes=settings.PASSWORD_RESET_MINUTES)


# --- Emissione ------------------------------------------------------------------

def invalidate_active(purpose: str, email: str) -> int:
    """Chiude i link ancora validi di questo tipo per l'email (resta valido solo l'ultimo)."""
    return AccountToken.objects.filter(
        purpose=purpose, email__iexact=email, consumed_at__isnull=True,
    ).update(consumed_at=timezone.now())


def issue(purpose: str, email: str, lifetime: timedelta, user=None, raw: str | None = None) -> str:
    """Salva un nuovo link e ne restituisce il token in chiaro (che non si salva)."""
    raw = raw or new_raw_token()
    AccountToken.objects.create(
        purpose=purpose, email=email.strip().lower(), user=user,
        token_hash=hash_token(raw), expires_at=timezone.now() + lifetime,
    )
    return raw


# --- Verifica e consumo ---------------------------------------------------------

@dataclass
class Lookup:
    token: AccountToken | None
    # '' = valido; altrimenti 'invalid' (sconosciuto), 'used', 'expired'
    problem: str

    @property
    def ok(self) -> bool:
        return not self.problem


def lookup(raw: str, purpose: str) -> Lookup:
    raw = (raw or '').strip()
    if not (MIN_TOKEN_LENGTH <= len(raw) <= MAX_TOKEN_LENGTH):
        return Lookup(None, 'invalid')
    digest = hash_token(raw)
    token = AccountToken.objects.select_related('user').filter(token_hash=digest, purpose=purpose).first()
    # Il lookup è per sha256 (indice unico): il tempo della query non dice niente
    # del token. Il confronto finale è comunque a tempo costante.
    if token is None or not hmac.compare_digest(token.token_hash, digest):
        return Lookup(None, 'invalid')
    if token.consumed_at is not None:
        return Lookup(token, 'used')
    if token.expires_at <= timezone.now():
        return Lookup(token, 'expired')
    return Lookup(token, '')


def _consume(token: AccountToken) -> bool:
    """Segna il link come usato. Falso se nel frattempo l'ha usato un'altra richiesta."""
    now = timezone.now()
    return AccountToken.objects.filter(
        pk=token.pk, consumed_at__isnull=True, expires_at__gt=now,
    ).update(consumed_at=now) == 1


def password_errors(password: str, user=None) -> list[str]:
    """Stessi controlli di Django (AUTH_PASSWORD_VALIDATORS), con i messaggi in italiano."""
    if not password:
        return ['Scegli una password.']
    with translation.override('it'):
        try:
            validate_password(password, user=user)
        except ValidationError as exc:
            return [str(m) for m in exc.messages]
    return []


class TokenProblem(Exception):
    def __init__(self, problem: str):
        super().__init__(problem)
        self.problem = problem


class WeakPassword(Exception):
    def __init__(self, messages: list[str]):
        super().__init__(' '.join(messages))
        self.messages = messages


def set_password_with_token(raw: str, purpose: str, password: str):
    """Imposta la password dell'account del link e lo consuma. Restituisce l'utente.

    ``TokenProblem`` se il link non vale (sconosciuto, usato, scaduto),
    ``WeakPassword`` se la password non passa i controlli (il link resta valido).
    """
    found = lookup(raw, purpose)
    if not found.ok:
        raise TokenProblem(found.problem)
    token = found.token
    if purpose == AccountToken.PURPOSE_SETUP:
        user = token.user or ensure_owner(token.email)[0]
    else:
        user = token.user
        if user is None or not user.is_active:
            raise TokenProblem('invalid')
    errors = password_errors(password, user)
    if errors:
        raise WeakPassword(errors)
    with transaction.atomic():
        if not _consume(token):
            raise TokenProblem('used')
        if purpose == AccountToken.PURPOSE_SETUP:
            _grant_owner(user)
        user.set_password(password)
        user.save()
        # Un link usato chiude anche gli altri ancora aperti per lo stesso account.
        AccountToken.objects.filter(
            purpose=purpose, email__iexact=token.email, consumed_at__isnull=True,
        ).update(consumed_at=timezone.now())
    return user


# --- Primo amministratore (ELEFIX §10) ------------------------------------------

def _unique_username(email: str) -> str:
    User = get_user_model()
    base = (email.split('@')[0] or 'admin').lower()[:140]
    username, n = base, 1
    while User.objects.filter(username=username).exists():
        username = f'{base}{n}'
        n += 1
    return username


def _grant_owner(user) -> None:
    role, _ = Role.objects.get_or_create(
        name=SUPER_ADMIN_ROLE,
        defaults={'description': 'Accesso completo a tutto il pannello.', 'is_deletable': False},
    )
    user.roles.add(role)
    changed = []
    for field in ('is_active', 'is_staff', 'is_superuser'):
        if not getattr(user, field):
            setattr(user, field, True)
            changed.append(field)
    if changed:
        user.save(update_fields=changed)


def ensure_owner(email: str):
    """Account del proprietario con ruolo Super Admin. Restituisce (utente, creato).

    Un account nuovo non ha password finché il proprietario non apre il link.
    Se l'email ha già un account (anche da cliente) diventa amministratore:
    l'email del proprietario la stabilisce ELEFIX (guida §24.9, bootstrap).
    """
    User = get_user_model()
    email = email.strip().lower()
    user = User.objects.filter(email__iexact=email).first()
    created = user is None
    if created:
        user = User(email=email, username=_unique_username(email))
        user.set_unusable_password()
        user.save()
    _grant_owner(user)
    return user, created


def issue_owner_link(email: str, raw: str, days: int):
    """Cuore di ``manage.py issue_magic_link``. Restituisce (utente, creato, link)."""
    email = email.strip().lower()
    with transaction.atomic():
        user, created = ensure_owner(email)
        existing = AccountToken.objects.filter(token_hash=hash_token(raw)).first()
        if existing is not None:
            # Stesso token emesso di nuovo (ELEFIX ritenta): idempotente.
            if existing.purpose != AccountToken.PURPOSE_SETUP or existing.email != email:
                raise ValueError('token già usato per un altro link')
            if existing.consumed_at is None:
                existing.expires_at = timezone.now() + timedelta(days=days)
                existing.user = user
                existing.save(update_fields=['expires_at', 'user'])
            return user, created, existing
        invalidate_active(AccountToken.PURPOSE_SETUP, email)
        issue(AccountToken.PURPOSE_SETUP, email, timedelta(days=days), user=user, raw=raw)
        link = AccountToken.objects.get(token_hash=hash_token(raw))
    return user, created, link


def owner_onboarding_completed(email: str) -> bool:
    """Per ``GET /api/v1/users/onboarding/status/``: il proprietario può entrare?"""
    User = get_user_model()
    user = User.objects.filter(email__iexact=(email or '').strip()).first()
    return bool(user and user.is_active and user.has_usable_password() and user.is_super_admin)


def notify_elefix_onboarding_completed(email: str) -> bool:
    """``POST /api/v1/instances/onboarding-callback/`` (guida §10.1, passo 5).

    Best effort: se la chiamata si perde, ELEFIX ricostruisce lo stato ogni 10
    minuti con ``GET /api/v1/users/onboarding/status/`` (§10.4).
    """
    base = settings.ELEFIX_BASE_URL
    slug = settings.ELEFIX_INSTANCE_SLUG
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    if not (base and slug and token):
        logger.info('onboarding-callback non inviato: istanza non collegata a ELEFIX')
        return False
    try:
        resp = requests.post(
            f'{base}/api/v1/instances/onboarding-callback/',
            json={'slug': slug, 'email': email},
            headers={'X-Elefix-Auth-Token': token},
            timeout=CALLBACK_TIMEOUT,
        )
    except requests.RequestException as exc:
        logger.warning('onboarding-callback a ELEFIX fallito (ci pensa la riconciliazione): %s', exc)
        return False
    if resp.status_code != 200:
        logger.warning('onboarding-callback a ELEFIX: HTTP %s %s', resp.status_code, resp.text[:300])
        return False
    return True


# --- Password dimenticata -------------------------------------------------------

def request_password_reset(email: str) -> bool:
    """Mette in coda l'email di reset se l'account esiste. Il chiamante risponde sempre uguale."""
    from biglietteria.outbox import enqueue_password_reset

    User = get_user_model()
    email = (email or '').strip().lower()
    user = User.objects.filter(email__iexact=email, is_active=True).first() if email else None
    if user is None:
        return False
    with transaction.atomic():
        invalidate_active(AccountToken.PURPOSE_RESET, user.email)
        enqueue_password_reset(user.email)
    return True


def _durata(minutes: int) -> str:
    if minutes % 60:
        return f'{minutes} minuti'
    hours = minutes // 60
    return '1 ora' if hours == 1 else f'{hours} ore'


def reset_url(raw: str) -> str:
    base = (settings.FRONTEND_URL or settings.SITE_URL or '').rstrip('/')
    return f'{base}/reimposta-password?token={raw}'


def build_password_reset_email(to: str) -> dict | None:
    """Contenuto dell'email di reset, con un link nuovo. None se l'account non c'è più.

    Il token nasce qui, all'invio (nella coda c'è solo l'indirizzo: il token in
    chiaro non si salva da nessuna parte). Non chiude i link precedenti: se un
    tentativo d'invio è arrivato ma è sembrato fallito, il link spedito resta buono.
    """
    User = get_user_model()
    user = User.objects.filter(email__iexact=to, is_active=True).first()
    if user is None:
        return None
    raw = issue(AccountToken.PURPOSE_RESET, user.email, reset_lifetime(), user=user)
    url = reset_url(raw)
    site = settings.SITE_NAME
    minutes = settings.PASSWORD_RESET_MINUTES
    durata = _durata(minutes)
    subject = f'Reimposta la password · {site}'
    text = (
        f'Ciao,\n\nqualcuno (speriamo tu) ha chiesto di reimpostare la password del tuo account su {site}.\n\n'
        f'Scegli una nuova password da qui:\n{url}\n\n'
        f'Il link vale {durata} e una volta sola.\n'
        'Se non sei stato tu, ignora questa email: la password resta quella di prima.\n'
    )
    body = (
        f'<p>Ciao,</p><p>qualcuno (speriamo tu) ha chiesto di reimpostare la password del tuo account su '
        f'<strong>{html.escape(site)}</strong>.</p>'
        f'<p><a href="{html.escape(url)}">Scegli una nuova password</a></p>'
        f'<p>Il link vale {durata} e una volta sola.<br>'
        'Se non sei stato tu, ignora questa email: la password resta quella di prima.</p>'
    )
    return {'to': user.email, 'subject': subject, 'text': text, 'html': body}
