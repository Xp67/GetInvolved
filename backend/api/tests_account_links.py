"""Link monouso: magic-link del primo amministratore (ELEFIX §10) e password dimenticata.

- ``issue_magic_link``: argomenti e riga d'uscita del contratto ELEFIX, account
  Super Admin, token solo hashato, link precedenti chiusi, ritentativi idempotenti;
- ``/api/auth/setup-account/``: una volta sola, scadenza, password validate,
  login, callback a ELEFIX; ``/api/v1/users/onboarding/status/`` per la riconciliazione;
- reset: stessa risposta con o senza account, email nella coda col link,
  link monouso, sessioni JWT precedenti chiuse, limiti per IP e per email.
"""
import io
import re
from datetime import timedelta
from unittest import mock

from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from api import account_tokens as at
from api.models import AccountToken, User
from biglietteria import outbox
from biglietteria.models import OutboxEmail

RATES = {
    "login_ip": "100/min", "login_target": "100/min", "register_ip": "100/hour", "refresh_ip": "100/min",
    "reset_ip": "100/hour", "reset_email": "100/hour",
    "account_token_ip": "100/min", "account_token_target": "100/min",
}
TOKEN = "t" * 43
STRONG = "Zucca-Nera-2027"
OUTPUT_RE = re.compile(
    r"^issue_magic_link ok: email=(?P<email>\S+) account=(?P<account>creato|esistente) "
    r"scade=(?P<expires>\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$"
)
ELEFIX = dict(ELEFIX_BASE_URL="https://elefix.test", ELEFIX_INSTANCE_SLUG="busthorror",
              ELEFIX_INSTANCE_AUTH_TOKEN="segreto-istanza")


def issue(email="owner@busthorror.com", token=TOKEN, days=7):
    out = io.StringIO()
    call_command("issue_magic_link", "--email", email, "--token", token, "--days", str(days), stdout=out)
    return out.getvalue().strip()


@override_settings(AUTH_RATES=RATES)
class IssueMagicLinkCommandTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_contract_output_and_owner_account(self):
        line = issue("Owner@BustHorror.com")
        m = OUTPUT_RE.match(line)
        self.assertIsNotNone(m, line)
        self.assertEqual(m["email"], "owner@busthorror.com")
        self.assertEqual(m["account"], "creato")
        self.assertNotIn(TOKEN, line)
        user = User.objects.get(email="owner@busthorror.com")
        self.assertTrue(user.is_super_admin)
        self.assertTrue(user.roles.filter(name="Super Admin").exists())
        self.assertTrue(user.is_staff and user.is_superuser)
        self.assertFalse(user.has_usable_password())
        link = AccountToken.objects.get()
        self.assertEqual(link.purpose, AccountToken.PURPOSE_SETUP)
        self.assertEqual(link.token_hash, at.hash_token(TOKEN))
        self.assertNotIn(TOKEN, str(AccountToken.objects.values().get()))
        expires = timezone.datetime.fromisoformat(m["expires"].replace("Z", "+00:00"))
        self.assertAlmostEqual((expires - timezone.now()).total_seconds(), 7 * 86400, delta=120)

    def test_existing_user_becomes_super_admin(self):
        User.objects.create_user(username="cliente", email="owner@busthorror.com", password="Vecchia.Pass.1")
        self.assertIn("account=esistente", issue())
        self.assertTrue(User.objects.get(email="owner@busthorror.com").is_super_admin)

    def test_reissue_closes_previous_and_same_token_is_idempotent(self):
        issue(token="a" * 43)
        issue(token="b" * 43)
        issue(token="b" * 43)  # ELEFIX ritenta con lo stesso token
        self.assertEqual(AccountToken.objects.count(), 2)
        self.assertFalse(at.lookup("a" * 43, AccountToken.PURPOSE_SETUP).ok)
        self.assertTrue(at.lookup("b" * 43, AccountToken.PURPOSE_SETUP).ok)
        self.assertEqual(User.objects.filter(email="owner@busthorror.com").count(), 1)

    def test_bad_arguments_fail_with_nonzero_exit(self):
        for kwargs in ({"email": "non-una-email"}, {"token": "corto"}, {"days": 0}):
            with self.assertRaises(CommandError):
                issue(**kwargs)
        self.assertFalse(AccountToken.objects.exists())

    def test_manifest_declares_hook(self):
        from pathlib import Path
        manifest = (Path(__file__).resolve().parents[2] / "elefix.yaml").read_text(encoding="utf-8")
        self.assertIn('issue_magic_link: "python manage.py issue_magic_link"', manifest)


@override_settings(AUTH_RATES=RATES, **ELEFIX)
class SetupAccountTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()
        issue()

    def post(self, path, data):
        return self.api.post(path, data, format="json")

    @mock.patch("api.account_tokens.requests.post")
    def test_setup_logs_in_and_notifies_elefix(self, post):
        post.return_value = mock.Mock(status_code=200, text="ok")
        check = self.post("/api/auth/account-link/", {"token": TOKEN, "purpose": "setup"})
        self.assertEqual(check.status_code, 200)
        self.assertEqual(check.data["email"], "owner@busthorror.com")

        res = self.post("/api/auth/setup-account/", {"token": TOKEN, "password": STRONG})
        self.assertEqual(res.status_code, 200, res.data)
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")
        me = self.api.get("/api/user/profile/")
        self.assertEqual(me.status_code, 200)
        self.assertTrue(me.data["is_staff_member"])
        self.assertTrue(User.objects.get(email="owner@busthorror.com").check_password(STRONG))

        post.assert_called_once()
        args, kwargs = post.call_args
        self.assertEqual(args[0], "https://elefix.test/api/v1/instances/onboarding-callback/")
        self.assertEqual(kwargs["json"], {"slug": "busthorror", "email": "owner@busthorror.com"})
        self.assertEqual(kwargs["headers"], {"X-Elefix-Auth-Token": "segreto-istanza"})

        # una volta sola
        again = self.post("/api/auth/setup-account/", {"token": TOKEN, "password": STRONG})
        self.assertEqual((again.status_code, again.data["code"]), (400, "used"))

    @mock.patch("api.account_tokens.requests.post", side_effect=__import__("requests").ConnectionError("giù"))
    def test_callback_failure_does_not_block_owner(self, _post):
        res = self.post("/api/auth/setup-account/", {"token": TOKEN, "password": STRONG})
        self.assertEqual(res.status_code, 200)

    def test_weak_password_keeps_link_valid(self):
        res = self.post("/api/auth/setup-account/", {"token": TOKEN, "password": "12345678"})
        self.assertEqual(res.status_code, 400)
        self.assertTrue(any("comune" in m or "numerica" in m for m in res.data["password"]), res.data)
        self.assertTrue(at.lookup(TOKEN, AccountToken.PURPOSE_SETUP).ok)

    def test_expired_and_unknown(self):
        AccountToken.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
        res = self.post("/api/auth/setup-account/", {"token": TOKEN, "password": STRONG})
        self.assertEqual((res.status_code, res.data["code"]), (400, "expired"))
        res = self.post("/api/auth/account-link/", {"token": "x" * 43, "purpose": "setup"})
        self.assertEqual((res.status_code, res.data["code"]), (400, "invalid"))

    def test_setup_token_is_not_a_reset_token(self):
        res = self.post("/api/auth/password-reset/confirm/", {"token": TOKEN, "password": STRONG})
        self.assertEqual((res.status_code, res.data["code"]), (400, "invalid"))

    @mock.patch("api.account_tokens.requests.post")
    def test_onboarding_status_for_reconciliation(self, post):
        post.return_value = mock.Mock(status_code=200, text="ok")
        url = "/api/v1/users/onboarding/status/?email=owner@busthorror.com"
        self.assertEqual(self.api.get(url).status_code, 401)
        self.assertEqual(self.api.get(url, HTTP_X_ELEFIX_AUTH_TOKEN="sbagliato").status_code, 401)
        res = self.api.get(url, HTTP_X_ELEFIX_AUTH_TOKEN="segreto-istanza")
        self.assertEqual(res.json(), {"completed": False})
        self.post("/api/auth/setup-account/", {"token": TOKEN, "password": STRONG})
        res = self.api.get(url, HTTP_X_ELEFIX_AUTH_TOKEN="segreto-istanza")
        self.assertEqual(res.json(), {"completed": True})

    @override_settings(ELEFIX_INSTANCE_AUTH_TOKEN="")
    def test_onboarding_status_closed_without_token(self):
        res = self.api.get("/api/v1/users/onboarding/status/?email=owner@busthorror.com", HTTP_X_ELEFIX_AUTH_TOKEN="")
        self.assertEqual(res.status_code, 401)


@override_settings(AUTH_RATES=RATES, FRONTEND_URL="https://busthorror.com", PASSWORD_RESET_MINUTES=60)
class PasswordResetTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()
        self.user = User.objects.create_user(username="mario", email="mario@example.com", password="Vecchia.Pass.1")

    def request_reset(self, email, ip="203.0.113.7"):
        return self.api.post("/api/auth/password-reset/", {"email": email}, format="json", REMOTE_ADDR=ip)

    def send_queue(self):
        outbox.process_outbox()
        return [m for m in mail.outbox if "Reimposta la password" in m.subject]

    def link_token(self, message):
        m = re.search(r"https://busthorror\.com/reimposta-password\?token=([A-Za-z0-9_-]+)", message.body)
        self.assertIsNotNone(m, message.body)
        return m.group(1)

    def test_same_answer_whether_account_exists_or_not(self):
        yes = self.request_reset("Mario@Example.com")
        no = self.request_reset("nessuno@example.com")
        self.assertEqual((yes.status_code, no.status_code), (200, 200))
        self.assertEqual(yes.json(), no.json())
        self.assertEqual(list(OutboxEmail.objects.values_list("to", "kind")),
                         [("mario@example.com", OutboxEmail.KIND_PASSWORD_RESET)])
        sent = self.send_queue()
        self.assertEqual([m.to for m in sent], [["mario@example.com"]])
        self.assertIn("1 ora", sent[0].body)

    def test_full_reset_closes_old_sessions(self):
        old = RefreshToken.for_user(self.user)
        self.request_reset("mario@example.com")
        token = self.link_token(self.send_queue()[0])
        self.assertFalse(AccountToken.objects.filter(token_hash=token).exists())  # solo l'hash nel DB

        check = self.api.post("/api/auth/account-link/", {"token": token, "purpose": "reset"}, format="json")
        self.assertEqual((check.status_code, check.data["email"]), (200, "mario@example.com"))
        weak = self.api.post("/api/auth/password-reset/confirm/", {"token": token, "password": "mario"}, format="json")
        self.assertEqual(weak.status_code, 400)
        self.assertIn("password", weak.data)

        res = self.api.post("/api/auth/password-reset/confirm/", {"token": token, "password": STRONG}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(STRONG))

        # il link non vale una seconda volta
        again = self.api.post("/api/auth/password-reset/confirm/", {"token": token, "password": STRONG + "x"},
                              format="json")
        self.assertEqual((again.status_code, again.data["code"]), (400, "used"))
        # le sessioni di prima non valgono più: né il refresh né l'access
        self.assertEqual(self.api.post("/api/token/refresh/", {"refresh": str(old)}, format="json").status_code, 401)
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {old.access_token}")
        self.assertEqual(self.api.get("/api/user/profile/").status_code, 401)
        # quelle nuove sì
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")
        self.assertEqual(self.api.get("/api/user/profile/").status_code, 200)
        self.api.credentials()
        self.assertEqual(self.api.post("/api/token/refresh/", {"refresh": res.data["refresh"]},
                                       format="json").status_code, 200)

    def test_new_request_closes_previous_link_and_expiry(self):
        self.request_reset("mario@example.com")
        first = self.link_token(self.send_queue()[0])
        mail.outbox.clear()
        self.request_reset("mario@example.com")
        second = self.link_token(self.send_queue()[0])
        self.assertFalse(at.lookup(first, AccountToken.PURPOSE_RESET).ok)
        self.assertTrue(at.lookup(second, AccountToken.PURPOSE_RESET).ok)
        AccountToken.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        res = self.api.post("/api/auth/password-reset/confirm/", {"token": second, "password": STRONG}, format="json")
        self.assertEqual(res.data["code"], "expired")

    def test_legacy_refresh_without_fingerprint_still_works(self):
        legacy = RefreshToken()
        legacy["user_id"] = str(self.user.pk)
        res = self.api.post("/api/token/refresh/", {"refresh": str(legacy)}, format="json")
        self.assertEqual(res.status_code, 200)
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")
        self.assertEqual(self.api.get("/api/user/profile/").status_code, 200)

    def test_reset_email_goes_to_broker_as_account(self):
        with override_settings(ELEFIX_EMAIL_ENABLED=True, BIGLIETTERIA_EMAIL_CATEGORY="notification",
                               EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", **ELEFIX), \
                mock.patch("biglietteria.outbox.requests.post") as post:
            post.return_value = mock.Mock(status_code=200, json=lambda: {"message_id": "m1", "status": "sent"})
            self.request_reset("mario@example.com")
            outbox.process_outbox()
        body = post.call_args.kwargs["json"]
        self.assertEqual(body["category"], "account")
        self.assertEqual(body["to"], "mario@example.com")
        self.assertIn("/reimposta-password?token=", body["text"])
        self.assertEqual(OutboxEmail.objects.get().status, OutboxEmail.STATUS_SENT)

    def test_inactive_account_gets_nothing(self):
        User.objects.filter(pk=self.user.pk).update(is_active=False)
        self.assertEqual(self.request_reset("mario@example.com").status_code, 200)
        self.assertFalse(OutboxEmail.objects.exists())


@override_settings(AUTH_RATES={**RATES, "reset_ip": "3/hour", "reset_email": "2/hour",
                                "account_token_ip": "4/min", "account_token_target": "2/min"})
class AccountLinkRateLimitTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()

    def tearDown(self):
        cache.clear()

    def reset(self, email, ip):
        return self.api.post("/api/auth/password-reset/", {"email": email}, format="json", REMOTE_ADDR=ip).status_code

    def test_reset_limited_per_email_across_ips(self):
        codes = [self.reset("Chiunque@example.com", f"203.0.113.{i}") for i in range(3)]
        self.assertEqual(codes, [200, 200, 429])

    def test_reset_limited_per_ip_across_emails(self):
        codes = [self.reset(f"utente{i}@example.com", "198.51.100.9") for i in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])

    def test_token_guessing_limited(self):
        def guess(token, ip):
            return self.api.post("/api/auth/password-reset/confirm/", {"token": token, "password": STRONG},
                                 format="json", REMOTE_ADDR=ip).status_code
        self.assertEqual([guess("g" * 43, f"203.0.113.{i}") for i in range(3)], [400, 400, 429])
        self.assertEqual([guess(f"{i}" * 43, "198.51.100.1") for i in range(5)], [400, 400, 400, 400, 429])
