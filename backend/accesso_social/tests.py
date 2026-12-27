"""Accedi con Google via broker ELEFIX (§29), rientro nell'app (§29.12), niente takeover (§24.9)."""
import base64
import hashlib
import hmac
import json
import time
from urllib.parse import parse_qs, urlsplit

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from api.models import AccountToken, AppPermission, PermissionCategory, Role, User
from comunicazione.models import ContattoWhatsApp, DispositivoPush

from .models import IdentitaSocial

TOKEN = "tok-istanza-social"
SLUG = "bh"
ATTIVO = dict(
    SOCIAL_LOGIN_ENABLED=True, SOCIAL_LOGIN_BASE_URL="https://elefix.example.test/api/v1/auth/social/",
    SOCIAL_LOGIN_PROVIDERS=["google"], SOCIAL_LOGIN_ACCOUNT_POLICY="jit", SOCIAL_LOGIN_ALLOWED_DOMAINS=[],
    SOCIAL_LOGIN_DEFAULT_ROLE="", ELEFIX_INSTANCE_SLUG=SLUG, ELEFIX_INSTANCE_AUTH_TOKEN=TOKEN, ANDROID_APP_ID="",
    PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"],
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "social-tests"}},
)


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def asserzione(email="mario@gmail.com", sub="g-1", next="/", token=TOKEN, **extra):
    payload = {"v": 1, "provider": "google", "slug": SLUG, "email": email, "email_verified": True,
               "name": "Mario Rossi", "sub": sub, "next": next, "nonce": "n", "ts": int(time.time()), **extra}
    raw = b64(json.dumps(payload).encode())
    mac = b64(hmac.new(token.encode(), raw.encode(), hashlib.sha256).digest())
    return f"{raw}:{mac}"


@override_settings(**ATTIVO)
class AccessoGoogleTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()

    def completa(self, **kw):
        return self.client.get("/api/v1/auth/social/complete/", {"a": asserzione(**kw)})

    def codice(self, r):
        self.assertEqual(r.status_code, 302, r.get("Location"))
        loc = r["Location"]
        self.assertTrue(loc.startswith("/accesso-google#"), loc)
        return parse_qs(urlsplit(loc).fragment)["codice"][0]

    def scambia(self, codice, **extra):
        return self.api.post("/api/v1/auth/social/exchange/", {"codice": codice, **extra}, format="json")

    # --- config -------------------------------------------------------------

    def test_config(self):
        d = self.client.get("/api/v1/auth/social/config/").json()
        self.assertEqual((d["enabled"], d["slug"], d["providers"]), (True, SLUG, ["google"]))
        self.assertNotIn(TOKEN, json.dumps(d))

    @override_settings(SOCIAL_LOGIN_ENABLED=False)
    def test_config_spento(self):
        d = self.client.get("/api/v1/auth/social/config/").json()
        self.assertEqual((d["enabled"], d["base_url"]), (False, ""))
        r = self.completa()
        self.assertEqual(r["Location"], "/login?social_error=not_enabled")

    # --- asserzione ---------------------------------------------------------

    def test_errore_di_elefix_torna_al_login(self):
        r = self.client.get("/api/v1/auth/social/complete/", {"error": "access_denied"})
        self.assertEqual(r["Location"], "/login?social_error=access_denied")
        r = self.client.get("/api/v1/auth/social/complete/", {"error": "<script>"})
        self.assertEqual(r["Location"], "/login?social_error=script")

    def test_asserzione_non_valida(self):
        for kw in ({"token": "altro"}, {"slug": "altra-istanza"}, {"ts": int(time.time()) - 3600}):
            r = self.client.get("/api/v1/auth/social/complete/", {"a": asserzione(**kw)})
            self.assertEqual(r["Location"], "/login?social_error=invalid_assertion", kw)
        r = self.client.get("/api/v1/auth/social/complete/", {"a": "rotta"})
        self.assertEqual(r["Location"], "/login?social_error=invalid_assertion")
        self.assertEqual(self.completa(email_verified=False)["Location"], "/login?social_error=email_not_verified")
        self.assertFalse(User.objects.exists())

    # --- nuovi utenti -------------------------------------------------------

    def test_nuovo_utente_e_token(self):
        codice = self.codice(self.completa(next="/biglietti"))
        r = self.scambia(codice)
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual((d["next"], d["nuovo"], d["password_annullata"]), ("/biglietti", True, False))
        user = User.objects.get(email="mario@gmail.com")
        self.assertFalse(user.has_usable_password())
        self.assertEqual((user.first_name, user.last_name), ("Mario", "Rossi"))
        self.assertTrue(user.roles.filter(name="Base").exists())
        self.assertFalse(user.is_staff_member)
        # i token funzionano
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {d['access']}")
        self.assertEqual(self.api.get("/api/user/profile/").json()["email"], "mario@gmail.com")
        # il codice vale una volta sola
        self.assertEqual(APIClient().post("/api/v1/auth/social/exchange/", {"codice": codice}, format="json").status_code, 400)

    def test_codice_del_pr_solo_per_i_nuovi(self):
        pr = User.objects.create_user(username="pr", email="pr@example.test", password="x")
        self.scambia(self.codice(self.completa()), affiliated_to_code=pr.affiliate_code)
        self.assertEqual(User.objects.get(email="mario@gmail.com").affiliated_to, pr)

    @override_settings(SOCIAL_LOGIN_ACCOUNT_POLICY="match")
    def test_policy_match_niente_registrazione(self):
        self.assertEqual(self.completa()["Location"], "/login?social_error=no_account")

    @override_settings(SOCIAL_LOGIN_ALLOWED_DOMAINS=["busthorror.com"])
    def test_domini_ammessi(self):
        self.assertEqual(self.completa()["Location"], "/login?social_error=domain_not_allowed")
        self.codice(self.completa(email="staff@busthorror.com", sub="g-2"))

    def test_ruolo_predefinito_mai_da_staff(self):
        cat = PermissionCategory.objects.create(name="Prova")
        staff = Role.objects.create(name="Cassa")
        staff.permissions.add(AppPermission.objects.create(name="x", codename="tickets.scan.x", category=cat))
        with self.settings(SOCIAL_LOGIN_DEFAULT_ROLE="Cassa"):
            self.codice(self.completa())
        self.assertFalse(User.objects.get(email="mario@gmail.com").roles.filter(name="Cassa").exists())
        with self.settings(SOCIAL_LOGIN_DEFAULT_ROLE="Super Admin"):
            self.codice(self.completa(email="b@gmail.com", sub="g-3"))
        self.assertFalse(User.objects.get(email="b@gmail.com").is_super_admin)

    def test_next_esterno_diventa_la_home(self):
        r = self.scambia(self.codice(self.completa(next="//evil.example/x")))
        self.assertEqual(r.json()["next"], "/")

    # --- account esistenti: collegamento e anti-takeover -----------------------

    def test_account_verificato_si_collega_e_tiene_la_password(self):
        user = User.objects.create_user(username="m", email="Mario@Gmail.com", password="vecchia-password-1")
        AccountToken.objects.create(purpose="reset", email=user.email, user=user, token_hash="h",
                                    expires_at=timezone.now(), consumed_at=timezone.now())
        d = self.scambia(self.codice(self.completa())).json()
        self.assertEqual((d["nuovo"], d["password_annullata"]), (False, False))
        user.refresh_from_db()
        self.assertTrue(user.check_password("vecchia-password-1"))
        self.assertTrue(IdentitaSocial.objects.filter(user=user, sub="g-1").exists())

    def test_account_mai_verificato_perde_password_numero_e_telefoni(self):
        # Qualcuno ha registrato l'email di Mario con una sua password e il suo numero.
        intruso = User.objects.create_user(username="m", email="mario@gmail.com", password="password-intruso-1")
        ContattoWhatsApp.objects.create(user=intruso, numero="+393330000000", consenso_il=timezone.now())
        DispositivoPush.objects.create(user=intruso, token_hash="h-intruso")
        vecchi = self.api.post("/api/token/", {"email": "mario@gmail.com", "password": "password-intruso-1"},
                               format="json").json()

        d = self.scambia(self.codice(self.completa())).json()
        self.assertEqual((d["nuovo"], d["password_annullata"]), (False, True))
        intruso.refresh_from_db()
        self.assertFalse(intruso.has_usable_password())
        self.assertFalse(ContattoWhatsApp.objects.get(user=intruso).attivo)
        self.assertFalse(DispositivoPush.objects.exists())
        # la password non entra più e i token di prima non valgono
        self.assertEqual(self.api.post("/api/token/", {"email": "mario@gmail.com", "password": "password-intruso-1"},
                                       format="json").status_code, 401)
        self.assertEqual(APIClient().post("/api/token/refresh/", {"refresh": vecchi["refresh"]}, format="json").status_code, 401)
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {vecchi['access']}")
        self.assertEqual(c.get("/api/user/profile/").status_code, 401)

    def test_dal_secondo_accesso_conta_il_sub(self):
        self.scambia(self.codice(self.completa()))
        user = User.objects.get(email="mario@gmail.com")
        user.email = "mario.nuova@example.test"
        user.save()
        d = self.scambia(self.codice(self.completa(email="mario@gmail.com"))).json()
        self.assertFalse(d["nuovo"])
        self.assertEqual(User.objects.count(), 1)

    def test_account_disattivato(self):
        User.objects.create_user(username="m", email="mario@gmail.com", password=None, is_active=False)
        self.assertEqual(self.completa()["Location"], "/login?social_error=account_disabled")

    # --- rientro nell'app Android (§29.12) ------------------------------------------

    def _challenge(self, verifier="v" * 43):
        return verifier, b64(hashlib.sha256(verifier.encode()).digest())

    @override_settings(ANDROID_APP_ID="it.elefix.getinvolved.bh")
    def test_rientro_nell_app(self):
        verifier, challenge = self._challenge()
        r = self.completa(next=f"/biglietti?x=1&elefix_app={challenge}")
        self.assertEqual(r.status_code, 302)
        loc = r["Location"]
        self.assertTrue(loc.startswith("it.elefix.getinvolved.bh://auth/social?code="), loc)
        code = parse_qs(urlsplit(loc).query)["code"][0]
        # verifier sbagliato: niente accesso, e il codice è bruciato
        r = self.client.get("/api/v1/auth/social/app/", {"code": code, "v": "sbagliato"})
        self.assertEqual(r["Location"], "/login?social_error=app_handoff_invalid")
        r = self.client.get("/api/v1/auth/social/app/", {"code": code, "v": verifier})
        self.assertEqual(r["Location"], "/login?social_error=app_handoff_expired")

        code = parse_qs(urlsplit(self.completa(next=f"/biglietti?x=1&elefix_app={challenge}")["Location"]).query)["code"][0]
        r = self.client.get("/api/v1/auth/social/app/", {"code": code, "v": verifier})
        d = self.scambia(self.codice(r)).json()
        self.assertEqual(d["next"], "/biglietti?x=1")  # il marcatore non resta nel next
        self.assertIn("access", d)

    def test_rientro_senza_app_android(self):
        _, challenge = self._challenge()
        r = self.completa(next=f"/?elefix_app={challenge}")
        self.assertEqual(r["Location"], "/login?social_error=app_handoff_unavailable")

    @override_settings(ANDROID_APP_ID="it.elefix.getinvolved.bh")
    def test_challenge_malformata(self):
        r = self.completa(next="/?elefix_app=corta")
        self.assertEqual(r["Location"], "/login?social_error=app_handoff_invalid")
