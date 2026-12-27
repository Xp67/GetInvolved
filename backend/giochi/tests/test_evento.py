"""I giochi sono dell'evento: classifiche, obiettivi e API seguono l'evento in vetrina."""

from datetime import date, timedelta

from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from api.models import AppPermission, Role
from api.permission_registry import Perms
from giochi.models import Gioco, ObiettivoComunita, Partita, PunteggioMigliore, Traguardo, Versamento

from .test_api import Base, User, crea_evento, crea_utente, metti_in_vetrina


def classifica(client=None, slug="prova", **params):
    return (client or APIClient()).get(reverse("giochi-classifica", args=[slug]), params)


def nickname_in(r):
    return [(v["nickname"], v["punteggio"]) for v in r.json()["voci"]]


class DueEventiTest(Base):
    """Lo stesso gioco ("prova") in due eventi: classifiche separate, il sito vede quello in vetrina."""

    def setUp(self):
        super().setUp()
        self.nuovo = crea_evento("Halloween 2028", in_vetrina=False)
        self.gioco_nuovo = Gioco.objects.create(
            evento=self.nuovo, slug="prova", nome="Gioco di prova", punteggio_max=1000, durata_min_s=10, durata_max_s=600,
            caramelle_max_partita=50, partite_max_minuto=100, partite_max_giorno=1000,
        )
        self.altro = APIClient()
        self.altro.force_authenticate(crea_utente("luigi", "Spettro"))
        self.gioca(700)  # mario nel primo evento
        self.staff = crea_utente("capo")
        self.staff.is_superuser = True
        self.staff.save()

    def test_stesso_slug_in_due_eventi(self):
        self.assertEqual(Gioco.objects.filter(slug="prova").count(), 2)
        from django.db import IntegrityError, transaction

        with self.assertRaises(IntegrityError), transaction.atomic():
            Gioco.objects.create(evento=self.nuovo, slug="prova", nome="Doppione")

    def test_classifiche_separate_e_cambio_di_vetrina(self):
        self.assertEqual(nickname_in(classifica()), [("Zucchino", 700)])
        self.assertEqual(classifica().json()["evento"]["titolo"], "Busthorror")

        metti_in_vetrina(self.nuovo)
        # Evento nuovo: classifica vuota, la storia del vecchio resta.
        r = classifica()
        self.assertEqual((r.status_code, r.json()["voci"], r.json()["partecipanti"]), (200, [], 0))
        self.assertEqual(r.json()["evento"], {"id": self.nuovo.pk, "titolo": "Halloween 2028", "data": None})

        d = self.avvia(self.altro)  # la partita si apre nel gioco dell'evento in vetrina
        self.assertEqual(Partita.objects.get(pk=d["partita"]).gioco, self.gioco_nuovo)
        self.invecchia(d, 30)
        self.assertEqual(self.invia(d, self.altro, punteggio=300).status_code, 200)
        self.assertEqual(nickname_in(classifica()), [("Spettro", 300)])
        self.assertEqual(PunteggioMigliore.objects.get(gioco=self.gioco).punteggio, 700)

        metti_in_vetrina(self.evento)
        self.assertEqual(nickname_in(classifica()), [("Zucchino", 700)])

    def test_classifica_amici_dell_evento(self):
        metti_in_vetrina(self.nuovo)
        r = classifica(self.client, ambito="amici")
        self.assertEqual((r.status_code, r.json()["voci"]), (200, []))
        metti_in_vetrina(self.evento)
        self.assertEqual(nickname_in(classifica(self.client, ambito="amici")), [("Zucchino", 700)])

    def test_elenco_dell_evento_in_vetrina(self):
        Gioco.objects.create(evento=self.nuovo, slug="solo-nuovo", nome="Solo nel nuovo")
        Gioco.objects.create(evento=None, slug="orfano", nome="Senza evento")
        elenco = lambda: sorted(g["slug"] for g in APIClient().get(reverse("giochi-elenco")).json())  # noqa: E731
        self.assertEqual(elenco(), ["prova"])
        metti_in_vetrina(self.nuovo)
        self.assertEqual(elenco(), ["prova", "solo-nuovo"])
        self.assertEqual(APIClient().get(reverse("giochi-evento")).json()["evento"]["id"], self.nuovo.pk)

    def test_gioco_di_un_altro_evento(self):
        Gioco.objects.create(evento=self.nuovo, slug="solo-nuovo", nome="Solo nel nuovo")
        r = classifica(slug="solo-nuovo")
        self.assertEqual((r.status_code, r.json()["codice"]), (404, "gioco_inesistente"))
        r = self.client.post(reverse("giochi-avvio", args=["solo-nuovo"]))
        self.assertEqual((r.status_code, r.json()["codice"]), (404, "gioco_inesistente"))

    def test_lo_staff_sceglie_l_evento(self):
        staff = APIClient()
        staff.force_authenticate(self.staff)
        self.assertEqual(classifica(staff, evento=self.nuovo.pk).json()["voci"], [])
        self.assertEqual(classifica(staff, evento=self.nuovo.pk).json()["evento"]["id"], self.nuovo.pk)
        self.assertEqual(staff.get(reverse("giochi-evento"), {"evento": self.nuovo.pk}).json()["evento"]["id"], self.nuovo.pk)
        self.assertEqual(classifica(staff, evento=999).json()["codice"], "nessun_evento")
        # Per chi non è staff il parametro non conta: resta l'evento in vetrina.
        self.assertEqual(nickname_in(classifica(self.client, evento=self.nuovo.pk)), [("Zucchino", 700)])
        self.assertEqual(nickname_in(classifica(evento=self.nuovo.pk)), [("Zucchino", 700)])

    def test_obiettivi_dell_evento(self):
        adesso = timezone.now()
        periodo = {"inizio": adesso - timedelta(days=1), "fine": adesso + timedelta(days=1), "premio": "Drink"}
        ObiettivoComunita.objects.create(evento=self.evento, titolo="Cesto vecchio", soglia=100, **periodo)
        ObiettivoComunita.objects.create(evento=self.nuovo, titolo="Cesto nuovo", soglia=100, **periodo)
        legge = lambda **p: {o["titolo"]: o for o in APIClient().get(reverse("giochi-obiettivi"), p).json()}  # noqa: E731
        self.gioca(10, caramelle=20)
        Versamento.objects.create(gioco=self.gioco_nuovo, fonte="manuale", caramelle=5)
        Versamento.objects.create(fonte="manuale", caramelle=1)  # senza gioco: conta nei globali del periodo
        self.assertEqual(set(legge()), {"Cesto vecchio"})
        self.assertEqual(legge()["Cesto vecchio"]["valore"], 20 + 1)
        metti_in_vetrina(self.nuovo)
        self.assertEqual(set(legge()), {"Cesto nuovo"})
        self.assertEqual(legge()["Cesto nuovo"]["valore"], 5 + 1)
        self.assertEqual(set(legge(gioco="prova")), {"Cesto nuovo"})

    def test_obiettivo_di_un_gioco_prende_il_suo_evento(self):
        o = ObiettivoComunita.objects.create(
            gioco=self.gioco_nuovo, titolo="Partite", soglia=3, inizio=timezone.now(), fine=timezone.now() + timedelta(days=1), premio="x"
        )
        self.assertEqual(o.evento, self.nuovo)
        o.evento = self.evento
        from django.core.exceptions import ValidationError

        with self.assertRaises(ValidationError):
            o.full_clean()


class SenzaEventoTest(Base):
    def setUp(self):
        super().setUp()
        metti_in_vetrina(None)

    def test_niente_in_vetrina(self):
        anonimo = APIClient()
        self.assertEqual(anonimo.get(reverse("giochi-elenco")).json(), [])
        self.assertEqual(anonimo.get(reverse("giochi-obiettivi")).json(), [])
        self.assertEqual(anonimo.get(reverse("giochi-evento")).json(), {"evento": None})
        r = classifica()
        self.assertEqual((r.status_code, r.json()["codice"]), (404, "nessun_evento"))
        self.assertIn("Nessun evento in vetrina", r.json()["errore"])
        r = self.client.post(reverse("giochi-avvio", args=["prova"]))
        self.assertEqual((r.status_code, r.json()["codice"]), (404, "nessun_evento"))
        # Il profilo resta dell'utente, con o senza evento.
        self.assertEqual(self.client.get(reverse("giochi-profilo")).json()["nickname"], "Zucchino")

    def test_evento_in_bozza_non_conta(self):
        bozza = crea_evento("Bozza", in_vetrina=False, status="DRAFT")
        from vetrina.models import SiteSettings

        SiteSettings.objects.filter(pk=1).update(showcase_event=bozza)
        self.assertEqual(APIClient().get(reverse("giochi-elenco")).json(), [])


class GestioneTest(Base):
    """API del pannello: giochi e obiettivi di un evento, permesso games.manage."""

    def setUp(self):
        super().setUp()
        self.capo = User.objects.create_user(username="capo", email="capo@esempio.it", password="x-sicura-123")
        self.capo.roles.add(Role.objects.get(name="Super Admin"))
        self.pannello = APIClient()
        self.pannello.force_authenticate(self.capo)

    def url(self, nome, *args):
        return reverse(f"giochi-gestione-{nome}", args=args)

    def test_permesso(self):
        self.assertEqual(self.client.get(self.url("catalogo")).status_code, 403)  # cliente
        self.assertEqual(APIClient().get(self.url("catalogo")).status_code, 401)
        addetto = crea_utente("addetto")
        ruolo = Role.objects.create(name="Giochi")
        ruolo.permissions.add(AppPermission.objects.get(codename=Perms.GAMES_MANAGE))
        addetto.roles.add(ruolo)
        c = APIClient()
        c.force_authenticate(addetto)
        self.assertEqual(c.get(self.url("giochi", self.evento.pk)).status_code, 200)
        self.assertEqual(self.client.patch(self.url("gioco", self.gioco.pk), {"attivo": False}, format="json").status_code, 403)

    def test_permesso_seminato_solo_al_super_admin(self):
        perm = AppPermission.objects.get(codename=Perms.GAMES_MANAGE)
        self.assertEqual(perm.category.name, "Giochi")
        self.assertTrue(Role.objects.get(name="Super Admin").permissions.filter(pk=perm.pk).exists())
        self.assertFalse(Role.objects.get(name="Base").permissions.filter(pk=perm.pk).exists())
        # Sui database migrati prima: il post_migrate lo ricrea.
        from giochi.apps import seed_permesso_giochi

        perm.delete()
        seed_permesso_giochi(sender=None)
        self.assertTrue(Role.objects.get(name="Super Admin").permissions.filter(codename=Perms.GAMES_MANAGE).exists())

    def test_catalogo_e_aggiunta(self):
        catalogo = self.pannello.get(self.url("catalogo")).json()
        self.assertEqual([v["slug"] for v in catalogo], ["zucco", "escape-room"])
        self.assertEqual({v["slug"]: v["sul_sito"] for v in catalogo}, {"zucco": "giocabile", "escape-room": "in_arrivo"})

        nuovo = crea_evento("Halloween 2028", in_vetrina=False)
        r = self.pannello.post(self.url("giochi", nuovo.pk), {"slug": "zucco"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()["slug"], r.json()["verificatore"], r.json()["partite_valide"]), ("zucco", "zucco", 0))
        self.assertEqual(self.pannello.post(self.url("giochi", nuovo.pk), {"slug": "zucco"}, format="json").status_code, 409)
        self.assertEqual(self.pannello.post(self.url("giochi", nuovo.pk), {"slug": "pacman"}, format="json").status_code, 400)
        r = self.pannello.post(self.url("giochi", nuovo.pk), {"slug": "escape-room"}, format="json")
        self.assertFalse(r.json()["attivo"])
        self.assertEqual([g["slug"] for g in self.pannello.get(self.url("giochi", nuovo.pk)).json()], ["escape-room", "zucco"])
        self.assertEqual(self.pannello.get(self.url("giochi", 999)).status_code, 404)

    def test_accendi_e_spegni(self):
        self.gioca(100)
        r = self.pannello.patch(self.url("gioco", self.gioco.pk), {"attivo": False, "slug": "altro"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual((r.json()["attivo"], r.json()["slug"], r.json()["partite_valide"], r.json()["giocatori"]), (False, "prova", 1, 1))
        self.assertEqual(APIClient().get(reverse("giochi-elenco")).json(), [])
        self.assertEqual(classifica().status_code, 200)  # spento: la classifica resta leggibile

    def test_obiettivi(self):
        altro_evento = crea_evento("Altro", in_vetrina=False)
        gioco_altrove = Gioco.objects.create(evento=altro_evento, slug="prova", nome="Prova")
        adesso = timezone.now()
        corpo = {
            "titolo": "Il cesto", "metrica": "caramelle", "soglia": 1000, "premio": "Shot",
            "inizio": adesso.isoformat(), "fine": (adesso + timedelta(days=10)).isoformat(),
            "traguardi": [{"soglia": 250, "premio": "Gadget", "premio_nascosto": True}],
        }
        r = self.pannello.post(self.url("obiettivi", self.evento.pk), corpo, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        o = r.json()
        self.assertEqual((o["evento"], o["gioco"], o["valore"], len(o["traguardi"])), (self.evento.pk, None, 0, 1))

        # Gioco di un altro evento, fine prima dell'inizio, traguardo oltre la soglia: rifiutati.
        for cambio in ({"gioco": gioco_altrove.pk}, {"fine": (adesso - timedelta(days=1)).isoformat()},
                       {"traguardi": [{"soglia": 2000, "premio": "x"}]}):
            with self.subTest(cambio=cambio):
                self.assertEqual(self.pannello.patch(self.url("obiettivo", o["id"]), cambio, format="json").status_code, 400)

        r = self.pannello.patch(self.url("obiettivo", o["id"]), {
            "gioco": self.gioco.pk, "attivo": False,
            "traguardi": [{"soglia": 300, "premio": "A"}, {"soglia": 600, "premio": "B"}],
        }, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([t["soglia"] for t in r.json()["traguardi"]], [300, 600])
        self.assertEqual(Traguardo.objects.count(), 2)
        self.assertEqual(APIClient().get(reverse("giochi-obiettivi")).json(), [])  # spento: non sul sito
        self.assertEqual(len(self.pannello.get(self.url("obiettivi", self.evento.pk)).json()), 1)
        self.assertEqual(self.pannello.get(self.url("obiettivi", altro_evento.pk)).json(), [])

        self.assertEqual(self.client.delete(self.url("obiettivo", o["id"])).status_code, 403)
        self.assertEqual(self.pannello.delete(self.url("obiettivo", o["id"])).status_code, 204)
        self.assertFalse(ObiettivoComunita.objects.exists())
        self.assertFalse(Traguardo.objects.exists())


class MigrazioneTest(TransactionTestCase):
    """La migrazione 0003 mette giochi e obiettivi che esistono già in un evento."""

    serialized_rollback = True  # la flush finale non deve portarsi via ruoli e permessi seminati
    prima = [("giochi", "0001_initial"), ("vetrina", "0002_font_del_testo"), ("api", "0022_programma_serata")]
    dopo = [("giochi", "0004_slug_unico_per_evento")]

    def setUp(self):
        self.executor = MigrationExecutor(connection)
        self.executor.migrate(self.prima)
        self.apps = self.executor.loader.project_state(self.prima).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())

    def migra(self):
        self.executor.loader.build_graph()
        self.executor.migrate(self.dopo)
        apps = self.executor.loader.project_state(self.dopo).apps
        return apps.get_model("giochi", "Gioco"), apps.get_model("giochi", "ObiettivoComunita")

    def prepara(self, eventi=()):
        """Eventi ``(titolo, data)``, un gioco e due obiettivi (uno del gioco, uno globale) nel database di prima."""
        User = self.apps.get_model("api", "User")
        Event = self.apps.get_model("api", "Event")
        Gioco = self.apps.get_model("giochi", "Gioco")
        Obiettivo = self.apps.get_model("giochi", "ObiettivoComunita")
        org = User.objects.create(username="org", email="org@esempio.it")
        creati = [
            Event.objects.create(title=t, date=d, organizer=org, google_wallet_class_id=f"w{i}") for i, (t, d) in enumerate(eventi)
        ]
        gioco = Gioco.objects.create(slug="zucco", nome="Zucco")
        periodo = {"soglia": 10, "inizio": timezone.now(), "fine": timezone.now() + timedelta(days=1), "premio": "x"}
        Obiettivo.objects.create(titolo="Del gioco", gioco=gioco, **periodo)
        Obiettivo.objects.create(titolo="Globale", **periodo)
        return creati

    def test_all_evento_in_vetrina(self):
        vecchio, in_vetrina, recente = self.prepara([("Vecchio", date(2025, 10, 31)), ("In vetrina", date(2026, 10, 31)), ("Recente", date(2027, 10, 31))])
        self.apps.get_model("vetrina", "SiteSettings").objects.create(pk=1, showcase_event_id=in_vetrina.pk)
        Gioco, Obiettivo = self.migra()
        self.assertEqual(Gioco.objects.get().evento_id, in_vetrina.pk)
        self.assertEqual(set(Obiettivo.objects.values_list("evento_id", flat=True)), {in_vetrina.pk})

    def test_senza_vetrina_al_piu_recente(self):
        _, recente, _ = self.prepara([("Vecchio", date(2025, 10, 31)), ("Recente", date(2027, 10, 31)), ("Senza data", None)])
        Gioco, Obiettivo = self.migra()
        self.assertEqual(Gioco.objects.get().evento_id, recente.pk)
        self.assertEqual(set(Obiettivo.objects.values_list("evento_id", flat=True)), {recente.pk})

    def test_senza_eventi_restano_senza(self):
        self.prepara()
        Gioco, Obiettivo = self.migra()
        self.assertIsNone(Gioco.objects.get().evento_id)
        self.assertEqual(set(Obiettivo.objects.values_list("evento_id", flat=True)), {None})
