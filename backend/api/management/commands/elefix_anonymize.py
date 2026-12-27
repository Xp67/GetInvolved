"""Anonimizza i dati personali dopo la copia della produzione sullo staging ELEFIX.

Hook ``anonymize`` di ``elefix.yaml`` (guida prodotti ELEFIX §36.5). ELEFIX lo
esegue nel container dello staging dopo aver ripristinato il dump della
produzione e migrato; se esce con un codice diverso da 0, ELEFIX svuota il DB
dello staging (meglio vuoto che con dati veri). Tutto in una transazione:
o si anonimizza tutto o niente.

- utenti: email ``utente-<id>@example.test``, username, nome, telefono, bio,
  avatar, luogo; password tutte uguali a ``STAGING_ANONYMIZE_PASSWORD`` se
  impostata (così il team entra con ``utente-<id>@example.test``), altrimenti
  inutilizzabili;
- organizzatori: ragione sociale, indirizzo, partita IVA, nome, codice fiscale;
- ordini e biglietti: email dell'acquirente, nomi dei titolari, id dei
  pagamenti e dei rimborsi Stripe, errori di pagamento;
- PR: dati per i pagamenti (nome, codice fiscale, indirizzo, IBAN);
- giochi: nickname pubblici e IP delle partite;
- coda email, pass Google Wallet (id degli oggetti Google veri), dati del
  provider del titolo fiscale, sessioni: cancellati o svuotati.

Gira solo con ``ELEFIX_ENVIRONMENT=staging`` (o ``--force``, per prove in
locale): in produzione cancellerebbe i dati veri. Ripetibile.

``COVERED`` elenca i campi trattati: ``backend/tests_elefix_servizi.py``
controlla che ogni campo email/IP/dato personale dei modelli sia qui o fra le
eccezioni motivate, così un campo nuovo non resta in chiaro per distrazione.
"""
from __future__ import annotations

import os

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.contrib.sessions.models import Session
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import CharField, Value
from django.db.models.functions import Cast, Concat

# (app_label.Model, campo) trattati da questo comando.
COVERED = {
    ("api.User", "email"), ("api.User", "username"), ("api.User", "first_name"),
    ("api.User", "last_name"), ("api.User", "phone_number"), ("api.User", "bio"),
    ("api.User", "avatar"), ("api.User", "location"), ("api.User", "password"),
    ("api.OrganizerProfile", "company_name"), ("api.OrganizerProfile", "company_address"),
    ("api.OrganizerProfile", "vat_number"), ("api.OrganizerProfile", "first_name_org"),
    ("api.OrganizerProfile", "last_name_org"), ("api.OrganizerProfile", "fiscal_code"),
    ("api.Ticket", "holder_name"),
    ("biglietteria.Order", "buyer_email"), ("biglietteria.Order", "stripe_payment_intent_id"),
    ("biglietteria.Order", "last_payment_error"),
    ("biglietteria.OrderLine", "holder_names"),
    ("biglietteria.PaymentRecord", "payment_intent_id"),
    ("biglietteria.Refund", "provider_refund_id"), ("biglietteria.Refund", "error"),
    ("biglietteria.OutboxEmail", "to"),
    ("biglietteria.FiscalTitle", "provider_id"), ("biglietteria.FiscalTitle", "provider_data"),
    ("pr.PrPayoutDetails", "full_name"), ("pr.PrPayoutDetails", "fiscal_code"),
    ("pr.PrPayoutDetails", "address"), ("pr.PrPayoutDetails", "iban"),
    ("giochi.ProfiloGiocatore", "nickname"), ("giochi.Partita", "ip"),
}


def _pk_text(prefix: str, suffix: str = ""):
    parts = [Value(prefix), Cast("pk", CharField())]
    if suffix:
        parts.append(Value(suffix))
    return Concat(*parts, output_field=CharField())


class Command(BaseCommand):
    help = "Anonimizza i dati personali (staging ELEFIX, hook anonymize)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--force", action="store_true",
            help="Esegue anche fuori dallo staging ELEFIX (solo per prove su un DB di sviluppo).",
        )

    def handle(self, *args, **opts):
        env = getattr(settings, "ELEFIX_ENVIRONMENT", "production")
        if env != "staging" and not opts["force"]:
            raise CommandError(
                f"ELEFIX_ENVIRONMENT={env!r}: elefix_anonymize gira solo sullo staging "
                "(o con --force su un DB di prova)."
            )
        with transaction.atomic():
            counts = self._anonymize()
        summary = ", ".join(f"{k} {v}" for k, v in counts.items())
        self.stdout.write(f"anonimizzazione completata: {summary}")

    def _anonymize(self) -> dict:
        from api.models import OrganizerProfile, Ticket, User
        from biglietteria.models import (
            FiscalTitle, Order, OrderLine, OutboxEmail, PaymentRecord, Refund, WalletPass,
        )
        from giochi.models import Partita, ProfiloGiocatore
        from giochi.nickname import normalizza
        from pr.models import PrPayoutDetails

        counts: dict[str, int] = {}
        password = os.getenv("STAGING_ANONYMIZE_PASSWORD", "")
        # Prima un valore che nessun dato vero può avere, poi quello finale: un update
        # in blocco non urta mai il vincolo unique contro una riga non ancora riscritta.
        User.objects.update(email=_pk_text("#anon#"), username=_pk_text("#anon#"))
        counts["utenti"] = User.objects.update(
            email=_pk_text("utente-", "@example.test"),
            username=_pk_text("utente-"),
            first_name=Value("Utente"),
            last_name=Cast("pk", CharField()),
            phone_number=None, bio=None, avatar=None, location=None,
            password=make_password(password or None),
        )
        counts["organizzatori"] = OrganizerProfile.objects.update(
            company_name=_pk_text("Organizzatore "), company_address=None, vat_number=None,
            first_name_org=None, last_name_org=None, fiscal_code=None,
        )
        counts["biglietti"] = Ticket.objects.exclude(holder_name="").update(holder_name=_pk_text("Titolare "))
        counts["ordini"] = Order.objects.update(
            buyer_email=Concat(Value("utente-"), Cast("buyer_id", CharField()), Value("@example.test"),
                               output_field=CharField()),
            stripe_payment_intent_id=Concat(Value("anon_pi_order_"), Cast("pk", CharField()),
                                            output_field=CharField()),
            last_payment_error=Value(""),
        )
        Order.objects.filter(payment_provider=Order.PROVIDER_FREE).update(stripe_payment_intent_id="")
        for line in OrderLine.objects.exclude(holder_names=[]).iterator():
            line.holder_names = [f"Titolare {i + 1}" for i in range(len(line.holder_names or []))]
            line.save(update_fields=["holder_names"])
        PaymentRecord.objects.update(payment_intent_id=_pk_text("anon_pi_"))
        Refund.objects.update(provider_refund_id=Value(""), error=Value(""))
        counts["email in coda"] = OutboxEmail.objects.all().delete()[0]
        # Gli object_id sono pass Google veri: lo staging non deve aggiornarli né revocarli.
        counts["pass Wallet"] = WalletPass.objects.all().delete()[0]
        FiscalTitle.objects.update(provider_id=Value(""), provider_data={})
        PrPayoutDetails.objects.update(
            full_name=_pk_text("PR "), fiscal_code=Value("XXXXXX00X00X000X"),
            address=Value(""), iban=Value(""),
        )
        # "#" non è ammesso nei nickname (giochi/nickname.py FORMA): passo intermedio sicuro.
        ProfiloGiocatore.objects.update(nickname_normalizzato=_pk_text("#"))
        for pk in ProfiloGiocatore.objects.values_list("pk", flat=True).iterator():
            nick = f"giocatore{pk}"[:16]
            ProfiloGiocatore.objects.filter(pk=pk).update(nickname=nick, nickname_normalizzato=normalizza(nick))
        Partita.objects.exclude(ip=None).update(ip=None)
        counts["sessioni"] = Session.objects.all().delete()[0]
        return counts
