"""Coda delle notifiche: canali, fallback senza add-on, ritentativi, promemoria."""
import datetime
from unittest import mock

import requests
from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone

from api.models import Ticket
from biglietteria.tests.helpers import ELEFIX_TOKEN, TicketingFixture, make_user
from comunicazione import servizi
from comunicazione.models import Avviso, ContattoWhatsApp, DispositivoPush, Notifica

from .helpers import ELEFIX, PUSH_ON, SLUG, SPENTO, WHATSAPP_ON, pulisci_cache, risposta

POST = "comunicazione.whatsapp.requests.post"
POST_PUSH = "comunicazione.push.requests.post"


def processa():
    # i tentativi successivi sono nel futuro: si anticipano per il test
    Notifica.objects.filter(stato=Notifica.STATO_DA_INVIARE).update(prossimo_tentativo=timezone.now())
    return servizi.processa_coda()


@override_settings(**SPENTO)
class OrdineTests(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        pulisci_cache()

    def test_ordine_pagato_mette_in_coda_una_notifica(self):
        order = self.buy(self.early, 2)
        n = Notifica.objects.get()
        self.assertEqual((n.tipo, n.user, n.ordine, n.evento), (Notifica.TIPO_ORDINE, self.buyer, order, self.event))
        # rifare il segnale non duplica
        servizi.accoda_ordine_confermato(order)
        self.assertEqual(Notifica.objects.count(), 1)

    def test_senza_add_on_resta_la_sola_email_dei_biglietti(self):
        self.buy(self.early)
        with mock.patch(POST) as wa, mock.patch(POST_PUSH) as pu:
            processa()
        wa.assert_not_called()
        pu.assert_not_called()
        n = Notifica.objects.get()
        self.assertEqual(n.stato, Notifica.STATO_FATTA)
        self.assertEqual((n.esito_push, n.esito_whatsapp, n.esito_email), ("non_attivo", "non_attivo", "non_previsto"))

    @override_settings(**WHATSAPP_ON)
    def test_whatsapp_con_consenso(self):
        order = self.buy(self.early, 2)
        servizi.salva_consenso(self.buyer, "+393331112222", "ordine")
        with mock.patch(POST, return_value=risposta(200, {"wa_message_id": "wamid.1", "status": "accepted"})) as wa:
            processa()
        args, kwargs = wa.call_args
        self.assertEqual(args[0], f"{ELEFIX}/api/v1/billing/instances/{SLUG}/whatsapp/send/")
        self.assertEqual(kwargs["headers"]["X-Elefix-Auth-Token"], ELEFIX_TOKEN)
        self.assertEqual(kwargs["json"]["to"], "+393331112222")
        self.assertEqual(kwargs["json"]["template"], "biglietti_confermati")
        self.assertEqual(kwargs["json"]["language_code"], "it")
        self.assertEqual(kwargs["json"]["variables"],
                         ["Halloween 2027", "2 biglietti", f"https://front.test/ordini/{order.public_id}"])
        n = Notifica.objects.get()
        self.assertEqual((n.esito_whatsapp, n.wa_message_id, n.stato), ("inviata", "wamid.1", Notifica.STATO_FATTA))

    @override_settings(**WHATSAPP_ON)
    def test_whatsapp_senza_consenso_non_parte(self):
        self.buy(self.early)
        ContattoWhatsApp.objects.create(user=self.buyer, numero="+393331112222")  # numero senza consenso
        with mock.patch(POST) as wa:
            processa()
        wa.assert_not_called()
        self.assertEqual(Notifica.objects.get().esito_whatsapp, "nessun_consenso")

    @override_settings(**WHATSAPP_ON)
    def test_numero_non_collegato_spegne_whatsapp_per_qualche_minuto(self):
        self.buy(self.early)
        altro = make_user()
        servizi.salva_consenso(self.buyer, "+393331112222", "ordine")
        servizi.salva_consenso(altro, "+393331113333", "profilo")
        servizi.crea_avviso(self.event, Avviso.TIPO_ORARIO, "Si apre alle 23", "", autore=self.organizer)
        with mock.patch(POST, return_value=risposta(403, {"code": "signup_pending"})) as wa:
            processa()
        self.assertEqual(wa.call_count, 1)  # la seconda notifica non richiama ELEFIX
        self.assertEqual(set(Notifica.objects.values_list("esito_whatsapp", flat=True)), {"non_attivo"})

    @override_settings(**WHATSAPP_ON)
    def test_elefix_irraggiungibile_si_riprova_dopo(self):
        self.buy(self.early)
        servizi.salva_consenso(self.buyer, "+393331112222", "ordine")
        with mock.patch(POST, side_effect=requests.ConnectionError("giù")):
            servizi.processa_coda()
        n = Notifica.objects.get()
        self.assertEqual(n.stato, Notifica.STATO_DA_INVIARE)
        self.assertEqual(n.esito_whatsapp, "")
        self.assertGreater(n.prossimo_tentativo, timezone.now())
        self.assertIn("irraggiungibile", n.ultimo_errore)
        with mock.patch(POST, return_value=risposta(200, {"wa_message_id": "wamid.2"})):
            processa()
        n.refresh_from_db()
        self.assertEqual((n.esito_whatsapp, n.stato), ("inviata", Notifica.STATO_FATTA))

    @override_settings(**WHATSAPP_ON)
    def test_modello_non_approvato_non_si_ritenta(self):
        self.buy(self.early)
        servizi.salva_consenso(self.buyer, "+393331112222", "ordine")
        body = {"code": "meta_error", "meta_code": 131026, "meta_message": "template"}
        with mock.patch(POST, return_value=risposta(503, body)):
            processa()
        n = Notifica.objects.get()
        self.assertEqual((n.esito_whatsapp, n.stato), ("modello_non_approvato", Notifica.STATO_FATTA))

    @override_settings(**PUSH_ON)
    def test_push_solo_a_chi_ha_un_telefono(self):
        order = self.buy(self.early)
        with mock.patch(POST_PUSH) as pu:
            processa()
        pu.assert_not_called()
        self.assertEqual(Notifica.objects.get().esito_push, "nessun_dispositivo")

        DispositivoPush.objects.create(user=self.buyer, token_hash="h1")
        Notifica.objects.all().delete()
        servizi.accoda_ordine_confermato(order)
        with mock.patch(POST_PUSH, return_value=risposta(200, {"status": "sent", "delivered": 1, "pruned": 0})) as pu:
            processa()
        args, kwargs = pu.call_args
        self.assertEqual(args[0], f"{ELEFIX}/api/v1/push/instances/{SLUG}/send/")
        self.assertEqual(kwargs["json"]["user_ref"], str(self.buyer.pk))
        self.assertEqual(kwargs["json"]["data"]["url"], f"/ordini/{order.public_id}")
        self.assertEqual(Notifica.objects.get().esito_push, "inviata")

    @override_settings(**PUSH_ON)
    def test_push_addon_revocato_su_elefix(self):
        self.buy(self.early)
        DispositivoPush.objects.create(user=self.buyer, token_hash="h1")
        with mock.patch(POST_PUSH, return_value=risposta(403, {"code": "addon_required"})):
            processa()
        self.assertEqual(Notifica.objects.get().esito_push, "non_attivo")

    @override_settings(**dict(WHATSAPP_ON, ELEFIX_ENVIRONMENT="staging"))
    def test_staging_niente_messaggi_a_persone_vere(self):
        self.buyer.email = "persona.vera@gmail.com"
        self.buyer.save()
        self.buy(self.early)
        servizi.salva_consenso(self.buyer, "+393331112222", "ordine")
        with mock.patch(POST) as wa:
            processa()
        wa.assert_not_called()
        self.assertEqual(Notifica.objects.get().esito_whatsapp, "staging")


@override_settings(**SPENTO)
class AvvisiTests(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        pulisci_cache()
        self.buy(self.early)
        Notifica.objects.all().delete()  # solo gli avvisi

    def test_avviso_a_chi_ha_il_biglietto(self):
        senza_biglietto = make_user()  # noqa: F841 - non deve riceverlo
        avviso = servizi.crea_avviso(self.event, Avviso.TIPO_INGRESSO, "Si entra dal cancello B", "Lato parcheggio")
        self.assertEqual(avviso.destinatari, 1)
        self.assertEqual(list(Notifica.objects.values_list("user", flat=True)), [self.buyer.pk])

    @override_settings(EMAIL_NOTIFICATIONS_ENABLED=True)
    def test_email_di_cortesia_solo_se_nient_altro_e_arrivato(self):
        servizi.crea_avviso(self.event, Avviso.TIPO_ORARIO, "Si apre alle 23", "Mezz'ora dopo")
        processa()
        n = Notifica.objects.get()
        self.assertEqual(n.esito_email, "inviata")
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].extra_headers["X-Elefix-Email-Category"], "notification")
        self.assertIn("Si apre alle 23", mail.outbox[0].subject)

    @override_settings(EMAIL_NOTIFICATIONS_ENABLED=True, **PUSH_ON)
    def test_niente_email_se_la_push_e_arrivata(self):
        DispositivoPush.objects.create(user=self.buyer, token_hash="h1")
        servizi.crea_avviso(self.event, Avviso.TIPO_ORARIO, "Si apre alle 23")
        with mock.patch(POST_PUSH, return_value=risposta(200, {"status": "sent", "delivered": 1})):
            processa()
        self.assertEqual(Notifica.objects.get().esito_email, "non_serve")
        self.assertEqual(mail.outbox, [])

    def test_senza_servizio_email_l_avviso_resta_sul_sito(self):
        servizi.crea_avviso(self.event, Avviso.TIPO_ORARIO, "Si apre alle 23")
        processa()
        n = Notifica.objects.get()
        self.assertEqual((n.esito_email, n.stato), ("non_attivo", Notifica.STATO_FATTA))
        self.assertEqual(mail.outbox, [])
        r = self.client.get(f"/api/comunicazione/avvisi/?evento={self.event.pk}")
        self.assertEqual([a["titolo"] for a in r.json()["avvisi"]], ["Si apre alle 23"])

    @override_settings(**dict(WHATSAPP_ON, **PUSH_ON))
    def test_cancello_aperto_solo_push_e_solo_a_chi_deve_entrare(self):
        entrato = make_user()
        self.buy(self.vip, user=entrato)
        Ticket.objects.filter(owner=entrato).update(status=Ticket.STATUS_USED)
        Notifica.objects.filter(tipo=Notifica.TIPO_ORDINE).delete()
        servizi.salva_consenso(self.buyer, "+393331112222", "profilo")
        DispositivoPush.objects.create(user=self.buyer, token_hash="h1")
        avviso = servizi.crea_avviso(self.event, Avviso.TIPO_CANCELLO, "Il cancello è aperto")
        self.assertEqual(avviso.destinatari, 1)
        with mock.patch(POST) as wa, mock.patch(POST_PUSH, return_value=risposta(200, {"status": "sent", "delivered": 1})):
            processa()
        wa.assert_not_called()
        n = Notifica.objects.get()
        self.assertEqual((n.tipo, n.esito_push, n.esito_whatsapp, n.esito_email),
                         (Notifica.TIPO_CANCELLO, "inviata", "non_previsto", "non_previsto"))


@override_settings(**SPENTO, COMUNICAZIONE_PROMEMORIA_ORA="18:00")
class PromemoriaTests(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        self.buy(self.early)
        Notifica.objects.all().delete()

    def _alle(self, giorno, h, m=0):
        return timezone.make_aware(datetime.datetime.combine(giorno, datetime.time(h, m)))

    def test_finestra_dal_giorno_prima_all_inizio(self):
        vigilia = self.event.date - datetime.timedelta(days=1)
        self.assertEqual(servizi.accoda_promemoria(self._alle(vigilia, 17, 59)), 0)
        self.assertEqual(servizi.accoda_promemoria(self._alle(vigilia, 18, 0)), 1)
        # idempotente: il job gira ogni 15 minuti
        servizi.accoda_promemoria(self._alle(vigilia, 18, 15))
        self.assertEqual(Notifica.objects.filter(tipo=Notifica.TIPO_PROMEMORIA).count(), 1)

    def test_a_festa_iniziata_non_parte(self):
        self.assertEqual(servizi.accoda_promemoria(self._alle(self.event.date, 22, 0)), 0)

    def test_recupera_al_risveglio_il_giorno_stesso(self):
        self.assertEqual(servizi.accoda_promemoria(self._alle(self.event.date, 10, 0)), 1)

    @override_settings(**WHATSAPP_ON)
    def test_variabili_del_modello(self):
        servizi.salva_consenso(self.buyer, "+393331112222", "profilo")
        servizi.accoda_promemoria(self._alle(self.event.date, 10, 0))
        with mock.patch(POST, return_value=risposta(200, {"wa_message_id": "wamid.3"})) as wa:
            processa()
        self.assertEqual(wa.call_args.kwargs["json"]["template"], "promemoria_festa")
        self.assertEqual(wa.call_args.kwargs["json"]["variables"],
                         ["Halloween 2027", "sabato 30 ottobre", "22:00", "Via dei Morti 13, Torino",
                          "https://front.test/profile"])


class NumeroTests(TestCase):
    def test_normalizza(self):
        from comunicazione.whatsapp import normalizza_numero, pulisci_variabile

        self.assertEqual(normalizza_numero("333 123 4567"), "+393331234567")
        self.assertEqual(normalizza_numero("0039 333-1234567"), "+393331234567")
        self.assertEqual(normalizza_numero("+44 7700 900123"), "+447700900123")
        self.assertIsNone(normalizza_numero("02 1234"))
        self.assertIsNone(normalizza_numero("ciao"))
        self.assertEqual(pulisci_variabile("riga\nnuova\t  tanti     spazi"), "riga nuova tanti spazi")
        self.assertEqual(pulisci_variabile(""), "-")


class JobTests(TestCase):
    @staticmethod
    def _job_ids():
        from apscheduler.schedulers.blocking import BlockingScheduler
        from api.scheduler import register_jobs

        target = BlockingScheduler()
        register_jobs(target)
        return {job.id for job in target.get_jobs()}

    def test_registrati_e_spegnibili(self):
        self.assertLessEqual({"comunicazione_invia", "comunicazione_promemoria"}, self._job_ids())
        with self.settings(COMUNICAZIONE_SCHEDULER_ENABLED=False):
            self.assertFalse({i for i in self._job_ids() if i.startswith("comunicazione_")})
