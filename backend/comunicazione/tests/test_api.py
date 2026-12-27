"""API del sito e del pannello, webhook WhatsApp."""
import datetime
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import Role
from biglietteria.tests.helpers import ELEFIX_TOKEN, TicketingFixture, make_user
from comunicazione import servizi
from comunicazione.models import Avviso, ContattoWhatsApp, DispositivoPush, MessaggioWhatsApp, Notifica

from .helpers import ELEFIX, PUSH_ON, SLUG, SPENTO, WHATSAPP_ON, firma, inbound, pulisci_cache, risposta


@override_settings(**SPENTO)
class ConsensoTests(TestCase):
    def setUp(self):
        pulisci_cache()
        self.user = make_user()
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def test_senza_add_on_niente_da_mostrare(self):
        r = self.api.get("/api/comunicazione/whatsapp/")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()["disponibile"])
        r = self.api.put("/api/comunicazione/whatsapp/", {"numero": "3331112222", "consenso": True}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["code"], "addon_required")
        self.assertFalse(ContattoWhatsApp.objects.exists())

    @override_settings(**WHATSAPP_ON)
    def test_consenso_e_revoca(self):
        r = self.api.put("/api/comunicazione/whatsapp/", {"numero": "333 111 2222", "consenso": False}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.api.put("/api/comunicazione/whatsapp/",
                         {"numero": "333 111 2222", "consenso": True, "origine": "ordine"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.json()["attivo"], r.json()["numero"]), (True, "+393331112222"))
        c = ContattoWhatsApp.objects.get(user=self.user)
        self.assertEqual((c.origine, c.consenso_versione), ("ordine", servizi.TESTO_CONSENSO_VERSIONE))
        r = self.api.delete("/api/comunicazione/whatsapp/")
        self.assertFalse(r.json()["attivo"])
        c.refresh_from_db()
        self.assertIsNotNone(c.revocato_il)

    @override_settings(**WHATSAPP_ON)
    def test_numero_non_valido(self):
        r = self.api.put("/api/comunicazione/whatsapp/", {"numero": "12", "consenso": True}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("numero", r.json())

    def test_serve_il_login(self):
        self.assertEqual(APIClient().get("/api/comunicazione/whatsapp/").status_code, 401)


@override_settings(**SPENTO)
class DispositiviTests(TestCase):
    def setUp(self):
        pulisci_cache()
        self.user = make_user()
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def test_senza_add_on_403(self):
        with mock.patch("comunicazione.push.requests.post") as post:
            r = self.api.post("/api/push/devices/", {"token": "fcm-1"}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["code"], "addon_required")
        post.assert_not_called()

    @override_settings(**PUSH_ON)
    def test_registra_passando_dal_backend(self):
        with mock.patch("comunicazione.push.requests.post", return_value=risposta(200, {"status": "registered"})) as post:
            r = self.api.post("/api/push/devices/", {"token": "fcm-1", "platform": "android"}, format="json")
        self.assertEqual(r.status_code, 200)
        args, kwargs = post.call_args
        # indirizzo interno di ELEFIX (§26.0), non quello pubblico della env
        self.assertEqual(args[0], f"{ELEFIX}/api/v1/push/instances/{SLUG}/devices/")
        self.assertEqual(kwargs["json"], {"token": "fcm-1", "user_ref": str(self.user.pk), "platform": "android"})
        self.assertEqual(kwargs["headers"]["X-Elefix-Auth-Token"], ELEFIX_TOKEN)
        d = DispositivoPush.objects.get()
        self.assertNotEqual(d.token_hash, "fcm-1")  # solo l'impronta

        with mock.patch("comunicazione.push.requests.post", return_value=risposta(200, {})) as post:
            r = self.api.post("/api/push/devices/unregister/", {"token": "fcm-1"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(post.call_args.args[0].endswith("/devices/unregister/"))
        self.assertFalse(DispositivoPush.objects.exists())

    @override_settings(**PUSH_ON)
    def test_elefix_rifiuta(self):
        with mock.patch("comunicazione.push.requests.post", return_value=risposta(500, {})):
            r = self.api.post("/api/push/devices/", {"token": "fcm-1"}, format="json")
        self.assertEqual(r.status_code, 502)
        self.assertFalse(DispositivoPush.objects.exists())


@override_settings(**SPENTO)
class AppConfigTests(TestCase):
    def test_pubblica_e_senza_segreti(self):
        r = self.client.get("/api/comunicazione/app/")
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual(d["elefix_public_base_url"], "https://elefix.example.test")
        self.assertEqual(d["slug"], SLUG)
        self.assertNotIn(ELEFIX_TOKEN, r.content.decode())
        self.assertNotIn("web:8000", r.content.decode())

    @override_settings(**PUSH_ON, ELEFIX_DESKTOP_ENABLED=True, ELEFIX_DESKTOP_STATUS="grace", DESKTOP_APP_ID="it.elefix.gi.bh")
    def test_stato_dei_gusci(self):
        d = self.client.get("/api/comunicazione/app/").json()
        self.assertEqual(d["android"]["app_id"], "it.elefix.getinvolved.bh")
        self.assertTrue(d["android"]["push"])
        self.assertEqual((d["desktop"]["attivo"], d["desktop"]["stato"]), (True, "grace"))


@override_settings(**SPENTO)
class GestioneTests(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        pulisci_cache()
        self.admin = make_user("admin")
        self.admin.roles.add(Role.objects.get(name="Super Admin"))
        self.api.force_authenticate(self.admin)

    def test_solo_con_il_permesso(self):
        cliente = APIClient()
        cliente.force_authenticate(self.buyer)
        self.assertEqual(cliente.get("/api/comunicazione/gestione/stato/").status_code, 403)
        self.assertEqual(cliente.post("/api/comunicazione/gestione/avvisi/", {}).status_code, 403)

    def test_stato_degli_add_on(self):
        d = self.api.get("/api/comunicazione/gestione/stato/").json()
        self.assertEqual(set(d) >= {"whatsapp", "android", "desktop", "login_google", "email_notifiche", "contatori"}, True)
        self.assertEqual((d["whatsapp"]["attivo"], d["whatsapp"]["stato"]), (False, "locked"))
        self.assertEqual(d["whatsapp"]["modelli"]["ordine"], "biglietti_confermati")
        self.assertNotIn(ELEFIX_TOKEN, str(d))

    def test_crea_avviso_e_destinatari(self):
        self.buy(self.early)
        self.api.force_authenticate(self.admin)  # buy() toglie l'autenticazione
        r = self.api.get(f"/api/comunicazione/gestione/destinatari/?evento={self.event.pk}")
        self.assertEqual(r.json()["biglietti"], 1)
        r = self.api.post("/api/comunicazione/gestione/avvisi/", {
            "evento": self.event.pk, "tipo": "ingresso", "titolo": "  Ingresso   dal cancello B ", "testo": "Lato parcheggio",
        }, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()["titolo"], r.json()["destinatari"]), ("Ingresso dal cancello B", 1))
        self.assertEqual(Notifica.objects.filter(tipo=Notifica.TIPO_AVVISO).count(), 1)
        avviso_id = r.json()["id"]
        r = self.api.patch(f"/api/comunicazione/gestione/avvisi/{avviso_id}/", {"pubblicato": False}, format="json")
        self.assertFalse(r.json()["pubblicato"])
        self.assertEqual(self.client.get(f"/api/comunicazione/avvisi/?evento={self.event.pk}").json()["avvisi"], [])

    def test_avviso_solo_sul_sito(self):
        self.buy(self.early)
        self.api.force_authenticate(self.admin)
        r = self.api.post("/api/comunicazione/gestione/avvisi/", {
            "evento": self.event.pk, "tipo": "altro", "titolo": "Guardaroba gratis", "notifica": False,
        }, format="json")
        self.assertEqual(r.json()["destinatari"], 0)
        self.assertFalse(Notifica.objects.filter(tipo=Notifica.TIPO_AVVISO).exists())

    def test_cancello_non_si_vede_a_festa_finita(self):
        servizi.crea_avviso(self.event, Avviso.TIPO_CANCELLO, "Il cancello è aperto")
        url = f"/api/comunicazione/avvisi/?evento={self.event.pk}"
        self.assertEqual(len(self.client.get(url).json()["avvisi"]), 1)
        self.event.date = datetime.date(2020, 1, 1)
        self.event.save()
        self.assertEqual(self.client.get(url).json()["avvisi"], [])

    def test_collega_whatsapp(self):
        body = {"authorize_url": "https://elefix.example.test/whatsapp-signup?state=abc", "expires_in_seconds": 900}
        with mock.patch("comunicazione.whatsapp.requests.post", return_value=risposta(200, body)) as post:
            r = self.api.post("/api/comunicazione/gestione/whatsapp/collega/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["authorize_url"], body["authorize_url"])
        self.assertEqual(post.call_args.args[0], f"{ELEFIX}/api/v1/billing/instances/{SLUG}/whatsapp/signup-init/")
        self.assertTrue(post.call_args.kwargs["json"]["return_to"].endswith("/gestione/dashboard?section=comunicazione"))

        with mock.patch("comunicazione.whatsapp.requests.post",
                        return_value=risposta(409, {"code": "already_connected", "wa_display_phone_number": "+3902"})):
            self.assertEqual(self.api.post("/api/comunicazione/gestione/whatsapp/collega/").json(), {"gia_collegato": "+3902"})
        with mock.patch("comunicazione.whatsapp.requests.post", return_value=risposta(403, {"code": "no_addon"})):
            r = self.api.post("/api/comunicazione/gestione/whatsapp/collega/")
        self.assertEqual((r.status_code, r.json()["code"]), (403, "addon_required"))


@override_settings(**SPENTO)
class InboundTests(TestCase):
    def setUp(self):
        pulisci_cache()
        self.user = make_user()
        servizi.salva_consenso(self.user, "+393331112222", "profilo")

    def _msg(self, testo, mid="wamid.in1"):
        return {"phone_number_id": "1", "display_phone_number": "+39 02",
                "message": {"from": "393331112222", "id": mid, "type": "text", "text": {"body": testo}}}

    def test_firma_obbligatoria(self):
        self.assertEqual(inbound(self.client, self._msg("ciao"), token="sbagliato").status_code, 403)
        self.assertEqual(inbound(self.client, self._msg("ciao"), signature="sha256=00").status_code, 403)
        self.assertFalse(MessaggioWhatsApp.objects.exists())

    def test_stop_revoca_e_dedup(self):
        r = inbound(self.client, self._msg("Stop"))
        self.assertEqual(r.status_code, 200)
        m = MessaggioWhatsApp.objects.get()
        self.assertEqual((m.user, m.revoca, m.numero), (self.user, True, "+393331112222"))
        self.assertFalse(ContattoWhatsApp.objects.get(user=self.user).attivo)
        self.assertEqual(inbound(self.client, self._msg("Stop")).json(), {"ok": True, "duplicate": True})

    def test_numero_sconosciuto_200(self):
        p = self._msg("ciao", "wamid.x")
        p["message"]["from"] = "390000000"
        self.assertEqual(inbound(self.client, p).status_code, 200)

    def test_troppi_tentativi_falliti(self):
        for _ in range(20):
            inbound(self.client, self._msg("x"), signature="sha256=00")
        # anche con la firma giusta: prima si ferma l'IP che ha sbagliato troppo
        self.assertEqual(inbound(self.client, self._msg("x")).status_code, 429)

    def test_corpo_troppo_grande(self):
        raw = b"{" + b" " * (70 * 1024) + b"}"
        r = self.client.post("/api/v1/chat/whatsapp/inbound/", raw, content_type="application/json",
                             HTTP_X_ELEFIX_AUTH_TOKEN=ELEFIX_TOKEN, HTTP_X_ELEFIX_SIGNATURE=firma(raw))
        self.assertEqual(r.status_code, 413)


@override_settings(**SPENTO)
class PdfNellAppTests(TicketingFixture, TestCase):
    def test_link_firmato_di_cinque_minuti(self):
        order = self.buy(self.early, 2)
        altro = APIClient()
        altro.force_authenticate(make_user())
        self.assertEqual(altro.post("/api/comunicazione/app/link-pdf/", {"ordine": str(order.public_id)}, format="json").status_code, 404)
        self.api.force_authenticate(self.buyer)
        url = self.api.post("/api/comunicazione/app/link-pdf/", {"ordine": str(order.public_id)}, format="json").json()["url"]
        r = APIClient().get(url)  # navigazione senza token
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r["Content-Type"], "application/pdf")
        self.assertTrue(r["Content-Disposition"].startswith("attachment;"))
        ticket = order.tickets.first()
        url = self.api.post("/api/comunicazione/app/link-pdf/", {"biglietto": ticket.pk}, format="json").json()["url"]
        self.assertEqual(APIClient().get(url).status_code, 200)
        self.assertEqual(APIClient().get("/api/comunicazione/app/pdf/finto/").status_code, 404)
        with mock.patch("django.core.signing.time.time", return_value=__import__("time").time() + 600):
            self.assertEqual(APIClient().get(url).status_code, 404)
