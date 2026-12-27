import json
import time
from datetime import timedelta
from unittest import mock

from django.contrib.admin.sites import AdminSite
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from giochi.admin import PartitaAdmin, annulla
from giochi.models import Gioco, ObiettivoComunita, Partita, ProfiloGiocatore, PunteggioMigliore, Traguardo, Versamento
from giochi.nickname import errore_nickname

User = get_user_model()


def crea_evento(titolo="Busthorror", in_vetrina=True, **altro):
    """Un evento pubblicato; con ``in_vetrina`` è quello che il sito mostra."""
    from api.models import Event

    organizzatore = User.objects.filter(username="organizzatore").first() or User.objects.create_user(
        username="organizzatore", email="organizzatore@esempio.it", password="x-sicura-123"
    )
    evento = Event.objects.create(title=titolo, organizer=organizzatore, status=altro.pop("status", "PUBLISHED"), **altro)
    if in_vetrina:
        metti_in_vetrina(evento)
    return evento


def metti_in_vetrina(evento):
    from vetrina.models import SiteSettings

    impostazioni = SiteSettings.load()
    impostazioni.showcase_event = evento
    impostazioni.save()


def crea_utente(nome, nickname=None, **altro):
    u = User.objects.create_user(
        username=nome, email=f"{nome}@esempio.it", password="x-sicura-123", first_name=nome.capitalize(), last_name="Cognomesegreto", **altro
    )
    if nickname:
        ProfiloGiocatore.objects.create(utente=u, nickname=nickname)
    return u


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class Base(APITestCase):
    def setUp(self):
        cache.clear()
        self.evento = crea_evento()
        self.gioco = Gioco.objects.create(
            evento=self.evento, slug="prova", nome="Gioco di prova", punteggio_min=0, punteggio_max=1000, durata_min_s=10, durata_max_s=600,
            caramelle_max_partita=50, peso_caramella=1, partite_max_minuto=100, partite_max_giorno=1000,
        )
        self.utente = crea_utente("mario", "Zucchino")
        self.client.force_authenticate(self.utente)

    # Utilità

    def avvia(self, client=None, slug="prova"):
        r = (client or self.client).post(reverse("giochi-avvio", args=[slug]))
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def invecchia(self, dati, secondi):
        """Finge che la partita sia iniziata `secondi` fa."""
        Partita.objects.filter(pk=dati["partita"]).update(iniziata_il=timezone.now() - timedelta(seconds=secondi))

    def invia(self, partita, client=None, /, **risultato):
        corpo = {"token": partita["token"], "punteggio": 100, **risultato}
        return (client or self.client).post(reverse("giochi-risultato"), corpo, format="json")

    def gioca(self, punteggio, client=None, secondi=30, **altro):
        dati = self.avvia(client)
        self.invecchia(dati, secondi)
        r = self.invia(dati, client, punteggio=punteggio, **altro)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()


class TokenTest(Base):
    def test_token_valido(self):
        dati = self.avvia()
        self.assertIn("seme", dati)
        self.invecchia(dati, 20)
        r = self.invia(dati, punteggio=420, durata=19.5, caramelle=7)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["punteggio_classifica"], 420)
        self.assertTrue(r.json()["record_personale"])
        p = Partita.objects.get(pk=dati["partita"])
        self.assertEqual((p.stato, p.punteggio, p.caramelle), (Partita.VALIDA, 420, 7))

    def test_token_riusato(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        self.assertEqual(self.invia(dati, punteggio=10).status_code, 200)
        r = self.invia(dati, punteggio=999)
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()["codice"], "token_usato")
        self.assertEqual(PunteggioMigliore.objects.get().punteggio, 10)

    def test_token_rifiutato_non_si_riusa(self):
        dati = self.avvia()
        self.assertEqual(self.invia(dati).status_code, 422)  # troppo presto
        self.invecchia(dati, 20)
        self.assertEqual(self.invia(dati).status_code, 409)

    def test_token_scaduto_nel_database(self):
        dati = self.avvia()
        Partita.objects.filter(pk=dati["partita"]).update(
            iniziata_il=timezone.now() - timedelta(hours=1), scade_il=timezone.now() - timedelta(seconds=1)
        )
        r = self.invia(dati)
        self.assertEqual(r.status_code, 410)
        self.assertEqual(r.json()["codice"], "token_scaduto")
        self.assertEqual(Partita.objects.get(pk=dati["partita"]).stato, Partita.SCADUTA)
        self.assertEqual(self.invia(dati).status_code, 409)

    def test_token_scaduto_nella_firma(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        futuro = time.time() + self.gioco.durata_max_s + 3600
        with mock.patch("django.core.signing.time.time", return_value=futuro):
            r = self.invia(dati)
        self.assertEqual(r.status_code, 410)

    def test_token_falsificato(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        dati["token"] = dati["token"][:-3] + ("aaa" if not dati["token"].endswith("aaa") else "bbb")
        r = self.invia(dati)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["codice"], "token_non_valido")

    def test_token_di_un_altro_utente(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        altro = APIClient()
        altro.force_authenticate(crea_utente("luigi", "Pipistrello"))
        r = self.invia(dati, altro)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Partita.objects.get(pk=dati["partita"]).stato, Partita.APERTA)


class ValidazioneTest(Base):
    def test_durata_troppo_breve(self):
        dati = self.avvia()
        self.invecchia(dati, 5)  # il gioco chiede almeno 10 s
        r = self.invia(dati)
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["codice"], "durata_breve")
        self.assertEqual(Partita.objects.get(pk=dati["partita"]).stato, Partita.RIFIUTATA)
        self.assertFalse(PunteggioMigliore.objects.exists())

    def test_durata_dichiarata_breve(self):
        dati = self.avvia()
        self.invecchia(dati, 30)
        self.assertEqual(self.invia(dati, durata=4).json()["codice"], "durata_breve")

    def test_durata_dichiarata_piu_lunga_del_tempo_passato(self):
        dati = self.avvia()
        self.invecchia(dati, 15)
        self.assertEqual(self.invia(dati, durata=300).json()["codice"], "durata_incoerente")

    def test_punteggio_sopra_il_massimo(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        r = self.invia(dati, punteggio=1001)
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["codice"], "punteggio_fuori_limiti")

    def test_punteggio_sotto_il_minimo(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        self.assertEqual(self.invia(dati, punteggio=-1).json()["codice"], "punteggio_fuori_limiti")

    def test_punteggio_ai_limiti_accettato(self):
        self.gioca(1000)
        self.gioca(0)

    def test_caramelle_fuori_limiti(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        self.assertEqual(self.invia(dati, caramelle=51).json()["codice"], "caramelle_fuori_limiti")

    def test_dati_troppo_grandi(self):
        dati = self.avvia()
        self.invecchia(dati, 20)
        with override_settings(GIOCHI={"DATI_MAX_BYTE": 100}):
            r = self.invia(dati, dati={"input": list(range(100))})
        self.assertEqual(r.status_code, 400)

    def test_gioco_spento(self):
        self.gioco.attivo = False
        self.gioco.save()
        self.assertEqual(self.client.post(reverse("giochi-avvio", args=["prova"])).status_code, 404)

    def test_serve_il_nickname(self):
        senza = APIClient()
        senza.force_authenticate(crea_utente("anna"))
        r = senza.post(reverse("giochi-avvio", args=["prova"]))
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()["codice"], "nickname_mancante")


# I controlli di Zucco, con il rigioco della partita, sono in test_zucco.py.


class LimitiTest(Base):
    @override_settings(GIOCHI={"LIMITI": {"risultato_utente": "2/min"}})
    def test_limite_richieste_risultato_per_utente(self):
        codici = []
        for _ in range(3):
            dati = self.avvia()
            self.invecchia(dati, 20)
            codici.append(self.invia(dati).status_code)
        self.assertEqual(codici, [200, 200, 429])

    @override_settings(GIOCHI={"LIMITI": {"avvio_ip": "3/min"}})
    def test_limite_richieste_avvio_per_ip(self):
        codici = []
        for i in range(4):
            c = APIClient(REMOTE_ADDR="203.0.113.9")
            c.force_authenticate(crea_utente(f"ip{i}", f"Giocatore{i}"))
            codici.append(c.post(reverse("giochi-avvio", args=["prova"])).status_code)
        self.assertEqual(codici, [201, 201, 201, 429])

    def test_limite_partite_al_minuto_del_gioco(self):
        self.gioco.partite_max_minuto = 2
        self.gioco.save()
        self.avvia()
        self.avvia()
        r = self.client.post(reverse("giochi-avvio", args=["prova"]))
        self.assertEqual(r.status_code, 429)
        self.assertEqual(r.json()["codice"], "troppe_partite")

    def test_limite_partite_al_giorno_del_gioco(self):
        self.gioco.partite_max_giorno = 2
        self.gioco.save()
        for _ in range(2):
            d = self.avvia()
            self.invecchia(d, 120)
        self.assertEqual(self.client.post(reverse("giochi-avvio", args=["prova"])).status_code, 429)

    @override_settings(GIOCHI={"PARTITE_MAX_IP_GIORNO": 2})
    def test_limite_partite_al_giorno_per_ip(self):
        for i in range(3):
            c = APIClient(REMOTE_ADDR="198.51.100.4")
            c.force_authenticate(crea_utente(f"rete{i}", f"Rete{i}"))
            stato = c.post(reverse("giochi-avvio", args=["prova"])).status_code
        self.assertEqual(stato, 429)


class AccessoTest(Base):
    def test_avvio_e_invio_richiedono_login(self):
        anonimo = APIClient()
        self.assertEqual(anonimo.post(reverse("giochi-avvio", args=["prova"])).status_code, 401)
        self.assertEqual(anonimo.post(reverse("giochi-risultato"), {"token": "x", "punteggio": 1}, format="json").status_code, 401)

    def test_letture_pubbliche_anche_con_token_scaduto(self):
        anonimo = APIClient()
        anonimo.credentials(HTTP_AUTHORIZATION="Bearer non-un-jwt")
        self.assertEqual(anonimo.get(reverse("giochi-classifica", args=["prova"])).status_code, 200)
        self.assertEqual(anonimo.get(reverse("giochi-obiettivi")).status_code, 200)
        self.assertEqual(anonimo.get(reverse("giochi-elenco")).status_code, 200)


class ClassificaTest(Base):
    def setUp(self):
        super().setUp()
        self.giocatori = []
        for i, nick in enumerate(["Alfa", "Bravo", "Charlie", "Delta"]):
            c = APIClient()
            c.force_authenticate(crea_utente(f"g{i}", nick))
            self.giocatori.append(c)

    def test_ordinamento_e_miglior_punteggio(self):
        alfa, bravo, charlie, delta = self.giocatori
        self.gioca(300, alfa)
        self.gioca(900, alfa)  # vale il migliore
        self.gioca(100, alfa)
        self.gioca(500, bravo)
        self.gioca(500, charlie)  # pari merito con Bravo, ma dopo
        self.gioca(50, delta)
        r = APIClient().get(reverse("giochi-classifica", args=["prova"]))
        voci = r.json()["voci"]
        self.assertEqual([(v["posizione"], v["nickname"], v["punteggio"]) for v in voci],
                         [(1, "Alfa", 900), (2, "Bravo", 500), (3, "Charlie", 500), (4, "Delta", 50)])
        self.assertIsNone(r.json()["tua"])

    def test_prime_n_piu_la_tua_posizione(self):
        for i, c in enumerate(self.giocatori):
            self.gioca(1000 - i * 100, c)
        self.gioca(10)  # mario, ultimo
        r = self.client.get(reverse("giochi-classifica", args=["prova"]), {"n": 2})
        self.assertEqual(len(r.json()["voci"]), 2)
        self.assertEqual(r.json()["tua"], {"posizione": 5, "nickname": "Zucchino", "punteggio": 10})
        self.assertEqual(r.json()["partecipanti"], 5)

    def test_classifica_settimanale(self):
        alfa, bravo = self.giocatori[:2]
        vecchia = self.gioca(990, alfa)
        Partita.objects.filter(pk=vecchia["partita"]).update(terminata_il=timezone.now() - timedelta(days=8))
        self.gioca(200, alfa)
        self.gioca(400, bravo)
        r = APIClient().get(reverse("giochi-classifica", args=["prova"]), {"periodo": "settimana"})
        self.assertEqual([(v["nickname"], v["punteggio"]) for v in r.json()["voci"]], [("Bravo", 400), ("Alfa", 200)])
        sempre = APIClient().get(reverse("giochi-classifica", args=["prova"])).json()["voci"]
        self.assertEqual(sempre[0]["punteggio"], 990)

    def test_modalita_somma(self):
        self.gioco.modalita_classifica = Gioco.SOMMA
        self.gioco.save()
        alfa, bravo = self.giocatori[:2]
        self.gioca(3, alfa)
        self.gioca(2, alfa)
        self.gioca(4, bravo)
        voci = APIClient().get(reverse("giochi-classifica", args=["prova"])).json()["voci"]
        self.assertEqual([(v["nickname"], v["punteggio"]) for v in voci], [("Alfa", 5), ("Bravo", 4)])

    def test_annullare_un_punteggio_sospetto(self):
        alfa, bravo = self.giocatori[:2]
        self.gioca(400, alfa)
        sospetta = self.gioca(1000, alfa)
        self.gioca(600, bravo)
        richiesta = mock.Mock(user=self.utente)
        modello = PartitaAdmin(Partita, AdminSite())
        modello.message_user = mock.Mock()
        annulla(modello, richiesta, Partita.objects.filter(pk=sospetta["partita"]))
        self.assertEqual(Partita.objects.get(pk=sospetta["partita"]).stato, Partita.ANNULLATA)
        voci = APIClient().get(reverse("giochi-classifica", args=["prova"])).json()["voci"]
        self.assertEqual([(v["nickname"], v["punteggio"]) for v in voci], [("Bravo", 600), ("Alfa", 400)])

    def test_utente_escluso(self):
        self.gioca(800, self.giocatori[0])
        ProfiloGiocatore.objects.filter(nickname="Alfa").update(escluso_classifiche=True)
        self.assertEqual(APIClient().get(reverse("giochi-classifica", args=["prova"])).json()["voci"], [])


class ObiettivoTest(Base):
    def setUp(self):
        super().setUp()
        adesso = timezone.now()
        self.altro_gioco = Gioco.objects.create(evento=self.evento, slug="escape", nome="Escape", punteggio_max=10, durata_min_s=10, caramelle_max_partita=5, peso_caramella=100)
        self.cesto = ObiettivoComunita.objects.create(
            evento=self.evento, titolo="Cesto della comunità", metrica=ObiettivoComunita.CARAMELLE, soglia=1000,
            inizio=adesso - timedelta(days=1), fine=adesso + timedelta(days=30), premio="Shot gratis a mezzanotte", premio_nascosto=True,
        )
        Traguardo.objects.create(obiettivo=self.cesto, soglia=250, premio="Gadget", premio_nascosto=True)
        Traguardo.objects.create(obiettivo=self.cesto, soglia=750, premio="Salta la fila", premio_nascosto=True)
        self.partite = ObiettivoComunita.objects.create(
            titolo="Partite di prova", gioco=self.gioco, metrica=ObiettivoComunita.PARTITE, soglia=3,
            inizio=adesso - timedelta(days=1), fine=adesso + timedelta(days=30), premio="Show extra",
        )

    def leggi(self, **params):
        return {o["titolo"]: o for o in APIClient().get(reverse("giochi-obiettivi"), params).json()}

    def test_avanzamento_del_cesto(self):
        self.gioca(10, caramelle=40)
        self.gioca(10, caramelle=10)
        # Una dorata dell'escape room vale 100 caramelle.
        d = self.avvia(slug="escape")
        self.invecchia(d, 30)
        self.assertEqual(self.invia(d, punteggio=3, caramelle=3).status_code, 200)
        Versamento.objects.create(fonte="manuale", caramelle=150)
        cesto = self.leggi()["Cesto della comunità"]
        self.assertEqual(cesto["valore"], 40 + 10 + 300 + 150)
        self.assertEqual(cesto["percentuale"], 50.0)
        self.assertFalse(cesto["raggiunto"])
        self.assertIsNone(cesto["premio"])
        self.assertEqual([(t["raggiunto"], t["premio"]) for t in cesto["traguardi"]], [(True, "Gadget"), (False, None)])

    def test_obiettivo_raggiunto_svela_il_premio(self):
        Versamento.objects.create(fonte="manuale", caramelle=1200)
        cesto = self.leggi()["Cesto della comunità"]
        self.assertTrue(cesto["raggiunto"])
        self.assertEqual(cesto["percentuale"], 100.0)
        self.assertEqual(cesto["premio"], "Shot gratis a mezzanotte")

    def test_contano_solo_partite_valide_del_periodo_e_del_gioco(self):
        self.gioca(10)
        self.gioca(10)
        fuori = self.gioca(10)
        Partita.objects.filter(pk=fuori["partita"]).update(terminata_il=timezone.now() - timedelta(days=3))
        rifiutata = self.avvia()
        self.invia(rifiutata)  # troppo breve: rifiutata
        d = self.avvia(slug="escape")
        self.invecchia(d, 30)
        self.invia(d, punteggio=1)  # altro gioco
        obiettivo = self.leggi(gioco="prova")["Partite di prova"]
        self.assertEqual(obiettivo["valore"], 2)
        self.assertEqual(obiettivo["premio"], "Show extra")  # non nascosto
        self.assertEqual(obiettivo["gioco"], "prova")

    def test_filtro_per_gioco_include_i_globali(self):
        self.assertEqual(set(self.leggi(gioco="escape")), {"Cesto della comunità"})
        self.assertEqual(set(self.leggi(gioco="prova")), {"Cesto della comunità", "Partite di prova"})


class DatiPersonaliTest(Base):
    def test_nessun_dato_personale_nelle_risposte_pubbliche(self):
        mario_rossi = crea_utente("mario.rossi", "Spettro")
        mario_rossi.first_name, mario_rossi.last_name, mario_rossi.phone_number = "Mario", "Rossi", "+393331234567"
        mario_rossi.save()
        c = APIClient(REMOTE_ADDR="192.0.2.77")
        c.force_authenticate(mario_rossi)
        self.gioca(500, c)
        ObiettivoComunita.objects.create(
            evento=self.evento, titolo="Cesto", soglia=10, inizio=timezone.now() - timedelta(days=1), fine=timezone.now() + timedelta(days=1), premio="Drink"
        )
        risposte = [
            APIClient().get(reverse("giochi-classifica", args=["prova"])),
            APIClient().get(reverse("giochi-classifica", args=["prova"]), {"periodo": "settimana"}),
            c.get(reverse("giochi-classifica", args=["prova"])),  # anche con la propria posizione
            APIClient().get(reverse("giochi-obiettivi")),
            APIClient().get(reverse("giochi-elenco")),
        ]
        vietati = ["mario.rossi", "esempio.it", "@", "Rossi", "Mario", "Cognomesegreto", "+39333", "192.0.2.77", "email", "first_name", "last_name", "username"]
        for r in risposte:
            self.assertEqual(r.status_code, 200)
            testo = json.dumps(r.json())
            for parola in vietati:
                self.assertNotIn(parola, testo, f"{parola!r} in {r.request['PATH_INFO']}")
        self.assertIn("Spettro", json.dumps(risposte[0].json()))
        voce = risposte[0].json()["voci"][0]
        self.assertEqual(set(voce), {"posizione", "nickname", "punteggio"})


class NicknameTest(Base):
    def test_imposta_e_leggi(self):
        c = APIClient()
        c.force_authenticate(crea_utente("nuovo"))
        self.assertIsNone(c.get(reverse("giochi-profilo")).json()["nickname"])
        r = c.put(reverse("giochi-profilo"), {"nickname": "  Lanterna   Viola "}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["nickname"], "Lanterna Viola")

    def test_nickname_unico_senza_maiuscole(self):
        c = APIClient()
        c.force_authenticate(crea_utente("nuovo"))
        r = c.put(reverse("giochi-profilo"), {"nickname": "zucchino"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_nickname_rifiutati(self):
        u = crea_utente("carla")
        self.assertIsNotNone(errore_nickname("ab", u))
        self.assertIsNotNone(errore_nickname("<script>", u))
        self.assertIsNotNone(errore_nickname("carla99", u))  # la parte locale dell'email
        self.assertIsNotNone(errore_nickname("Admin", u))
        self.assertIsNotNone(errore_nickname("Str0nz0", u))
        self.assertIsNotNone(errore_nickname("CAZZZZO", u))
        self.assertIsNone(errore_nickname("Negroni Rosso", u))
        self.assertIsNone(errore_nickname("Zucca_42", u))


class CreaGiochiTest(APITestCase):
    def comando(self, *argomenti):
        from io import StringIO

        from django.core.management import call_command

        call_command("crea_giochi", *argomenti, stdout=StringIO())

    def test_crea_i_due_giochi_senza_sovrascrivere(self):
        evento = crea_evento()
        self.comando()
        Gioco.objects.filter(slug="zucco").update(punteggio_max=5)
        self.comando()
        self.assertEqual(Gioco.objects.get(evento=evento, slug="zucco").punteggio_max, 5)
        self.assertFalse(Gioco.objects.get(evento=evento, slug="escape-room").attivo)
        self.assertEqual(Gioco.objects.count(), 2)
        for g in Gioco.objects.all():
            g.full_clean()

    def test_un_evento_alla_volta(self):
        vecchio = crea_evento("Halloween 2026")
        self.comando()
        nuovo = crea_evento("Halloween 2027", in_vetrina=False)
        self.comando("--evento", str(nuovo.pk))
        self.comando("--evento", str(nuovo.pk))  # idempotente anche nell'altro evento
        self.assertEqual(sorted(Gioco.objects.filter(evento=vecchio).values_list("slug", flat=True)), ["escape-room", "zucco"])
        self.assertEqual(sorted(Gioco.objects.filter(evento=nuovo).values_list("slug", flat=True)), ["escape-room", "zucco"])

    def test_errore_chiaro_senza_evento(self):
        from django.core.management.base import CommandError

        with self.assertRaisesMessage(CommandError, "Nessun evento in vetrina"):
            self.comando()
        with self.assertRaisesMessage(CommandError, "Nessun evento con id 999"):
            self.comando("--evento", "999")
        self.assertFalse(Gioco.objects.exists())


class AdminTest(Base):
    def test_le_pagine_admin_si_aprono(self):
        self.gioca(100)
        capo = User.objects.create_superuser(username="capo", email="capo@esempio.it", password="x-sicura-123")
        self.client.force_login(capo)
        for modello in ["gioco", "partita", "punteggiomigliore", "profilogiocatore", "obiettivocomunita", "versamento"]:
            r = self.client.get(reverse(f"admin:giochi_{modello}_changelist"))
            self.assertEqual(r.status_code, 200, modello)
        p = Partita.objects.first()
        self.assertEqual(self.client.get(reverse("admin:giochi_partita_change", args=[p.pk])).status_code, 200)
        self.assertEqual(self.client.get(reverse("admin:giochi_obiettivocomunita_add")).status_code, 200)
