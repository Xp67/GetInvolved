"""Magic-link del primo amministratore (guida prodotti ELEFIX §10, hook ``issue_magic_link``).

ELEFIX lo esegue nel container dell'istanza appena creata (e a ogni reinvio
dal portale)::

    python manage.py issue_magic_link --email <owner-email> --token <opaco> --days <N>

- crea l'account del proprietario se non c'è (senza password) o ritrova
  quello con la stessa email, e gli dà il ruolo Super Admin;
- salva il link: sha256 del token, scadenza fra ``--days`` giorni, una volta
  sola; i link precedenti ancora aperti per la stessa email si chiudono;
- ELEFIX manda poi l'email con ``https://<istanza>/setup-account?token=<token>``.

ELEFIX guarda solo il codice d'uscita (0 = fatto; altrimenti salva le ultime
righe dell'output come errore dell'onboarding). Su stdout esce una riga sola,
senza il token::

    issue_magic_link ok: email=<email> account=<creato|esistente> scade=<ISO 8601 UTC>

Rilanciarlo con lo stesso token (ELEFIX che ritenta) non crea doppioni.
"""
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email

from api import account_tokens as at

MAX_DAYS = 90


class Command(BaseCommand):
    help = "Emette il magic-link del primo amministratore (contratto ELEFIX §10)."

    def add_arguments(self, parser):
        parser.add_argument('--email', required=True, help="Email del proprietario dell'istanza.")
        parser.add_argument('--token', required=True, help='Token opaco generato da ELEFIX.')
        parser.add_argument('--days', type=int, default=7, help='Giorni di validità del link (default 7).')

    def handle(self, *args, **opts):
        email = (opts['email'] or '').strip().lower()
        token = (opts['token'] or '').strip()
        days = opts['days']
        try:
            validate_email(email)
        except ValidationError:
            raise CommandError(f'email non valida: {email!r}')
        if not (at.MIN_TOKEN_LENGTH <= len(token) <= at.MAX_TOKEN_LENGTH):
            raise CommandError(f'token lungo {len(token)} caratteri: ne servono fra '
                               f'{at.MIN_TOKEN_LENGTH} e {at.MAX_TOKEN_LENGTH}')
        if not (1 <= days <= MAX_DAYS):
            raise CommandError(f'--days deve stare fra 1 e {MAX_DAYS}')
        try:
            _user, created, link = at.issue_owner_link(email, token, days)
        except ValueError as exc:
            raise CommandError(str(exc))
        expires = link.expires_at.strftime('%Y-%m-%dT%H:%M:%SZ')
        account = 'creato' if created else 'esistente'
        self.stdout.write(f'issue_magic_link ok: email={email} account={account} scade={expires}')
