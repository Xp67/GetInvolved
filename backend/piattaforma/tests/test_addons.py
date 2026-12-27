"""Listing add-on (§19), ui-flags (§20), pagina Servizi ELEFIX e PageSpeed (§23), con ELEFIX finto."""
from unittest import mock

import requests
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import AppPermission, Role
from piattaforma import addons, pagespeed

User = get_user_model()

ELEFIX = dict(
    ELEFIX_BASE_URL="http://elefix.interno", ELEFIX_PUBLIC_BASE_URL="https://elefix.test",
    ELEFIX_INSTANCE_SLUG="busthorror", ELEFIX_INSTANCE_AUTH_TOKEN="tok-istanza",
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "piattaforma-tests"}},
)
NO_ELEFIX = dict(ELEFIX, ELEFIX_BASE_URL="", ELEFIX_INSTANCE_AUTH_TOKEN="")
# Tutti gli add-on spenti, per partire da uno stato noto
SPENTI = {a.env_enabled: "0" for a in addons.CATALOGO.values()}

LISTING = {"groups": [
    {"key": "notifications", "label": "Notifiche", "addons": [
        {"slug": "whatsapp", "name": "Notifiche WhatsApp", "state": "active", "state_label": "Attivo",
         "subscribe_url": "https://elefix.test/client/billing/whatsapp",
         "manage_url": "https://elefix.test/client/billing/whatsapp/gestisci",
         "details": {"phone_number": "+39021234"}},
        {"slug": "email_notifications", "name": "Servizio email", "state": "available",
         "subscribe_url": "https://elefix.test/client/billing/email", "manage_url": ""},
    ]},
    {"key": "futuro", "label": "Novità", "addons": [
        {"slug": "sms", "name": "SMS", "state": "available", "subscribe_url": "https://elefix.test/sms"},
    ]},
]}


def resp(status=200, data=None):
    r = mock.Mock(status_code=status, content=b"x")
    r.json.return_value = data if data is not None else {}
    return r


def fake_get(routes):
    """requests.get finto: la risposta dipende dalla fine dell'URL."""
    calls = []

    def get(url, params=None, timeout=None, headers=None):
        calls.append((url, params, headers))
        for suffix, answer in routes.items():
            if url.endswith(suffix):
                if isinstance(answer, Exception):
                    raise answer
                return answer
        return resp(404)
    get.calls = calls
    return get


@override_settings(**ELEFIX, **SPENTI)
class AddonHelperTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_attivo_reads_env_without_network(self):
        with mock.patch("piattaforma.elefix.requests.get") as get:
            self.assertFalse(addons.addon_attivo("whatsapp"))
            with override_settings(WHATSAPP_ENABLED="1", WHATSAPP_STATUS="grace"):
                self.assertTrue(addons.addon_attivo("whatsapp"))
                self.assertEqual(addons.stato_env("whatsapp"), "grace")
            with override_settings(WHATSAPP_ENABLED="1", WHATSAPP_STATUS="locked"):
                self.assertFalse(addons.addon_attivo("whatsapp"))  # env incoerenti: vince il no
            with override_settings(EMAIL_NOTIFICATIONS_ENABLED=True):  # bool in settings
                self.assertTrue(addons.addon_attivo("email_notifications"))
            self.assertFalse(addons.addon_attivo("sconosciuto"))
        get.assert_not_called()

    def test_ui_flags_hide_only_exact_false_and_are_cached(self):
        get = fake_get({"/ui-flags/": resp(200, {"addon_visibility": {"invoicing_sdi": False, "whatsapp": True,
                                                                          "google_wallet": None}})})
        with mock.patch("piattaforma.elefix.requests.get", side_effect=get):
            self.assertFalse(addons.sezione_visibile("invoicing_sdi"))
            self.assertTrue(addons.sezione_visibile("whatsapp"))
            self.assertTrue(addons.sezione_visibile("google_wallet"))  # null = visibile
            self.assertTrue(addons.sezione_visibile("signature"))  # chiave assente = visibile
        self.assertEqual(len(get.calls), 1)  # cache 60 s
        url, _, headers = get.calls[0]
        self.assertEqual(url, "http://elefix.interno/api/v1/billing/instances/busthorror/ui-flags/")
        self.assertEqual(headers, {"X-Elefix-Auth-Token": "tok-istanza"})

    def test_ui_flags_fail_open(self):
        for answer in (resp(500), requests.ConnectionError("giù")):
            cache.clear()
            with mock.patch("piattaforma.elefix.requests.get", side_effect=fake_get({"/ui-flags/": answer})), \
                    self.assertLogs("piattaforma", level="WARNING"):
                self.assertEqual(addons.ui_flags(), {})
            self.assertTrue(addons.sezione_visibile("invoicing_sdi"))
        cache.clear()
        with mock.patch("piattaforma.elefix.requests.get",
                        side_effect=fake_get({"/ui-flags/": resp(200, {"addon_visibility": "rotto"})})):
            self.assertEqual(addons.ui_flags(), {})
        with override_settings(**NO_ELEFIX):
            cache.clear()
            self.assertEqual(addons.ui_flags(), {})

    def test_mostra_sezione_needs_active_and_visible(self):
        get = fake_get({"/ui-flags/": resp(200, {"addon_visibility": {"google_business": False}})})
        with mock.patch("piattaforma.elefix.requests.get", side_effect=get), \
                override_settings(GOOGLE_BUSINESS_ENABLED="1", GOOGLE_BUSINESS_STATUS="active"):
            self.assertFalse(addons.mostra_sezione("google_business"))
            cache.clear()
            with mock.patch("piattaforma.elefix.requests.get", side_effect=fake_get({"/ui-flags/": resp(200, {})})):
                self.assertTrue(addons.mostra_sezione("google_business"))

    def test_panoramica_merges_listing_env_and_flags(self):
        get = fake_get({"/addons/": resp(200, LISTING),
                        "/ui-flags/": resp(200, {"addon_visibility": {"whatsapp": False}})})
        with mock.patch("piattaforma.elefix.requests.get", side_effect=get), \
                override_settings(GOOGLE_MAPS_ENABLED="1", GOOGLE_MAPS_STATUS="active"):
            data = addons.panoramica()
        by = {a["slug"]: a for a in data["addons"]}
        # tutti gli add-on della guida, nell'ordine della tabella, più lo slug nuovo di ELEFIX
        self.assertEqual(list(by)[:12], list(addons.CATALOGO))
        self.assertEqual(len(addons.CATALOGO), 12)
        self.assertIn("sms", by)
        self.assertEqual((by["sms"]["nome"], by["sms"]["gruppo_label"], by["sms"]["conosciuto"]), ("SMS", "Novità", False))
        wa = by["whatsapp"]
        self.assertEqual((wa["stato"], wa["visibile"], wa["in_attesa_riavvio"]), ("attivo", False, True))
        self.assertEqual(wa["link"], "https://elefix.test/client/billing/whatsapp/gestisci")  # manage_url se attivo
        self.assertEqual(wa["dettagli"], {"phone_number": "+39021234"})
        em = by["email_notifications"]
        self.assertEqual((em["stato"], em["link"]), ("non_attivo", "https://elefix.test/client/billing/email"))
        # non nel listing: dalle env
        self.assertEqual(by["google_maps"]["stato"], "attivo")
        self.assertEqual(by["signature"]["stato"], "non_attivo")
        self.assertEqual(by["signature"]["link"], "https://elefix.test/client/billing")  # portale di default
        self.assertTrue(by["open_banking"]["solo_team"])
        self.assertEqual(by["open_banking"]["link_label"], "Chiedi l'attivazione su ELEFIX")
        for a in data["addons"][:11]:
            self.assertTrue(a["sblocca"] and a["fallback"], a["slug"])

    def test_panoramica_without_elefix(self):
        with override_settings(**NO_ELEFIX, GOOGLE_WALLET_ENABLED="1"):
            data = addons.panoramica()
        by = {a["slug"]: a for a in data["addons"]}
        self.assertFalse(data["listing_disponibile"])
        self.assertEqual(by["whatsapp"]["stato"], "non_disponibile")
        self.assertEqual(by["google_wallet"]["stato"], "attivo")  # le env valgono comunque

    def test_listing_error_falls_back_to_env(self):
        with mock.patch("piattaforma.elefix.requests.get", side_effect=fake_get({"/addons/": resp(503)})), \
                self.assertLogs("piattaforma", level="WARNING"):
            data = addons.panoramica()
        self.assertFalse(data["listing_disponibile"])
        self.assertEqual({a["stato"] for a in data["addons"]}, {"non_attivo"})


def _user(name, super_admin=False, perms=()):
    u = User.objects.create_user(username=name, email=f"{name}@example.test", password="x")
    if super_admin:
        u.roles.add(Role.objects.get(name="Super Admin"))
    for codename in perms:
        role = Role.objects.create(name=f"r-{name}-{codename}")
        role.permissions.add(AppPermission.objects.get(codename=codename))
        u.roles.add(role)
    return u


@override_settings(**NO_ELEFIX, **SPENTI)
class ServiziApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()

    def test_permissions_seeded_for_super_admin_only(self):
        sa = Role.objects.get(name="Super Admin")
        base = Role.objects.get(name="Base")
        for codename in ("services.view", "services.google_business"):
            self.assertTrue(sa.permissions.filter(codename=codename).exists())
            self.assertFalse(base.permissions.filter(codename=codename).exists())

    def test_servizi_requires_permission(self):
        self.assertEqual(self.api.get("/api/elefix/servizi/").status_code, 401)
        self.api.force_authenticate(_user("cliente"))
        self.assertEqual(self.api.get("/api/elefix/servizi/").status_code, 403)
        self.api.force_authenticate(_user("staff", perms=["services.view"]))
        res = self.api.get("/api/elefix/servizi/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data["addons"]), 12)
        chiavi = {s["chiave"] for s in res.data["servizi_inclusi"]}
        self.assertTrue({"widget", "analytics", "stripe", "pagespeed", "social_login", "addon_listing"} <= chiavi)

    def test_public_flags_have_no_urls(self):
        with override_settings(GOOGLE_WALLET_ENABLED="1"):
            res = self.client.get("/api/elefix/addons/")
        self.assertEqual(res.status_code, 200)
        flags = res.json()["addons"]
        self.assertEqual(set(flags), set(addons.CATALOGO))
        self.assertEqual(flags["google_wallet"], {"attivo": True, "visibile": True})
        self.assertNotIn("http", res.content.decode())


PAGESPEED = {
    "instance_slug": "busthorror", "days": 30,
    "runs": [
        {"id": 2, "url": "https://busthorror.com", "strategy": "mobile", "run_at": "2026-12-20T02:00:00Z",
         "performance_score": 81, "accessibility_score": 97, "best_practices_score": 100, "seo_score": 92,
         "lcp_ms": 2600, "audit_failures": ["x"], "error": ""},
        {"id": 1, "url": "https://busthorror.com", "strategy": "mobile", "run_at": "2026-12-13T02:00:00Z",
         "performance_score": 75, "error": ""},
    ],
    "latest": {"mobile": {"strategy": "mobile", "performance_score": 81, "run_at": "2026-12-20T02:00:00Z"},
               "desktop": None},
}


@override_settings(**ELEFIX)
class PageSpeedTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_not_configured(self):
        with override_settings(**NO_ELEFIX):
            self.assertEqual(pagespeed.fetch(), {"available": False, "reason": "elefix_not_configured"})

    def test_trimmed_and_cached(self):
        get = fake_get({"/pagespeed/self/": resp(200, PAGESPEED)})
        with mock.patch("piattaforma.elefix.requests.get", side_effect=get):
            data = pagespeed.fetch(500)
            pagespeed.fetch(500)
        self.assertEqual(len(get.calls), 1)
        self.assertEqual(get.calls[0][1], {"days": 90})  # clamp 1..90
        self.assertTrue(data["available"])
        self.assertEqual(data["latest"]["mobile"]["performance_score"], 81)
        self.assertIsNone(data["latest"]["desktop"])
        self.assertEqual([p["performance_score"] for p in data["trend"]["mobile"]], [75, 81])
        self.assertNotIn("audit_failures", data["latest"]["mobile"])

    def test_error_and_empty(self):
        with mock.patch("piattaforma.elefix.requests.get", side_effect=fake_get({"/pagespeed/self/": resp(401)})), \
                self.assertLogs("piattaforma", level="WARNING"):
            self.assertEqual(pagespeed.fetch()["reason"], "elefix_error")
        with mock.patch("piattaforma.elefix.requests.get",
                        side_effect=fake_get({"/pagespeed/self/": resp(200, {"runs": [], "latest": {}})})):
            self.assertEqual(pagespeed.fetch(7)["reason"], "no_runs_yet")

    def test_endpoint_permission(self):
        api = APIClient()
        api.force_authenticate(_user("senza"))
        self.assertEqual(api.get("/api/elefix/pagespeed/").status_code, 403)
        api.force_authenticate(_user("admin", super_admin=True))
        with override_settings(**NO_ELEFIX):
            res = api.get("/api/elefix/pagespeed/")
        self.assertEqual((res.status_code, res.data["available"]), (200, False))
