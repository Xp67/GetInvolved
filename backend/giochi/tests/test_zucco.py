"""La fuga di Zucco: controlli dei dati e rigioco della partita sul server con sim.js.

Le partite sono vere: le gioca un piccolo bot con le stesse regole copiate nel backend
(tests/js/partita_zucco.mjs), poi alcune vengono truccate. Servono Node e le regole in
verificatori/zucco/regole/; senza Node i test che rigiocano davvero vengono saltati.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from django.test import override_settings
from django.urls import reverse
from rest_framework.test import APIClient

from giochi import verificatori
from giochi.management.commands.crea_giochi import GIOCHI as GIOCHI_INIZIALI
from giochi.models import Partita, PunteggioMigliore

from .test_api import Base

NODE = shutil.which("node")
GENERATORE = Path(__file__).resolve().parent / "js" / "partita_zucco.mjs"
CARTELLA_ZUCCO = verificatori.CARTELLA_ZUCCO
SEME = 42  # con un salto ogni 40 tick: 1396 tick, 928 punti, 30 caramelle e una luna piena
serve_node = unittest.skipUnless(NODE, "Node non installato")


def partita_vera(seme=SEME, ritmo=40):
    """Il risultato di una partita giocata davvero, come lo manda il browser (risultato(s) di sim.js)."""
    uscita = subprocess.run([NODE, str(GENERATORE), str(seme), str(ritmo)], capture_output=True, check=True, timeout=30)
    return json.loads(uscita.stdout)


class ZuccoBase(Base):
    def setUp(self):
        super().setUp()
        self.gioco.verificatore = "zucco"
        self.gioco.versione_regole = "6"
        self.gioco.durata_min_s = 3
        self.gioco.save()

    def avvia_con_seme(self, seme=SEME, secondi=60):
        """Apre una partita e le dà un seme noto, come se l'avesse scelto il server."""
        dati = self.avvia()
        Partita.objects.filter(pk=dati["partita"]).update(seme=seme)
        dati["seme"] = seme
        self.invecchia(dati, secondi)
        return dati

    def manda(self, dati, r, **cambi):
        """Invia il risultato `r` (i dati della partita) con eventuali campi truccati in entrambi i posti."""
        r = {**r, **cambi}
        return self.invia(
            dati, punteggio=r["punteggio"], caramelle=r.get("caramelle", 0), durata=r["tick"] / 60, dati=r
        )

    def partita(self, dati):
        return Partita.objects.get(pk=dati["partita"])


@serve_node
class RigiocoTest(ZuccoBase):
    def test_partita_vera_verificata(self):
        r = partita_vera()
        self.assertGreater(r["caramelle"], 0)
        self.assertGreater(len(r["input"]), 0)
        dati = self.avvia_con_seme()
        risposta = self.manda(dati, r)
        self.assertEqual(risposta.status_code, 200, risposta.content)
        corpo = risposta.json()
        self.assertTrue(corpo["verificata"])
        self.assertEqual((corpo["punteggio"], corpo["caramelle_nel_cesto"]), (r["punteggio"], r["caramelle"]))
        p = self.partita(dati)
        self.assertEqual((p.stato, p.verificata, p.punteggio, p.caramelle), (Partita.VALIDA, True, r["punteggio"], r["caramelle"]))
        self.assertEqual(PunteggioMigliore.objects.get(utente=self.utente).punteggio, r["punteggio"])

    def test_partita_senza_comandi_verificata(self):
        r = partita_vera(ritmo=0)
        self.assertEqual(r["input"], [])
        risposta = self.manda(self.avvia_con_seme(), r)
        self.assertEqual(risposta.status_code, 200, risposta.content)
        self.assertTrue(risposta.json()["verificata"])

    def test_altro_seme_altra_partita(self):
        """Gli input di una partita giocata con un altro seme non tornano con il seme del server."""
        r = partita_vera(seme=1234)
        dati = self.avvia_con_seme(SEME)
        risposta = self.manda(dati, r, seed=SEME)
        self.assertEqual(risposta.status_code, 422)
        self.assertEqual(risposta.json()["codice"], "rigioco")

    def rifiutata(self, r, **cambi):
        dati = self.avvia_con_seme()
        risposta = self.manda(dati, r, **cambi)
        self.assertEqual(risposta.status_code, 422, risposta.content)
        self.assertEqual(risposta.json()["codice"], "rigioco")
        p = self.partita(dati)
        self.assertEqual(p.stato, Partita.RIFIUTATA)
        self.assertTrue(p.motivo.startswith("rigioco:"), p.motivo)
        self.assertFalse(PunteggioMigliore.objects.filter(utente=self.utente).exists())
        return p

    def test_punteggio_alterato_rifiutato(self):
        r = partita_vera()
        p = self.rifiutata(r, punteggio=r["punteggio"] + 1)
        self.assertIn(f"punteggio {r['punteggio']} invece di {r['punteggio'] + 1}", p.motivo)

    def test_caramelle_alterate_rifiutate(self):
        r = partita_vera()
        self.rifiutata(r, caramelle=r["caramelle"] + 5)

    def test_tick_alterato_rifiutato(self):
        r = partita_vera()
        self.rifiutata(r, tick=r["tick"] + 60)

    def test_comandi_tolti_rifiutati(self):
        """Senza metà dei salti è un'altra partita (togliere un comando che non cambia nulla, invece, non è un imbroglio)."""
        r = partita_vera()
        self.rifiutata(r, input=r["input"][: len(r["input"]) // 2])

    def test_comando_dopo_la_fine_rifiutato(self):
        """Un comando che la partita non arriva mai a usare: non tutti gli input inviati tornano."""
        r = partita_vera()
        self.rifiutata(r, input=r["input"] + [[r["tick"], 1]])

    def test_vittoria_inventata_rifiutata(self):
        r = partita_vera()
        self.rifiutata(r, vinta=True)

    def test_versione_vecchia_rifiutata(self):
        r = partita_vera()
        dati = self.avvia_con_seme()
        risposta = self.manda(dati, r, versione=5)
        self.assertEqual(risposta.json()["codice"], "versione")

    def test_regole_del_server_di_unaltra_versione(self):
        """Il gioco è a una versione che la copia di sim.js non conosce: colpa del server, la partita resta valida."""
        self.gioco.versione_regole = "7"
        self.gioco.save()
        r = partita_vera()
        dati = self.avvia_con_seme()
        with self.assertLogs("giochi.verificatori", "ERROR") as log:
            risposta = self.manda(dati, r, versione=7)
        self.assertEqual(risposta.status_code, 200, risposta.content)
        self.assertFalse(risposta.json()["verificata"])
        self.assertIn("aggiorna verificatori/zucco", log.output[0])

    def test_timeout_vero(self):
        r = partita_vera()
        dati = self.avvia_con_seme()
        with override_settings(GIOCHI={"RIGIOCO_TIMEOUT_S": 0.001}), self.assertLogs("giochi.verificatori", "WARNING") as log:
            risposta = self.manda(dati, r)
        self.assertEqual(risposta.status_code, 200, risposta.content)
        self.assertFalse(risposta.json()["verificata"])
        self.assertEqual(self.partita(dati).stato, Partita.VALIDA)
        self.assertIn("timeout", log.output[0])

    def test_verifica_obbligatoria_con_node(self):
        r = partita_vera()
        with override_settings(GIOCHI={"VERIFICA_OBBLIGATORIA": ["prova"]}):
            risposta = self.manda(self.avvia_con_seme(), r)
            self.assertEqual(risposta.json()["punteggio_classifica"], r["punteggio"])
            voci = APIClient().get(reverse("giochi-classifica", args=["prova"])).json()["voci"]
        self.assertEqual([v["punteggio"] for v in voci], [r["punteggio"]])


class ServerSenzaRigiocoTest(ZuccoBase):
    """Quando il server non riesce a rigiocare la partita resta valida, non verificata, e c'è un log."""

    r = {
        # Una partita che non serve rigiocare: Node non parte mai.
        "versione": 6, "seed": SEME, "tick": 600, "input": [[10, 1], [22, 2], [300, 3], [320, 4]],
        "punteggio": 100, "caramelle": 4, "prova": False,
    }

    def valida_non_verificata(self, livello="WARNING", **impostazioni):
        dati = self.avvia_con_seme()
        with override_settings(GIOCHI=impostazioni), self.assertLogs("giochi.verificatori", livello) as log:
            risposta = self.manda(dati, self.r)
        self.assertEqual(risposta.status_code, 200, risposta.content)
        self.assertFalse(risposta.json()["verificata"])
        p = self.partita(dati)
        self.assertEqual((p.stato, p.verificata, p.punteggio), (Partita.VALIDA, False, 100))
        return log.output

    def test_node_assente_nel_path(self):
        with mock.patch("giochi.verificatori.shutil.which", return_value=None):
            log = self.valida_non_verificata()
        self.assertIn("Node non trovato", log[0])

    def test_node_che_non_esiste(self):
        log = self.valida_non_verificata(RIGIOCO_NODE=str(CARTELLA_ZUCCO / "non-esiste" / "node"))
        self.assertIn("Node non avviabile", log[0])

    def test_node_in_errore(self):
        uscita = subprocess.CompletedProcess([], 1, stdout=b"", stderr=b"SyntaxError: qualcosa")
        with mock.patch("giochi.verificatori.subprocess.run", return_value=uscita):
            log = self.valida_non_verificata(RIGIOCO_NODE="node")
        self.assertIn("SyntaxError", log[0])

    def test_risposta_illeggibile(self):
        uscita = subprocess.CompletedProcess([], 0, stdout=b"non json", stderr=b"")
        with mock.patch("giochi.verificatori.subprocess.run", return_value=uscita):
            log = self.valida_non_verificata(RIGIOCO_NODE="node")
        self.assertIn("illeggibile", log[0])

    def test_timeout(self):
        with mock.patch("giochi.verificatori.subprocess.run", side_effect=subprocess.TimeoutExpired("node", 5)):
            log = self.valida_non_verificata(RIGIOCO_NODE="node")
        self.assertIn("timeout", log[0])

    def test_node_chiamato_senza_shell_e_con_timeout(self):
        uscita = subprocess.CompletedProcess([], 1, stdout=b"", stderr=b"")
        with mock.patch("giochi.verificatori.subprocess.run", return_value=uscita) as run:
            self.valida_non_verificata(RIGIOCO_NODE="node", RIGIOCO_TIMEOUT_S=2)
        argomenti, opzioni = run.call_args
        self.assertIsInstance(argomenti[0], list)
        self.assertEqual(argomenti[0][-1], str(verificatori.SCRIPT_ZUCCO))
        self.assertIs(opzioni["shell"], False)
        self.assertEqual(opzioni["timeout"], 2)
        self.assertNotIn("NODE_OPTIONS", opzioni["env"])
        self.assertEqual(json.loads(opzioni["input"]), {"seme": SEME, "input": self.r["input"], "versione": 6})

    def test_rigioco_spento(self):
        dati = self.avvia_con_seme()
        with override_settings(GIOCHI={"RIGIOCO_ATTIVO": False}), mock.patch("giochi.verificatori.subprocess.run") as run:
            risposta = self.manda(dati, self.r)
        self.assertEqual(risposta.status_code, 200, risposta.content)
        self.assertFalse(risposta.json()["verificata"])
        run.assert_not_called()

    def test_verifica_obbligatoria_tiene_fuori_dalla_classifica(self):
        """Valida, conta per gli obiettivi, ma in classifica entra solo dopo il rigioco."""
        with mock.patch("giochi.verificatori.shutil.which", return_value=None):
            log = self.valida_non_verificata(VERIFICA_OBBLIGATORIA=["prova"])
        self.assertTrue(log)
        with override_settings(GIOCHI={"VERIFICA_OBBLIGATORIA": ["prova"]}):
            classifica = APIClient().get(reverse("giochi-classifica", args=["prova"])).json()
            settimana = APIClient().get(reverse("giochi-classifica", args=["prova"]), {"periodo": "settimana"}).json()
        self.assertEqual((classifica["voci"], settimana["voci"]), ([], []))
        self.assertFalse(PunteggioMigliore.objects.exists())

    def test_verifica_obbligatoria_risposta(self):
        dati = self.avvia_con_seme()
        with override_settings(GIOCHI={"VERIFICA_OBBLIGATORIA": ["prova"], "RIGIOCO_ATTIVO": False}):
            corpo = self.manda(dati, self.r).json()
        self.assertEqual((corpo["stato"], corpo["verificata"], corpo["punteggio_classifica"]), ("valida", False, None))


class ControlliZuccoTest(ZuccoBase):
    """Controlli prima del rigioco: non chiamano Node."""

    def setUp(self):
        super().setUp()
        spia = mock.patch("giochi.verificatori.subprocess.run", side_effect=AssertionError("Node non va chiamato"))
        self.run = spia.start()
        self.addCleanup(spia.stop)

    def dati_zucco(self, seme, **altro):
        return {"versione": 6, "seed": seme, "tick": 600, "input": [[10, 1], [300, 3]], "punteggio": 100, "caramelle": 4, "prova": False, **altro}

    def codice(self, secondi=15, **altro):
        dati = self.avvia()
        self.invecchia(dati, secondi)
        r = self.invia(dati, punteggio=100, caramelle=4, dati=self.dati_zucco(dati["seme"], **altro))
        return r.json().get("codice")

    def test_seme_diverso(self):
        dati = self.avvia()
        self.invecchia(dati, 15)
        r = self.invia(dati, punteggio=100, caramelle=4, dati=self.dati_zucco(dati["seme"] + 1))
        self.assertEqual(r.json()["codice"], "seme")

    def test_tick_oltre_il_tempo_passato(self):
        self.assertEqual(self.codice(tick=60 * 120), "durata")

    def test_versione_vecchia(self):
        self.assertEqual(self.codice(versione=5), "versione")

    def test_versione_come_testo(self):
        self.assertEqual(self.codice(versione="6"), "versione")

    def test_partita_di_prova(self):
        self.assertEqual(self.codice(prova=True), "prova")

    def test_comandi_non_validi(self):
        for entrate in ([[10, "salto"]], [[10, True]], [[10, 9]], [[10.5, 1]], [[300, 1], [10, 2]], [[700, 1]], [[1, 2, 3]], "niente"):
            with self.subTest(entrate=entrate):
                self.assertEqual(self.codice(input=entrate), "forma")

    def test_input_enorme(self):
        """Oltre RIGIOCO_MAX_BYTE la partita non si rigioca e viene rifiutata, senza avviare Node."""
        entrate = [[i, 1 + i % 4] for i in range(600)]
        with override_settings(GIOCHI={"RIGIOCO_MAX_BYTE": 1000}):
            self.assertEqual(self.codice(input=entrate), "forma")
        self.run.assert_not_called()

    def test_input_oltre_i_dati_ammessi(self):
        """Il limite generale di `dati` (256 KB) ferma prima anche un input enorme."""
        entrate = [[i, 1 + i % 4] for i in range(40_000)]
        dati = self.avvia()
        self.invecchia(dati, 15)
        r = self.invia(dati, punteggio=100, caramelle=4, dati=self.dati_zucco(dati["seme"], tick=40_000, input=entrate))
        self.assertEqual(r.status_code, 400)

    def test_troppi_comandi(self):
        entrate = [[0, 1]] * (verificatori.MAX_INPUT_ZUCCO + 1)
        with override_settings(GIOCHI={"DATI_MAX_BYTE": 10 * 1024 * 1024}):
            self.assertEqual(self.codice(input=entrate), "forma")


@serve_node
class RegoleCopiateTest(unittest.TestCase):
    def test_copia_integra_e_versione_uguale_a_crea_giochi(self):
        uscita = subprocess.run(
            [NODE, str(CARTELLA_ZUCCO / "aggiorna.mjs"), "--controlla"], capture_output=True, text=True, timeout=30
        )
        self.assertEqual(uscita.returncode, 0, uscita.stderr)
        origine = json.loads((CARTELLA_ZUCCO / "ORIGINE.json").read_text(encoding="utf-8"))
        zucco = next(g for g in GIOCHI_INIZIALI if g["slug"] == "zucco")
        self.assertEqual(str(origine["versione"]), zucco["versione_regole"])
        self.assertIn("sim.js", origine["file"])

    def test_rigioca_risponde_anche_a_input_rotti(self):
        for testo, errore in ((b"non json", "forma"), (b'{"seme": 1, "input": [], "versione": 5}', "versione")):
            with self.subTest(testo=testo):
                uscita = subprocess.run([NODE, str(verificatori.SCRIPT_ZUCCO)], input=testo, capture_output=True, timeout=30)
                self.assertEqual(uscita.returncode, 0)
                self.assertEqual(json.loads(uscita.stdout)["errore"], errore)
