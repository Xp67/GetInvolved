"""Google Business Profile (guida ELEFIX §21): contratto con ELEFIX e chiamate a Google, tutto finto."""
import json
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import Role
from piattaforma import cifratura, google_business as gbp
from piattaforma.models import GoogleBusinessConnection, RecensioneGoogle, SchedaGoogle

User = get_user_model()
TOKEN = "tok-istanza"
SETTINGS = dict(
    ELEFIX_BASE_URL="http://elefix.interno", ELEFIX_PUBLIC_BASE_URL="https://elefix.test",
    ELEFIX_INSTANCE_SLUG="busthorror", ELEFIX_INSTANCE_AUTH_TOKEN=TOKEN, SITE_URL="https://busthorror.test",
    GOOGLE_BUSINESS_ENABLED="1", GOOGLE_BUSINESS_STATUS="active",
    GOOGLE_BUSINESS_OAUTH_CLIENT_ID="cid", GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET="csecret",
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "gbp-tests"}},
)
LOC = "locations/42"
ACC = "accounts/7"


def r(status=200, data=None):
    m = mock.Mock(status_code=status, content=b"x" if data is not None or status != 204 else b"")
    m.json.return_value = data if data is not None else {}
    return m


class FakeGoogle:
    """Google Business finto: tiene la scheda remota e registra le chiamate."""

    def __init__(self, verified=True):
        self.location = {"name": LOC, "title": "Bus Thorror", "profile": {"description": "Feste horror"},
                         "phoneNumbers": {"primaryPhone": "+39 011 1234"}, "websiteUri": "https://busthorror.com"}
        self.verified = verified
        self.calls = []
        self.token_error = None

    def post(self, url, data=None, timeout=None):
        self.calls.append(("POST", url, data))
        if self.token_error:
            return r(400, {"error": self.token_error})
        return r(200, {"access_token": "ya29.finto", "expires_in": 3599})

    def request(self, method, url, timeout=None, headers=None, params=None, json=None):
        self.calls.append((method, url, json or params))
        assert headers == {"Authorization": "Bearer ya29.finto"}
        if url.endswith("/accounts"):
            return r(200, {"accounts": [{"name": ACC, "accountName": "Bus Thorror srl"}]})
        if url.endswith(f"{ACC}/locations"):
            return r(200, {"locations": [{"name": LOC, "title": "Bus Thorror",
                                          "storefrontAddress": {"addressLines": ["Via X 1"], "locality": "Torino"}}]})
        if url.endswith("VoiceOfMerchantState"):
            return r(200, {"hasVoiceOfMerchant": self.verified})
        if url.endswith(f"{ACC}/{LOC}/reviews"):
            return r(200, {"reviews": [
                {"name": f"{ACC}/{LOC}/reviews/r1", "reviewer": {"displayName": "Anna"}, "starRating": "FIVE",
                 "comment": "Festa top", "createTime": "2026-11-01T20:00:00Z"},
                {"name": f"{ACC}/{LOC}/reviews/r2", "reviewer": {"displayName": "Bea"}, "starRating": "TWO",
                 "comment": "Coda lunga", "createTime": "2026-11-02T20:00:00Z",
                 "reviewReply": {"comment": "Scusaci!", "updateTime": "2026-11-03T10:00:00Z"}},
            ]})
        if url.endswith("/reply"):
            if method == "DELETE":
                return r(200, {})
            return r(200, {"comment": json["comment"], "updateTime": "2026-12-27T10:00:00Z"})
        if url.endswith(LOC) and method == "GET":
            return r(200, self.location)
        if url.endswith(LOC) and method == "PATCH":
            for campo in params["updateMask"].split(","):
                top = campo.split(".")[0]
                self.location[top] = json[top]
            return r(200, self.location)
        return r(404, {"error": {"message": "non trovato"}})

    def patches(self):
        return [c for c in self.calls if c[0] == "PATCH"]


@override_settings(**SETTINGS)
class GoogleBusinessTests(TestCase):
    def setUp(self):
        cache.clear()
        self.google = FakeGoogle()
        patches = [mock.patch("piattaforma.google_business.requests.post", side_effect=self.google.post),
                   mock.patch("piattaforma.google_business.requests.request", side_effect=self.google.request),
                   mock.patch("piattaforma.elefix.requests.get", return_value=r(200, {"addon_visibility": {}}))]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.api = APIClient()
        self.admin = User.objects.create_user(username="admin", email="admin@example.test", password="x")
        self.admin.roles.add(Role.objects.get(name="Super Admin"))

    def elefix(self, path, body=None, token=TOKEN):
        return self.client.post(f"/api/v1/integrations/google-business/{path}", json.dumps(body or {}),
                                content_type="application/json", HTTP_X_ELEFIX_AUTH_TOKEN=token)

    def connect(self, location=True):
        body = {"refresh_token": "1//refresh-segreto"}
        if location:
            body.update(account_id=ACC, location_id=LOC)
        res = self.elefix("oauth/complete/", body)
        self.assertEqual(res.json(), {"ok": True})

    # --- contratto ELEFIX ----------------------------------------------------------

    def test_oauth_complete_stores_encrypted_token(self):
        self.assertEqual(self.elefix("oauth/complete/", {"refresh_token": "x"}, token="sbagliato").status_code, 403)
        self.assertEqual(self.elefix("oauth/complete/", {}).status_code, 400)
        self.connect()
        conn = GoogleBusinessConnection.objects.get()
        self.assertNotIn("refresh-segreto", conn.refresh_token_cifrato)
        self.assertEqual(cifratura.decifra(conn.refresh_token_cifrato), "1//refresh-segreto")
        self.assertEqual((conn.account_id, conn.location_id), (ACC, LOC))
        # un secondo consenso sostituisce il primo
        self.elefix("oauth/complete/", {"refresh_token": "1//nuovo"})
        self.assertEqual(GoogleBusinessConnection.objects.count(), 1)
        self.assertEqual(cifratura.decifra(GoogleBusinessConnection.objects.get().refresh_token_cifrato), "1//nuovo")

    def test_pull_from_elefix_applies_google_and_saves_reviews(self):
        self.connect()
        res = self.elefix("pull/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["recensioni"], 2)
        s = SchedaGoogle.objects.get()
        self.assertEqual((s.nome, s.descrizione, s.telefono, s.sito),
                         ("Bus Thorror", "Feste horror", "+39 011 1234", "https://busthorror.com"))
        conn = GoogleBusinessConnection.objects.get()
        self.assertEqual(conn.verified_status, "VERIFIED")
        self.assertIsNotNone(conn.last_pull_at)
        r2 = RecensioneGoogle.objects.get(review_name__endswith="r2")
        self.assertEqual((r2.voto, r2.risposta), (2, "Scusaci!"))
        # token di accesso rinnovato una volta, con le credenziali di ELEFIX
        tokens = [c for c in self.google.calls if c[0] == "POST"]
        self.assertEqual(len(tokens), 1)
        self.assertEqual(tokens[0][2]["client_id"], "cid")

    def test_pull_is_best_effort(self):
        self.assertEqual(self.elefix("pull/", token="x").status_code, 403)
        res = self.elefix("pull/")  # nessun collegamento
        self.assertEqual(res.json(), {"ok": True, "skipped": "non_collegato"})
        with override_settings(GOOGLE_BUSINESS_ENABLED="0"):
            self.assertEqual(self.elefix("pull/").json()["skipped"], "addon_non_attivo")

    def test_disconnect_keeps_scheda_and_reviews(self):
        self.connect()
        self.elefix("pull/")
        res = self.elefix("disconnect-notify/")
        self.assertEqual(res.json(), {"ok": True, "removed": True})
        self.assertFalse(GoogleBusinessConnection.objects.exists())
        self.assertEqual(RecensioneGoogle.objects.count(), 2)
        self.assertTrue(SchedaGoogle.objects.exists())
        self.assertEqual(self.elefix("disconnect-notify/").json()["removed"], False)  # idempotente

    def test_revoked_token_asks_to_reconnect(self):
        self.connect()
        self.google.token_error = "invalid_grant"
        self.assertEqual(self.elefix("pull/").json()["skipped"], "ricollega")
        self.assertIn("ricollega", GoogleBusinessConnection.objects.get().last_error)

    # --- sincronizzazione ----------------------------------------------------------

    def test_panel_edit_is_pushed_when_verified(self):
        self.connect()
        self.elefix("pull/")
        self.api.force_authenticate(self.admin)
        res = self.api.put("/api/elefix/google-business/scheda/", {"telefono": "+39 333 000"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["esito"]["spinti"], ["contatti"])
        patch = self.google.patches()[-1]
        self.assertEqual(patch[2]["phoneNumbers"], {"primaryPhone": "+39 333 000"})
        self.assertEqual(self.google.location["phoneNumbers"]["primaryPhone"], "+39 333 000")
        # pull dopo il push: niente da applicare, niente conflitti
        esito = self.elefix("pull/").json()
        self.assertEqual((esito["applicati"], esito["conflitti"], esito["spinti"]), ([], [], []))

    def test_unverified_location_pauses_push(self):
        self.google.verified = False
        self.connect()
        self.elefix("pull/")
        self.api.force_authenticate(self.admin)
        res = self.api.put("/api/elefix/google-business/scheda/", {"nome": "Bus Thorror 2027"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertIn("non è verificata", res.data["esito"]["in_pausa"])
        self.assertEqual(self.google.patches(), [])
        self.assertEqual(SchedaGoogle.objects.get().nome, "Bus Thorror 2027")

    def test_conflict_google_wins_and_panel_values_are_kept(self):
        self.google.verified = False  # il push non parte: modifica locale in sospeso
        self.connect()
        self.elefix("pull/")
        self.api.force_authenticate(self.admin)
        self.api.put("/api/elefix/google-business/scheda/", {"descrizione": "Dal pannello"}, format="json")
        self.google.location["profile"] = {"description": "Da Google"}
        esito = self.elefix("pull/").json()
        self.assertEqual(esito["conflitti"], ["profilo"])
        s = SchedaGoogle.objects.get()
        self.assertEqual(s.descrizione, "Da Google")
        self.assertEqual(s.ultimo_conflitto["gruppi"]["profilo"]["descrizione"], "Dal pannello")

    def test_failed_push_is_retried_at_next_pull(self):
        self.google.verified = False
        self.connect()
        self.elefix("pull/")
        self.api.force_authenticate(self.admin)
        self.api.put("/api/elefix/google-business/scheda/", {"sito": "https://nuovo.test"}, format="json")
        self.google.verified = True  # Google verifica la sede
        esito = self.elefix("pull/").json()
        self.assertEqual(esito["spinti"], ["contatti"])
        self.assertEqual(self.google.location["websiteUri"], "https://nuovo.test")

    # --- pannello ------------------------------------------------------------------

    def test_stato_and_connect_url(self):
        self.api.force_authenticate(self.admin)
        data = self.api.get("/api/elefix/google-business/stato/").data
        self.assertTrue(data["attivo"])
        self.assertFalse(data["collegato"])
        self.assertTrue(data["connect_url"].startswith(
            "https://elefix.test/api/v1/integrations/google-business/oauth/init/?instance_slug=busthorror&return_to="))
        self.assertIn("busthorror.test%2Fgestione%2Fdashboard", data["connect_url"])
        with override_settings(GOOGLE_BUSINESS_ENABLED="0", GOOGLE_BUSINESS_STATUS="locked"):
            data = self.api.get("/api/elefix/google-business/stato/").data
        self.assertEqual((data["attivo"], data["connect_url"]), (False, ""))
        self.assertTrue(data["fallback"])

    def test_choose_location_then_reply_to_review(self):
        self.connect(location=False)
        self.api.force_authenticate(self.admin)
        sedi = self.api.get("/api/elefix/google-business/sedi/").data["sedi"]
        self.assertEqual(sedi, [{"account_id": ACC, "account_nome": "Bus Thorror srl", "location_id": LOC,
                                 "titolo": "Bus Thorror", "indirizzo": "Via X 1, Torino"}])
        bad = self.api.post("/api/elefix/google-business/sede/", {"account_id": ACC, "location_id": "locations/99"},
                            format="json")
        self.assertEqual(bad.status_code, 400)
        res = self.api.post("/api/elefix/google-business/sede/", {"account_id": ACC, "location_id": LOC}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["recensioni"], {"totale": 2, "media": 3.5, "senza_risposta": 1})
        r1 = RecensioneGoogle.objects.get(review_name__endswith="r1")
        res = self.api.post(f"/api/elefix/google-business/recensioni/{r1.id}/risposta/", {"testo": "Grazie Anna!"},
                            format="json")
        self.assertEqual((res.status_code, res.data["risposta"]), (200, "Grazie Anna!"))
        put = [c for c in self.google.calls if c[0] == "PUT"][-1]
        self.assertTrue(put[1].endswith(f"{ACC}/{LOC}/reviews/r1/reply"))
        self.assertEqual(self.api.post(f"/api/elefix/google-business/recensioni/{r1.id}/risposta/", {"testo": " "},
                                       format="json").status_code, 400)
        res = self.api.delete(f"/api/elefix/google-business/recensioni/{r1.id}/risposta/")
        self.assertEqual(res.data["risposta"], "")
        lista = self.api.get("/api/elefix/google-business/recensioni/?senza_risposta=1").data["recensioni"]
        self.assertEqual([x["autore"] for x in lista], ["Anna"])

    def test_manual_sync_is_rate_limited(self):
        self.connect()
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.post("/api/elefix/google-business/sincronizza/").status_code, 200)
        res = self.api.post("/api/elefix/google-business/sincronizza/")
        self.assertEqual((res.status_code, res.data["code"]), (429, "troppo_presto"))

    def test_panel_permission(self):
        u = User.objects.create_user(username="cliente", email="c@example.test", password="x")
        self.api.force_authenticate(u)
        self.assertEqual(self.api.get("/api/elefix/google-business/stato/").status_code, 403)

    def test_unlink_from_panel(self):
        self.connect()
        self.api.force_authenticate(self.admin)
        res = self.api.post("/api/elefix/google-business/scollega/")
        self.assertFalse(res.data["collegato"])
        self.assertIsNone(gbp.connessione())
