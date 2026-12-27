from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from amici import servizi
from amici.models import CodiceInvito, RichiestaAmicizia as R
from giochi.models import Gioco, ProfiloGiocatore, PunteggioMigliore

User = get_user_model()


def crea(nome, nickname=None):
    u = User.objects.create_user(username=nome, email=f"{nome}@esempio.it", password="x-sicura-123", first_name=nome.capitalize())
    if nickname:
        ProfiloGiocatore.objects.create(utente=u, nickname=nickname)
    return u


def client_di(utente):
    c = APIClient()
    c.force_authenticate(utente)
    return c


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class Base(APITestCase):
    def setUp(self):
        cache.clear()
        self.anna = crea("anna", "Lanterna Viola")
        self.bruno = crea("bruno", "Zucchino")
        self.carla = crea("carla", "Zucca Matta")
        self.a, self.b, self.c = client_di(self.anna), client_di(self.bruno), client_di(self.carla)

    def manda(self, client, nickname):
        return client.post(reverse("amici-richieste"), {"nickname": nickname}, format="json")

    def riepilogo(self, client):
        r = client.get(reverse("amici-riepilogo"))
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def amici(self, a, b):
        r = self.manda(a, b)
        self.assertEqual(r.status_code, 201, r.content)
        return R.objects.get(pk=r.json()["richiesta"])


class RichiesteTest(Base):
    def test_manda_e_accetta(self):
        r = self.manda(self.a, "zucchino")  # senza distinguere maiuscole
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["esito"], "inviata")
        self.assertEqual(r.json()["persona"], {"nickname": "Zucchino", "avatar": None})
        self.assertEqual([v["nickname"] for v in self.riepilogo(self.a)["inviate"]], ["Zucchino"])
        ricevute = self.riepilogo(self.b)["ricevute"]
        self.assertEqual([v["nickname"] for v in ricevute], ["Lanterna Viola"])

        r = self.b.post(reverse("amici-accetta", args=[ricevute[0]["id"]]))
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([v["nickname"] for v in r.json()["amici"]], ["Lanterna Viola"])
        self.assertEqual(r.json()["ricevute"], [])
        # L'amicizia vale nei due versi.
        self.assertEqual([v["nickname"] for v in self.riepilogo(self.a)["amici"]], ["Zucchino"])
        self.assertEqual(servizi.amici_ids(self.anna), {self.bruno.pk})
        self.assertEqual(servizi.amici_ids(self.bruno), {self.anna.pk})

    def test_rifiuta(self):
        rich = self.amici(self.a, "Zucchino")
        r = self.b.post(reverse("amici-rifiuta", args=[rich.pk]))
        self.assertEqual(r.status_code, 200)
        rich.refresh_from_db()
        self.assertEqual(rich.stato, R.RIFIUTATA)
        self.assertEqual(self.riepilogo(self.a)["inviate"], [])
        self.assertEqual(self.riepilogo(self.a)["amici"], [])
        # Chi è stato rifiutato non può rimandarla subito...
        r = self.manda(self.a, "Zucchino")
        self.assertEqual((r.status_code, r.json()["codice"]), (409, "non_ora"))
        # ...ma dopo GIORNI_DOPO_RIFIUTO sì.
        R.objects.filter(pk=rich.pk).update(risposta_il=timezone.now() - timedelta(days=31))
        self.assertEqual(self.manda(self.a, "Zucchino").status_code, 201)

    def test_chi_ha_rifiutato_puo_chiedere_lui(self):
        rich = self.amici(self.a, "Zucchino")
        self.b.post(reverse("amici-rifiuta", args=[rich.pk]))
        self.assertEqual(self.manda(self.b, "Lanterna Viola").status_code, 201)

    def test_reciproca_diventa_accettazione(self):
        self.amici(self.a, "Zucchino")
        r = self.manda(self.b, "Lanterna Viola")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["esito"], "accettata")
        self.assertEqual(R.objects.filter(stato=R.ACCETTATA).count(), 1)
        self.assertEqual(R.objects.count(), 1)

    def test_niente_doppie(self):
        self.amici(self.a, "Zucchino")
        r = self.manda(self.a, "Zucchino")
        self.assertEqual((r.status_code, r.json()["codice"]), (409, "gia_inviata"))
        self.b.post(reverse("amici-accetta", args=[R.objects.get().pk]))
        for client, nick in ((self.a, "Zucchino"), (self.b, "Lanterna Viola")):
            r = self.manda(client, nick)
            self.assertEqual((r.status_code, r.json()["codice"]), (409, "gia_amici"))

    def test_non_a_se_stessi(self):
        r = self.manda(self.a, "Lanterna Viola")
        self.assertEqual((r.status_code, r.json()["codice"]), (400, "a_te_stesso"))

    def test_nickname_inesistente_o_escluso(self):
        self.assertEqual(self.manda(self.a, "Nessuno Qui").status_code, 404)
        ProfiloGiocatore.objects.filter(utente=self.bruno).update(escluso_classifiche=True)
        self.assertEqual(self.manda(self.a, "Zucchino").status_code, 404)
        self.assertEqual(self.manda(self.a, "").status_code, 400)

    def test_serve_il_nickname(self):
        senza = client_di(crea("dario"))
        r = self.manda(senza, "Zucchino")
        self.assertEqual((r.status_code, r.json()["codice"]), (409, "nickname_mancante"))
        dati = self.riepilogo(senza)
        self.assertEqual((dati["nickname"], dati["invito"]), (None, None))

    def test_annulla(self):
        rich = self.amici(self.a, "Zucchino")
        # Solo chi l'ha mandata può annullarla.
        self.assertEqual(self.b.delete(reverse("amici-richiesta", args=[rich.pk])).status_code, 404)
        r = self.a.delete(reverse("amici-richiesta", args=[rich.pk]))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["inviate"], [])
        self.assertEqual(self.riepilogo(self.b)["ricevute"], [])
        rich.refresh_from_db()
        self.assertEqual(rich.stato, R.ANNULLATA)
        # Dopo l'annullamento si può rimandare.
        self.assertEqual(self.manda(self.a, "Zucchino").status_code, 201)

    def test_togli_amico(self):
        rich = self.amici(self.a, "Zucchino")
        self.b.post(reverse("amici-accetta", args=[rich.pk]))
        # Uno estraneo non può toglierla.
        self.assertEqual(self.c.delete(reverse("amici-amicizia", args=[rich.pk])).status_code, 404)
        r = self.b.delete(reverse("amici-amicizia", args=[rich.pk]))  # anche chi l'aveva ricevuta
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["amici"], [])
        self.assertEqual(self.riepilogo(self.a)["amici"], [])
        self.assertEqual(servizi.amici_ids(self.anna), set())
        # E poi si può tornare amici.
        self.assertEqual(self.manda(self.a, "Zucchino").status_code, 201)

    def test_permessi(self):
        rich = self.amici(self.a, "Zucchino")
        # Chi l'ha mandata non può accettarla da sé, un estraneo nemmeno.
        self.assertEqual(self.a.post(reverse("amici-accetta", args=[rich.pk])).status_code, 404)
        self.assertEqual(self.c.post(reverse("amici-accetta", args=[rich.pk])).status_code, 404)
        self.assertEqual(self.c.post(reverse("amici-rifiuta", args=[rich.pk])).status_code, 404)
        anonimo = APIClient()
        for r in (
            anonimo.get(reverse("amici-riepilogo")),
            anonimo.get(reverse("amici-cerca"), {"q": "Zucchino"}),
            anonimo.post(reverse("amici-richieste"), {"nickname": "Zucchino"}),
            anonimo.post(reverse("amici-accetta", args=[rich.pk])),
            anonimo.delete(reverse("amici-amicizia", args=[rich.pk])),
            anonimo.post(reverse("amici-invito-rigenera")),
        ):
            self.assertEqual(r.status_code, 401)

    def test_niente_dati_personali(self):
        self.amici(self.a, "Zucchino")
        testo = self.b.get(reverse("amici-riepilogo")).content.decode() + self.a.get(reverse("amici-cerca"), {"q": "zuc"}).content.decode()
        for segreto in ("anna@esempio.it", "bruno@esempio.it", "Anna", "Bruno", '"username"', '"email"'):
            self.assertNotIn(segreto, testo)


@override_settings(AMICI={"RICHIESTE_MAX_GIORNO": 2, "RICHIESTE_IN_ATTESA_MAX": 50, "AMICI_MAX": 2})
class LimitiTest(Base):
    def test_richieste_al_giorno(self):
        crea("dario", "Dario Notte")
        self.assertEqual(self.manda(self.a, "Zucchino").status_code, 201)
        self.a.delete(reverse("amici-richiesta", args=[R.objects.get(a=self.bruno).pk]))  # annullare non azzera il conto
        self.assertEqual(self.manda(self.a, "Zucca Matta").status_code, 201)
        r = self.manda(self.a, "Dario Notte")
        self.assertEqual((r.status_code, r.json()["codice"]), (429, "troppe_richieste"))
        R.objects.update(creata_il=timezone.now() - timedelta(days=2))
        self.assertEqual(self.manda(self.a, "Dario Notte").status_code, 201)

    def test_amici_massimi(self):
        dario = crea("dario", "Dario Notte")
        for nick in ("Zucchino", "Zucca Matta"):
            R.objects.create(da=self.anna, a=User.objects.get(profilo_giochi__nickname=nick), stato=R.ACCETTATA)
        r = client_di(dario).post(reverse("amici-richieste"), {"nickname": "Lanterna Viola"}, format="json")
        self.assertEqual((r.status_code, r.json()["codice"]), (409, "troppi_amici"))

    @override_settings(AMICI={"RICHIESTE_MAX_GIORNO": 50, "RICHIESTE_IN_ATTESA_MAX": 1})
    def test_in_attesa_massime(self):
        self.assertEqual(self.manda(self.a, "Zucchino").status_code, 201)
        r = self.manda(self.a, "Zucca Matta")
        self.assertEqual((r.status_code, r.json()["codice"]), (429, "troppe_in_attesa"))

    @override_settings(AMICI={"LIMITI": {"cerca_utente": "2/min"}})
    def test_limite_ricerca(self):
        for _ in range(2):
            self.assertEqual(self.a.get(reverse("amici-cerca"), {"q": "zuc"}).status_code, 200)
        self.assertEqual(self.a.get(reverse("amici-cerca"), {"q": "zuc"}).status_code, 429)


class RicercaTest(Base):
    def cerca(self, q, client=None):
        r = (client or self.a).get(reverse("amici-cerca"), {"q": q})
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_prefisso_da_tre_caratteri(self):
        self.assertEqual({v["nickname"] for v in self.cerca("zuc")}, {"Zucchino", "Zucca Matta"})
        self.assertEqual(self.cerca("zu"), [])  # sotto 3 caratteri solo il nickname esatto
        self.assertEqual(self.cerca(""), [])
        self.assertEqual(self.cerca("matta"), [])  # niente ricerca nel mezzo

    def test_esatto_anche_corto(self):
        crea("eva", "Ev")  # nickname di 2 caratteri non si possono più scegliere, ma la ricerca esatta regge
        ProfiloGiocatore.objects.filter(nickname="Ev").update(nickname_normalizzato="ev")
        self.assertEqual([v["nickname"] for v in self.cerca("EV")], ["Ev"])

    def test_esatto_prima(self):
        crea("fabio", "Zucchinone")
        self.assertEqual(self.cerca("zucchino")[0]["nickname"], "Zucchino")

    def test_mai_se_stessi_ne_esclusi_ne_senza_nickname(self):
        crea("gino")  # senza nickname: non è cercabile
        ProfiloGiocatore.objects.filter(utente=self.carla).update(escluso_classifiche=True)
        self.assertEqual([v["nickname"] for v in self.cerca("zuc")], ["Zucchino"])
        self.assertEqual(self.cerca("lanterna"), [])

    def test_relazione(self):
        self.amici(self.a, "Zucchino")
        self.assertEqual({v["nickname"]: v["relazione"] for v in self.cerca("zuc")}, {"Zucchino": "inviata", "Zucca Matta": "nessuna"})
        self.assertEqual(self.cerca("lanterna", self.b), [{"nickname": "Lanterna Viola", "avatar": None, "relazione": "ricevuta"}])
        self.b.post(reverse("amici-accetta", args=[R.objects.get().pk]))
        self.assertEqual(self.cerca("zucchino")[0]["relazione"], "amico")

    @override_settings(AMICI={"RICERCA_MAX": 3})
    def test_risultati_limitati(self):
        for i in range(6):
            crea(f"z{i}", f"Zuccone {i}")
        self.assertEqual(len(self.cerca("zuc")), 3)


class InvitoTest(Base):
    def codice(self, client):
        return self.riepilogo(client)["invito"]["codice"]

    def test_link_e_amicizia_con_un_clic(self):
        codice = self.codice(self.a)
        self.assertEqual(len(codice), 10)
        self.assertEqual(self.codice(self.a), codice)  # sempre lo stesso
        # Pubblico: chi lo apre vede di chi è.
        r = APIClient().get(reverse("amici-invito", args=[codice]))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["persona"], {"nickname": "Lanterna Viola", "avatar": None})
        self.assertIsNone(r.json()["relazione"])
        self.assertEqual(self.b.get(reverse("amici-invito", args=[codice])).json()["relazione"], "nessuna")
        # Da sloggato non si usa.
        self.assertEqual(APIClient().post(reverse("amici-invito", args=[codice])).status_code, 401)
        r = self.b.post(reverse("amici-invito", args=[codice]))
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json(), {"esito": "amici", "persona": {"nickname": "Lanterna Viola", "avatar": None}})
        self.assertEqual(servizi.amici_ids(self.anna), {self.bruno.pk})
        self.assertEqual(R.objects.get().via, R.VIA_INVITO)
        # Riaperto: già amici, niente doppioni.
        self.assertEqual(self.b.post(reverse("amici-invito", args=[codice])).json()["esito"], "gia_amici")
        self.assertEqual(R.objects.count(), 1)

    def test_invito_accetta_la_richiesta_in_attesa(self):
        self.amici(self.b, "Lanterna Viola")
        self.assertEqual(self.b.post(reverse("amici-invito", args=[self.codice(self.a)])).json()["esito"], "amici")
        self.assertEqual(R.objects.filter(stato=R.ACCETTATA).count(), 1)
        self.amici(self.a, "Zucca Matta")  # e nell'altro verso
        self.assertEqual(self.c.post(reverse("amici-invito", args=[self.codice(self.a)])).json()["esito"], "amici")
        self.assertEqual(R.objects.filter(stato=R.ACCETTATA).count(), 2)

    def test_proprio_link(self):
        r = self.a.post(reverse("amici-invito", args=[self.codice(self.a)]))
        self.assertEqual((r.status_code, r.json()["codice"]), (400, "a_te_stesso"))

    def test_codice_sbagliato_o_rigenerato(self):
        self.assertEqual(APIClient().get(reverse("amici-invito", args=["inventato"])).status_code, 404)
        vecchio = self.codice(self.a)
        r = self.a.post(reverse("amici-invito-rigenera"))
        self.assertEqual(r.status_code, 200)
        self.assertNotEqual(r.json()["codice"], vecchio)
        self.assertEqual(self.b.post(reverse("amici-invito", args=[vecchio])).status_code, 404)
        self.assertEqual(self.b.post(reverse("amici-invito", args=[r.json()["codice"]])).status_code, 200)

    def test_serve_il_nickname_a_chi_lo_apre(self):
        senza = client_di(crea("dario"))
        codice = self.codice(self.a)
        self.assertFalse(senza.get(reverse("amici-invito", args=[codice])).json()["nickname_mio"])
        r = senza.post(reverse("amici-invito", args=[codice]))
        self.assertEqual((r.status_code, r.json()["codice"]), (409, "nickname_mancante"))

    def test_link_di_un_escluso(self):
        codice = self.codice(self.a)
        ProfiloGiocatore.objects.filter(utente=self.anna).update(escluso_classifiche=True)
        self.assertEqual(APIClient().get(reverse("amici-invito", args=[codice])).status_code, 404)
        self.assertEqual(CodiceInvito.objects.count(), 1)


class ClassificaAmiciTest(Base):
    def setUp(self):
        super().setUp()
        from giochi.tests.test_api import crea_evento

        self.gioco = Gioco.objects.create(evento=crea_evento(), slug="prova", nome="Prova")
        adesso = timezone.now()
        self.dario = crea("dario", "Dario Notte")
        for i, (u, punti) in enumerate(((self.anna, 50), (self.bruno, 300), (self.carla, 200), (self.dario, 900))):
            PunteggioMigliore.objects.create(gioco=self.gioco, utente=u, punteggio=punti, ottenuto_il=adesso + timedelta(seconds=i))
        rich = self.amici(self.a, "Zucchino")
        self.b.post(reverse("amici-accetta", args=[rich.pk]))
        self.amici(self.a, "Zucca Matta")  # in attesa: non conta

    def classifica(self, client, **params):
        return client.get(reverse("giochi-classifica", args=["prova"]), {"ambito": "amici", **params})

    def test_solo_io_e_i_miei_amici(self):
        r = self.classifica(self.a)
        self.assertEqual(r.status_code, 200, r.content)
        d = r.json()
        self.assertEqual(d["ambito"], "amici")
        self.assertEqual([(v["posizione"], v["nickname"]) for v in d["voci"]], [(1, "Zucchino"), (2, "Lanterna Viola")])
        self.assertEqual(d["partecipanti"], 2)
        self.assertEqual(d["tua"], {"posizione": 2, "nickname": "Lanterna Viola", "punteggio": 50})
        # Per Bruno è lo stesso giro: lui e Anna.
        self.assertEqual([v["nickname"] for v in self.classifica(self.b).json()["voci"]], ["Zucchino", "Lanterna Viola"])
        # Carla (richiesta in attesa) vede solo se stessa.
        self.assertEqual([v["nickname"] for v in self.classifica(self.c).json()["voci"]], ["Zucca Matta"])

    def test_tua_fuori_pagina(self):
        d = self.classifica(self.a, n=1).json()
        self.assertEqual([v["nickname"] for v in d["voci"]], ["Zucchino"])
        self.assertTrue(d["altri"])
        self.assertEqual(d["tua"]["posizione"], 2)

    def test_serve_l_accesso(self):
        r = APIClient().get(reverse("giochi-classifica", args=["prova"]), {"ambito": "amici"})
        self.assertEqual((r.status_code, r.json()["codice"]), (401, "accesso"))
        self.assertEqual(APIClient().get(reverse("giochi-classifica", args=["prova"]), {"ambito": "boh"}).status_code, 400)

    def test_generale_paginata(self):
        anonimo = APIClient()
        d = anonimo.get(reverse("giochi-classifica", args=["prova"]), {"n": 2, "offset": 1}).json()
        self.assertEqual([(v["posizione"], v["nickname"]) for v in d["voci"]], [(2, "Zucchino"), (3, "Zucca Matta")])
        self.assertEqual((d["offset"], d["n"], d["partecipanti"], d["altri"], d["ambito"]), (1, 2, 4, True, "generale"))
        d = anonimo.get(reverse("giochi-classifica", args=["prova"]), {"n": 2, "offset": 2}).json()
        self.assertFalse(d["altri"])
        self.assertEqual(anonimo.get(reverse("giochi-classifica", args=["prova"]), {"offset": "x"}).json()["offset"], 0)
        # La propria posizione c'è anche quando non è nella pagina.
        d = self.a.get(reverse("giochi-classifica", args=["prova"]), {"n": 2}).json()
        self.assertEqual(d["tua"]["posizione"], 4)
        d = self.a.get(reverse("giochi-classifica", args=["prova"]), {"n": 2, "offset": 2}).json()
        self.assertEqual(d["voci"][-1]["nickname"], "Lanterna Viola")
        self.assertEqual(d["tua"]["posizione"], 4)

    def test_settimana_resta(self):
        r = self.classifica(self.a, periodo="settimana")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["voci"], [])
