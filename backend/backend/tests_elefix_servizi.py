"""Test dei servizi ELEFIX aggiunti con l'audit (docs/ELEFIX_AUDIT.md).

- email sullo staging solo a indirizzi di prova (guida §36.4);
- hook ``anonymize`` per la copia dei dati sullo staging (guida §36.5);
- dashboard GA4 dell'istanza tramite ELEFIX (guida §7.5), con ELEFIX simulato;
- widget feedback solo nel pannello, mai nel sito pubblico (guida §6.2).
"""
import re
from pathlib import Path
from unittest import mock

import requests
from django.apps import apps
from django.core import mail
from django.core.cache import cache
from django.core.mail import EmailMessage
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import models
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.management.commands.elefix_anonymize import COVERED
from api.models import AppPermission, Role, User
from api.permission_registry import Perms

REPO = Path(__file__).resolve().parents[2]

STAGING_MAIL = dict(
    EMAIL_BACKEND="backend.staging_email.StagingAllowlistBackend",
    STAGING_EMAIL_INNER_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    STAGING_EMAIL_ALLOWLIST=["team@busthorror.com"],
)


@override_settings(**STAGING_MAIL)
class StagingEmailTests(TestCase):
    def test_only_test_addresses_receive(self):
        msg = EmailMessage(
            "Reset", "x", "Bus Thorror <noreply@x.it>",
            to=["cliente@gmail.com", "Team <TEAM@busthorror.com>", "utente-4@example.test"],
            cc=["altro@gmail.com"], bcc=["nascosto@gmail.com"],
        )
        self.assertEqual(msg.send(), 1)
        self.assertEqual(len(mail.outbox), 1)
        sent = mail.outbox[0]
        self.assertEqual(sent.to, ["Team <TEAM@busthorror.com>", "utente-4@example.test"])
        self.assertEqual(sent.cc, [])
        self.assertEqual(sent.bcc, [])

    def test_no_allowed_recipient_sends_nothing(self):
        with self.assertLogs("backend.staging_email", "INFO"):
            sent = EmailMessage("Biglietto", "x", "a@x.it", to=["cliente@gmail.com"]).send()
        self.assertEqual(sent, 0)
        self.assertEqual(mail.outbox, [])


class StagingEmailSettingsTests(TestCase):
    def test_settings_wrap_backend_on_staging(self):
        import importlib
        import os

        from backend import settings as product_settings

        with mock.patch.dict(os.environ, {"ELEFIX_ENVIRONMENT": "staging", "EMAIL_BACKEND": ""}):
            reloaded = importlib.reload(product_settings)
            try:
                self.assertEqual(reloaded.EMAIL_BACKEND, "backend.staging_email.StagingAllowlistBackend")
                self.assertTrue(reloaded.STAGING_EMAIL_INNER_BACKEND.endswith("EmailBackend"))
                self.assertNotEqual(reloaded.STAGING_EMAIL_INNER_BACKEND, reloaded.EMAIL_BACKEND)
            finally:
                os.environ.pop("ELEFIX_ENVIRONMENT", None)
        reloaded = importlib.reload(product_settings)
        self.assertNotEqual(reloaded.EMAIL_BACKEND, "backend.staging_email.StagingAllowlistBackend")


class AnonymizeTests(TestCase):
    def setUp(self):
        self.mario = User.objects.create_user(
            username="mario", email="mario.rossi@gmail.com", password="segreta",
            first_name="Mario", last_name="Rossi", phone_number="3331234567",
        )
        # Un utente vero che si chiama già come il valore anonimo di un altro.
        self.omonimo = User.objects.create_user(
            username=f"utente-{self.mario.pk}", email=f"utente-{self.mario.pk}@example.test", password="x",
        )

    def test_refuses_outside_staging(self):
        with self.assertRaises(CommandError):
            call_command("elefix_anonymize")
        self.mario.refresh_from_db()
        self.assertEqual(self.mario.email, "mario.rossi@gmail.com")

    @override_settings(ELEFIX_ENVIRONMENT="staging")
    def test_anonymizes_users(self):
        call_command("elefix_anonymize", stdout=mock.Mock())
        self.mario.refresh_from_db()
        self.assertEqual(self.mario.email, f"utente-{self.mario.pk}@example.test")
        self.assertEqual(self.mario.username, f"utente-{self.mario.pk}")
        self.assertEqual((self.mario.first_name, self.mario.last_name), ("Utente", str(self.mario.pk)))
        self.assertIsNone(self.mario.phone_number)
        self.assertFalse(self.mario.check_password("segreta"))
        self.omonimo.refresh_from_db()
        self.assertEqual(self.omonimo.email, f"utente-{self.omonimo.pk}@example.test")

    @override_settings(ELEFIX_ENVIRONMENT="staging")
    def test_shared_password_and_repeatable(self):
        with mock.patch.dict("os.environ", {"STAGING_ANONYMIZE_PASSWORD": "prova-staging"}):
            call_command("elefix_anonymize", stdout=mock.Mock())
            call_command("elefix_anonymize", stdout=mock.Mock())
        self.mario.refresh_from_db()
        self.assertTrue(self.mario.check_password("prova-staging"))

    def test_every_personal_field_is_covered(self):
        """Un campo personale nuovo va anonimizzato (COVERED) o messo fra le eccezioni."""
        personal_names = re.compile(
            r"(^|_)(email|phone|first_name|last_name|full_name|holder_names?|address|fiscal_code|"
            r"vat_number|iban|location|bio|nickname|avatar|"
            # campi in italiano degli add-on documenti
            r"telefono|codice_fiscale|partita_iva|pec|indirizzo|denominazione|firmatario|minore|controparte)(_|$)"
        )
        # Campi personali che restano: motivo accanto.
        exempt = {
            ("giochi.ProfiloGiocatore", "nickname_normalizzato"),  # riscritto insieme a nickname
            ("api.Event", "location"),  # luogo pubblico dell'evento, non un dato personale
            # IBAN e intestatario dell'organizzazione, mostrati a chi paga: non sono di un cliente
            ("bonifici.ImpostazioniBonifico", "iban"),
        }
        project_apps = {"api", "biglietteria", "pr", "giochi", "vetrina", "luoghi", "events", "chisiamo",
                        "fatture", "bonifici", "liberatorie", "spese"}
        missing = []
        for model in apps.get_models():
            label = f"{model._meta.app_label}.{model.__name__}"
            if model._meta.app_label not in project_apps:
                continue
            for field in model._meta.concrete_fields:
                personal = isinstance(field, (models.EmailField, models.GenericIPAddressField)) or (
                    personal_names.search(field.name)
                )
                key = (label, field.name)
                if personal and key not in COVERED and key not in exempt:
                    missing.append(key)
        self.assertEqual(missing, [], "campi personali non anonimizzati da elefix_anonymize")

    def test_hook_declared_in_manifest(self):
        manifest = (REPO / "elefix.yaml").read_text(encoding="utf-8")
        self.assertIn('anonymize: "python manage.py elefix_anonymize"', manifest)


def _resp(status, body):
    r = mock.Mock(status_code=status, content=b"x")
    r.json.return_value = body
    return r


@override_settings(ELEFIX_BASE_URL="https://elefix.test", ELEFIX_INSTANCE_AUTH_TOKEN="tok")
class AnalyticsDashboardTests(TestCase):
    url = "/api/elefix/analytics/"

    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_user(username="admin", email="a@example.test", password="x")
        self.admin.roles.add(Role.objects.get(name="Super Admin"))
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def test_proxies_dashboard_with_instance_token(self):
        body = {"available": True, "measurement_id": "G-X", "users": 12}
        with mock.patch("backend.elefix_analytics.requests.get", return_value=_resp(200, body)) as get:
            r1 = self.client.get(self.url)
            r2 = self.client.get(self.url)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json(), body)
        self.assertEqual(r2.json(), body)
        get.assert_called_once()
        self.assertEqual(get.call_args.args[0], "https://elefix.test/api/v1/analytics/self/dashboard/")
        self.assertEqual(get.call_args.kwargs["headers"], {"X-Elefix-Auth-Token": "tok"})

    def test_not_ready_is_not_cached(self):
        body = {"available": False, "reason": "ga4_setup_pending"}
        with mock.patch("backend.elefix_analytics.requests.get", return_value=_resp(200, body)) as get:
            self.assertEqual(self.client.get(self.url).json(), body)
            self.client.get(self.url)
        self.assertEqual(get.call_count, 2)

    def test_elefix_down_is_a_placeholder(self):
        with mock.patch("backend.elefix_analytics.requests.get", side_effect=requests.ConnectionError("x")):
            r = self.client.get(self.url)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"available": False, "reason": "elefix_unreachable"})

    @override_settings(ELEFIX_BASE_URL="", ELEFIX_INSTANCE_AUTH_TOKEN="")
    def test_without_elefix(self):
        with mock.patch("backend.elefix_analytics.requests.get") as get:
            r = self.client.get(self.url)
        get.assert_not_called()
        self.assertEqual(r.json(), {"available": False, "reason": "elefix_not_configured"})

    def test_customers_cannot_read(self):
        cliente = User.objects.create_user(username="c", email="c@example.test", password="x")
        client = APIClient()
        client.force_authenticate(cliente)
        self.assertEqual(client.get(self.url).status_code, 403)
        self.assertIn(APIClient().get(self.url).status_code, (401, 403))

    def _staff_with(self, *codenames):
        ruolo = Role.objects.create(name=f"Ruolo {'-'.join(codenames)}")
        ruolo.permissions.add(*AppPermission.objects.filter(codename__in=codenames))
        utente = User.objects.create_user(username=f"s{ruolo.pk}", email=f"s{ruolo.pk}@example.test", password="x")
        utente.roles.add(ruolo)
        client = APIClient()
        client.force_authenticate(utente)
        return client

    def test_staff_without_stats_permission_cannot_read(self):
        # Staff (entra nel pannello) ma senza site.stats_view: niente numeri del sito.
        client = self._staff_with(Perms.TICKETS_SCAN)
        self.assertEqual(client.get(self.url).status_code, 403)

    def test_stats_permission_reads(self):
        client = self._staff_with(Perms.SITE_STATS_VIEW)
        with mock.patch("backend.elefix_analytics.requests.get", return_value=_resp(200, {"available": False, "reason": "ga4_setup_pending"})):
            self.assertEqual(client.get(self.url).status_code, 200)

    def test_super_admin_has_stats_permission(self):
        perm = AppPermission.objects.get(codename=Perms.SITE_STATS_VIEW)
        self.assertEqual(perm.category.name, "Sito")
        self.assertTrue(Role.objects.get(name="Super Admin").permissions.filter(pk=perm.pk).exists())
        self.assertFalse(Role.objects.get(name="Base").permissions.filter(pk=perm.pk).exists())


class WidgetPlacementTests(TestCase):
    """Guida §6.2: il widget sta solo nel layout del pannello, mai nel sito pubblico."""

    MARKERS = ("data-elefix-token", "WIDGET_TOKEN", "WIDGET_SRC", "ELEFIX_CONFIG")

    def test_public_site_sources_do_not_mount_widget(self):
        offenders = []
        for folder in ("client/src", "client/index.html"):
            path = REPO / folder
            files = [path] if path.is_file() else [p for p in path.rglob("*") if p.suffix in {".ts", ".tsx", ".js", ".jsx", ".html"}]
            for f in files:
                text = f.read_text(encoding="utf-8", errors="ignore")
                if any(m in text for m in self.MARKERS):
                    offenders.append(str(f.relative_to(REPO)))
        self.assertEqual(offenders, [], "il widget ELEFIX non va montato sul sito pubblico (pagine d'acquisto)")


class BannerCookieTests(TestCase):
    """Banner ELEFIX (guida §38): sul sito pubblico se c'è CONSENT_SRC, mai gtag diretto."""

    def test_senza_consent_src_niente_banner(self):
        from backend.spa import consent_tag
        with self.settings(CONSENT_SRC=''):
            self.assertEqual(consent_tag(), '')

    def test_con_consent_src_script_e_tema(self):
        from backend.spa import consent_tag
        with self.settings(CONSENT_SRC='https://elefix.example/api/v1/consent/consent.js?i=festa&x="<'):
            tag = consent_tag()
        self.assertIn('<script src="https://elefix.example/api/v1/consent/consent.js?i=festa&amp;x=&quot;&lt;" async></script>', tag)
        self.assertIn('--elefix-consent-accent:var(--v-accent', tag)
        self.assertNotIn('googletagmanager', tag)
