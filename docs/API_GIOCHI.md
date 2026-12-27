# API dei giochi: classifiche e obiettivo di comunità

App Django `backend/giochi/`. Serve i giochi da browser di busthorror.com (La fuga di Zucco, l'escape room e quelli che verranno) con:

- partite aperte dal server, con un **token firmato, a scadenza e valido una volta sola**;
- **controlli lato server** sul risultato: durata minima, punteggio e caramelle dentro i limiti del gioco, limiti di richieste e di partite per utente e per IP, controllo specifico del gioco;
- **classifica per gioco** (di sempre; la settimanale resta nelle API ma il sito non la usa), **generale o fra amici** (`docs/AMICI.md`), paginata, con solo il **nickname** scelto dall'utente;
- **obiettivi di comunità** (il cesto delle caramelle, le partite giocate…) con traguardi intermedi.

Specifiche: `14_Giochi_e_Community/README.md` del progetto Halloween 2027.

## I giochi sono dell'evento

Il sito è di un evento alla volta, e i giochi seguono l'evento: ogni `Gioco` ha il suo `evento` e lo slug è unico **dentro l'evento** (ogni festa ha il suo `zucco`). Partite, punteggi, versamenti e quindi classifiche (generale e amici) sono del gioco, cioè dell'evento; anche gli obiettivi di comunità hanno l'evento, e un obiettivo senza gioco conta **tutti i giochi del suo evento**. Un evento nuovo parte con giochi nuovi, classifiche vuote e cesto vuoto; quelli vecchi tengono la loro storia. Il profilo (nickname) resta dell'utente, uguale in tutti gli eventi.

- Le API pubbliche lavorano nell'**evento in vetrina** (`vetrina.services.showcase_event`: pubblicato o concluso). Senza evento in vetrina elenco e obiettivi sono liste vuote, classifica e avvio partita danno `404 nessun_evento`.
- Lo **staff** (`is_staff_member`) può aggiungere `?evento=<id>` alle letture (elenco, evento, classifica, obiettivi) per vedere un altro evento, per esempio nelle anteprime del pannello. Per gli altri il parametro non conta. Le partite si aprono solo nell'evento in vetrina.
- Una partita aperta resta del suo gioco: se la vetrina cambia mentre si gioca, il risultato va comunque nella classifica dell'evento in cui è iniziata.
- I giochi si aggiungono all'evento dal pannello (Gestione evento, sezione **Giochi**, permesso `games.manage`) o con `crea_giochi`. Il catalogo è `GIOCHI` di `giochi/management/commands/crea_giochi.py` (configurazione iniziale) più `giochi/catalogo.py` (descrizioni, giocabile o in arrivo); il sito ha le schede in `client/src/giochi/catalogo.ts` e i file in `client/public/giochi/<slug>/`.
- Migrazione (giochi 0002-0004): i giochi e gli obiettivi creati prima vanno all'evento in vetrina; se non c'è, all'evento più recente (data della festa più recente, poi l'ultimo creato); se non esiste nessun evento restano senza evento e non compaiono sul sito finché un admin non li assegna dall'admin Django.
- I versamenti senza gioco (premi manuali) contano negli obiettivi globali di qualunque evento il cui periodo li comprende: per legarli a un evento solo, dagli un gioco di quell'evento.

## Avvio

```sh
cd backend
python manage.py migrate
python manage.py crea_giochi      # nell'evento in vetrina crea "zucco" e "escape-room" (spento) se mancano
python manage.py crea_giochi --evento 7   # nello stesso modo, in un altro evento
python manage.py test giochi      # con Node nel PATH rigioca anche partite vere di Zucco
node giochi/tests/js/sdk.test.mjs # prova del client JavaScript
node giochi/verificatori/zucco/aggiorna.mjs --controlla  # copia delle regole di Zucco integra
```

Giochi, partite, punteggi, profili, obiettivi e versamenti si gestiscono dall'admin Django (`/admin/`, sezione «Giochi e community»).

## Chi può fare cosa

| Endpoint | Accesso |
|---|---|
| Elenco giochi, classifiche, obiettivi | **Pubblici.** Un JWT valido aggiunge la propria posizione; un JWT scaduto o sbagliato non dà errore, la richiesta vale come anonima |
| Profilo (nickname), avvio partita, invio risultato | **Utente registrato** (JWT di `/api/token/`) |

Per giocare in classifica serve un **nickname**: è l'unico dato dell'utente che le API pubbliche mostrano. Email, nome, username, telefono e IP non escono mai.

## Endpoint

Prefisso: `/api/giochi/`. Tutte le risposte sono JSON. Gli errori hanno la forma `{"codice": "...", "errore": "messaggio in italiano"}` (quelli di validazione di DRF la forma `{"campo": ["messaggio"]}`).

### `GET /api/giochi/`

I giochi attivi dell'evento in vetrina (lista vuota senza evento).

```json
[{"slug": "zucco", "nome": "La fuga di Zucco", "attivo": true, "modalita_classifica": "migliore",
  "punteggio_min": 0, "punteggio_max": 400000, "durata_min_s": 3, "durata_max_s": 1800}]
```

### `GET /api/giochi/evento/`

L'evento di cui il sito mostra giochi e classifiche: `{"evento": {"id": 7, "titolo": "Busthorror", "data": "2027-10-31"}}`, oppure `{"evento": null}` se non c'è un evento in vetrina (la pagina `/giochi` mostra allora uno stato vuoto).

### `GET /api/giochi/profilo/` · `PUT /api/giochi/profilo/`

Legge o sceglie il nickname. Corpo del `PUT`: `{"nickname": "Lanterna Viola"}`.

- da 3 a 16 caratteri (come i nomi di Zucco), lettere, numeri, spazi e `_ . -`;
- unico, senza distinguere maiuscole e accenti;
- rifiutati: parole offensive (filtro semplice, `giochi/nickname.py`), nomi riservati (admin, staff, busthorror…), la parte locale dell'email, nome e cognome dell'utente.

Risposta: `{"nickname": "Lanterna Viola"}` (o `null` se non c'è). Errore: `400` con il motivo.

### `POST /api/giochi/<slug>/partite/` — avvio partita

Corpo vuoto. Risposta `201`:

```json
{"partita": 812, "token": "eyJwIjo4MTIs…", "seme": 2875402211, "scade_il": "2027-10-12T18:31:00Z"}
```

- `token`: firmato con `SECRET_KEY` (`django.core.signing`), legato alla partita, valido per `durata_max_s` del gioco più 60 secondi;
- `seme`: seed a 32 bit scelto dal server; il gioco lo usa per la sua partita (Zucco: opzione `seme` di `avviaGioco`).

| Errore | Quando |
|---|---|
| `401` | Senza accesso |
| `404 nessun_evento` | Nessun evento in vetrina |
| `404 gioco_inesistente` | L'evento in vetrina non ha questo gioco, o è spento |
| `409 nickname_mancante` | L'utente non ha ancora un nickname |
| `429 troppe_partite` | Oltre `partite_max_minuto` o `partite_max_giorno` del gioco (contati sul database), o oltre `PARTITE_MAX_IP_GIORNO` dallo stesso IP |
| `429` | Oltre i limiti di richieste `avvio_utente` / `avvio_ip` |

### `POST /api/giochi/partite/risultato/` — invio del risultato

```json
{"token": "eyJwIjo4MTIs…", "punteggio": 15230, "durata": 96.4, "caramelle": 41,
 "dati": {"versione": 6, "seed": 2875402211, "tick": 5784, "input": [[40, 1], [52, 2]], "punteggio": 15230, "caramelle": 41}}
```

| Campo | |
|---|---|
| `token` | Quello dell'avvio |
| `punteggio` | Intero |
| `durata` | Facoltativo: secondi di gioco secondo il gioco |
| `caramelle` | Facoltativo (0): caramelle che la partita versa nel cesto |
| `dati` | Facoltativo: i dati della partita (al massimo 256 KB), letti dal controllo specifico del gioco e conservati per gli organizzatori |

Controlli, in ordine:

1. firma del token; la partita deve essere dell'utente che invia;
2. **uso singolo**: la partita deve essere ancora aperta. Il token si consuma anche quando il risultato viene rifiutato;
3. **scadenza**, sia nel database sia nella firma;
4. **durata**: il tempo misurato dal server fra avvio e invio, e la `durata` dichiarata, devono essere almeno `durata_min_s`; la `durata` dichiarata non può superare il tempo misurato di oltre 5 secondi;
5. **punteggio** fra `punteggio_min` e `punteggio_max`, **caramelle** al massimo `caramelle_max_partita`;
6. **controllo specifico** del gioco (`Gioco.verificatore`, vedi sotto).

Risposta `200`:

```json
{"partita": 812, "stato": "valida", "punteggio": 15230, "caramelle_nel_cesto": 41,
 "punteggio_classifica": 18900, "record_personale": false, "verificata": false}
```

`punteggio_classifica` è il punteggio dell'utente in classifica (il migliore o la somma, secondo il gioco); è `null` se l'utente non è ancora in classifica perché il gioco vuole solo partite verificate (`VERIFICA_OBBLIGATORIA`). `verificata` è vero solo se il server ha ricalcolato il punteggio da sé: per Zucco, rigiocando la partita. `punteggio` e `caramelle_nel_cesto` sono quelli ricalcolati.

| Errore | Codice |
|---|---|
| `400 token_non_valido` | Token inventato, alterato o di un altro utente |
| `409 token_usato` | Partita già inviata (o già rifiutata, scaduta, annullata) |
| `410 token_scaduto` | Oltre la scadenza |
| `422 durata_breve`, `durata_incoerente` | Durata |
| `422 punteggio_fuori_limiti`, `caramelle_fuori_limiti` | Limiti del gioco |
| `422 versione`, `seme`, `prova`, `incoerente`, `forma`, `durata`, `rigioco` | Controllo di Zucco (`rigioco`: la partita rigiocata dal server non torna) |
| `429` | Oltre i limiti `risultato_utente` / `risultato_ip` |

### `GET /api/giochi/<slug>/classifica/?n=10&offset=0&ambito=generale`

- `n`: posizioni da 1 a 100 (predefinito 10);
- `offset`: posizioni da saltare (predefinito 0): con `n=50&offset=50` arrivano le posizioni da 51 a 100. Valori non numerici valgono 0;
- `ambito`: `generale` (predefinito, tutti) o `amici`: solo l'utente e i suoi amici (richieste accettate, app `amici`), con le posizioni **contate fra loro**. Vuole l'accesso: senza, `401 accesso`. Valori diversi: `400 ambito`;
- `periodo`: `sempre` (predefinito) o `settimana` (da lunedì alle 00:00, ora italiana). **Il sito usa solo `sempre`**: `settimana` resta per compatibilità (SDK, giochi esterni).

```json
{"gioco": "zucco", "periodo": "sempre", "ambito": "generale", "offset": 0, "n": 10,
 "partecipanti": 314, "altri": true,
 "voci": [{"posizione": 1, "nickname": "Lanterna Viola", "punteggio": 201330}],
 "tua": {"posizione": 57, "nickname": "Zucchino", "punteggio": 40210}}
```

- Ogni utente compare una volta: con il suo **miglior** punteggio, o con la **somma** se il gioco ha `modalita_classifica = somma`.
- A pari punti è davanti chi ci è arrivato prima.
- `partecipanti`: quanti sono in questa classifica (con `ambito=amici`, fra te e i tuoi amici). `altri`: ci sono posizioni dopo questa pagina.
- `tua` c'è solo con l'accesso e se l'utente è in classifica, anche fuori dalla pagina chiesta: il sito lo usa per "Vai alla mia posizione" (carica la pagina con `offset` intorno a `tua.posizione`).
- Le partite annullate e gli utenti con `escluso_classifiche` non compaiono.
- `evento`: l'evento della classifica (`id`, `titolo`, `data`). La classifica è quella del gioco nell'evento in vetrina: `404 nessun_evento` senza evento, `404 gioco_inesistente` se l'evento non ha il gioco.

**Sul sito.** `/giochi` mostra per ogni gioco le prime 10 posizioni con le schede **Generale** e **Amici** (la seconda si carica alla prima apertura; da sloggato invita ad accedere) e il link alla **classifica completa** `/giochi/<slug>/classifica` (`?ambito=amici` per la scheda Amici, `client/src/giochi/ClassificaPage.tsx`): 50 posizioni per pagina con "Carica altri", la propria posizione evidenziata, una barra in fondo con "Vai alla mia posizione" e "Carica i precedenti" per risalire. È una pagina e non un dialog: sul telefono è già a tutto schermo, ha un indirizzo da condividere e il tasto Indietro funziona.

### `GET /api/giochi/obiettivi/?gioco=zucco`

Gli obiettivi attivi dell'evento in vetrina (lista vuota senza evento); con `gioco`, quelli del gioco più quelli globali dell'evento.

```json
[{"id": 1, "titolo": "Il cesto della comunità", "descrizione": "", "gioco": null, "metrica": "caramelle",
  "valore": 412345, "soglia": 1000000, "percentuale": 41.23, "raggiunto": false, "premio": null,
  "traguardi": [{"soglia": 250000, "raggiunto": true, "premio": "Gadget all'ingresso"},
                {"soglia": 500000, "raggiunto": false, "premio": null}],
  "inizio": "2027-09-01T00:00:00Z", "fine": "2027-10-31T22:00:00Z", "fase": "in_corso"}]
```

Metriche, contate sulle partite **valide** finite nel periodo dell'obiettivo, del suo gioco se ne ha uno, altrimenti di tutti i giochi del suo evento:

| `metrica` | Valore |
|---|---|
| `caramelle` | Somma di `caramelle × peso_caramella` del gioco, più i **versamenti** nel cesto del periodo |
| `partite` | Numero di partite |
| `punti` | Somma dei punteggi |
| `giocatori` | Utenti diversi |

Il premio (dell'obiettivo o di un traguardo) è `null` finché è nascosto e non raggiunto.

## Modelli

| Modello | Cosa contiene |
|---|---|
| `Gioco` | evento, slug (unico nell'evento), nome, attivo, modalità della classifica, limiti di punteggio, durata (min e max), caramelle per partita e loro peso nel cesto, partite al minuto e al giorno, versione delle regole, verificatore |
| `ProfiloGiocatore` | nickname pubblico (unico), esclusione dalle classifiche |
| `Partita` | gioco, utente, token (id), seme, stato (`aperta`, `valida`, `rifiutata`, `scaduta`, `annullata`), inizio, scadenza, fine, punteggio, caramelle, durate dichiarata e misurata, dati, verificata, motivo, IP |
| `PunteggioMigliore` | il punteggio di classifica di ogni utente per gioco (migliore o somma); si ricalcola dalle partite valide |
| `ObiettivoComunita` | evento, titolo, gioco (vuoto = tutti i giochi dell'evento), metrica, soglia, inizio e fine, premio a testo, premio nascosto |
| `Traguardo` | traguardo intermedio di un obiettivo, con il suo premio |
| `Versamento` | caramelle nel cesto da fonti diverse dalle partite: rompicapi dell'escape room, biglietti, premi manuali |

### Pannello: `/api/giochi/gestione/`

Per la sezione **Giochi** della gestione evento (`admin/src/giochi/`). Permesso `games.manage` (categoria "Giochi"; solo il Super Admin lo ha in partenza, gli altri ruoli lo ricevono dalla gestione dei ruoli).

| Endpoint | |
|---|---|
| `GET catalogo/` | I giochi che il sito sa far giocare: `slug`, `nome`, `descrizione`, `sul_sito` (`giocabile` / `in_arrivo`), `attivo_alla_creazione` |
| `GET eventi/<id>/giochi/` | I giochi dell'evento, con `partite_valide` e `giocatori` |
| `POST eventi/<id>/giochi/` | `{"slug": "zucco"}`: crea il gioco del catalogo nell'evento, con la sua configurazione iniziale. `400 fuori_catalogo`, `409 gia_presente` |
| `PATCH giochi/<id>/` | `attivo` (accendi / spegni) e `nome`; il resto si cambia dall'admin Django. I giochi non si cancellano: portano con sé partite e classifica |
| `GET` / `POST eventi/<id>/obiettivi/` | Gli obiettivi dell'evento (anche spenti, con `valore` attuale) / crea un obiettivo |
| `PATCH` / `DELETE obiettivi/<id>/` | Modifica (con `traguardi` riscrive la lista) / elimina, con i traguardi |

Un obiettivo vuole `titolo`, `metrica`, `soglia`, `inizio`, `fine`, `premio`; facoltativi `descrizione`, `gioco` (id di un gioco dello stesso evento, `null` = tutti), `premio_nascosto`, `attivo`, `ordine`, `traguardi` (`[{"soglia", "premio", "premio_nascosto"}]`, soglie diverse e sotto quella dell'obiettivo).

### Admin

- **Partite:** filtri per gioco, stato e verificata; azioni «Annulla i punteggi selezionati (sospetti)» e «Ripristina»; si può anche cambiare lo stato a mano. In tutti i casi la classifica dell'utente si ricalcola. Le partite non si creano dall'admin.
- **Punteggi migliori:** in sola lettura, con l'azione «Ricalcola dalle partite valide».
- **Profili giocatore:** per cambiare un nickname o escludere un utente dalle classifiche.
- **Obiettivi** con i traguardi in linea e il valore attuale nell'elenco; **versamenti** per aggiungere caramelle al cesto a mano.

## Controlli specifici dei giochi

`giochi/verificatori.py`: una funzione per gioco, scelta in `Gioco.verificatore`.

**`zucco`** prima controlla che `dati` sia il `risultato(s)` di `sim.js` e che torni con la partita: `versione` (intero) uguale a `Gioco.versione_regole`, `seed` uguale al seme dato dal server, `prova` falso, `punteggio` e `caramelle` uguali a quelli inviati, `tick / 60` non oltre il tempo passato, `input` ben formato e in ordine: coppie `[tick, comando]` con `comando` uno dei numeri di `IN` di `costanti.js` (1 salto giù, 2 salto su, 3 scivola giù, 4 scivola su, 5 mazza), al massimo 50.000.

Poi **rigioca la partita** con lo stesso `sim.js` del browser: `rigioca(seme del server, input)`.

| Esito | Partita |
|---|---|
| Punteggio, caramelle, tick ed esito (`vinta`) rigiocati uguali a quelli dichiarati, e tutti gli input usati | `valida`, `verificata: true`. In classifica e nel cesto vanno i valori rigiocati |
| Diversi, o la partita rigiocata non finisce | `rifiutata`, `422 rigioco`, con il dettaglio nel `motivo` (es. «punteggio 928 invece di 929») |
| Input oltre `RIGIOCO_MAX_BYTE` | `rifiutata`, `422 forma`, senza avviare Node |
| Node assente, in errore, oltre `RIGIOCO_TIMEOUT_S`, risposta illeggibile, oppure copia delle regole di un'altra versione | `valida`, `verificata: false`, con un log (`giochi.verificatori`, WARNING o ERROR). Non si rifiuta niente per colpa del server |

Come funziona:

- `giochi/verificatori/zucco/regole/`: copia identica di `sim.js` e dei soli moduli che importa (`boss.js`, `costanti.js`, `punti.js`), dal repo `halloween-2027`, cartella `14_Giochi_e_Community/giochi/zucco/src/`. Versione, commit d'origine e impronte in `ORIGINE.json`. Come ricopiarla: `giochi/verificatori/zucco/AGGIORNA.md`.
- `giochi/verificatori/zucco/rigioca.mjs`: legge `{seme, input, versione}` da stdin, scrive `{ok, versione, punteggio, caramelle, tick, finita, vinta, input_coerente}` su stdout. Nessuna dipendenza npm.
- Il verificatore lo lancia con `subprocess.run`: lista di argomenti senza shell, `--max-old-space-size=128`, ambiente ridotto (niente `NODE_OPTIONS`), timeout e limite sulla dimensione dell'input. Una partita di 12 minuti si rigioca in una decina di millisecondi, più l'avvio di Node (50-100 ms).
- Il rigioco smaschera i punteggi inventati, non i bot che giocano davvero: per quelli restano i controlli manuali sui primi in classifica.

**Premi.** Con `GIOCHI["VERIFICA_OBBLIGATORIA"] = ["zucco"]` in classifica entrano solo le partite verificate: quelle non verificate (Node giù) restano valide, contano per gli obiettivi di comunità, ma non per la classifica di sempre né per quella settimanale. Da accendere prima di legare premi alla classifica. Una partita rimasta non verificata oggi non si riverifica da sola: vedi «Cosa manca».

### Node nell'immagine di produzione

**Fatto su `integrazione/busthorror`.** La fase `web-build` del `Dockerfile` è `node:22-alpine`: il suo binario è compilato per musl e non parte nella fase `runtime`, che è `python:3.12-slim` (Debian, glibc). Per questo la fase `runtime`, subito dopo il blocco `apt-get` (che installa anche `libstdc++6` in modo esplicito), copia il binario da un'immagine Node Debian con tag fisso (`node:22.23.2-bookworm-slim`; il digest è da fissare al primo build):

```dockerfile
# Node per rigiocare le partite di Zucco (backend/giochi/verificatori/zucco/).
# Solo il binario, senza npm: rigioca.mjs non ha dipendenze. Da un'immagine Debian
# (glibc) come python:3.12-slim: quello della fase web-build è Alpine (musl).
COPY --from=node:22.23.2-bookworm-slim /usr/local/bin/node /usr/local/bin/node
RUN node --version
```

- **Dimensione:** il solo binario `node` 22 per Linux x64 pesa circa 115-120 MB non compressi (circa 40 MB compressi nel registry). Niente npm, npx, corepack né `node_modules` (che porterebbero altri 15-20 MB).
- **Dipendenze:** `node` vuole `libstdc++6` e `libgcc-s1`, già presenti in `python:3.12-slim` (servono ad `apt`). Il `RUN node --version` ferma il build se mancassero; in quel caso aggiungere `libstdc++6` all'`apt-get install`.
- **Versione:** tag fisso `22.23.2-bookworm-slim` (la versione dei test in locale); TODO: fissare anche il digest al primo build.
- In alternativa si può passare `web-build` a `node:22-bookworm-slim` e fare `COPY --from=web-build /usr/local/bin/node /usr/local/bin/node`: un'immagine in meno da scaricare, ma cambia la base del build dei frontend.
- Se `node` mancasse (immagine vecchia) tutto funziona come prima: le partite restano valide e `verificata: false`, con un WARNING «Node non trovato» nel log a ogni partita.
- `RIGIOCO_NODE` resta `None`: il verificatore trova `node` nel `PATH` (`/usr/local/bin`).

## Limiti e configurazione

In `settings.py`, blocco `# --- giochi ---`, il dizionario `GIOCHI` sovrascrive i valori di `giochi/conf.py`:

| Chiave | Predefinito | |
|---|---|---|
| `LIMITI.avvio_utente` / `avvio_ip` | `20/min` / `60/min` | Richieste di avvio, per utente e per IP |
| `LIMITI.risultato_utente` / `risultato_ip` | `20/min` / `60/min` | Invii di risultati |
| `PARTITE_MAX_IP_GIORNO` | 600 | Partite in 24 ore dallo stesso IP, tutti gli utenti insieme |
| `MARGINE_TOKEN_S` | 60 | Secondi oltre `durata_max_s` prima che il token scada |
| `TOLLERANZA_DURATA_S` | 5 | Quanto la durata dichiarata può superare quella misurata |
| `DATI_MAX_BYTE` | 262144 | Dimensione massima di `dati` |
| `FUSO_SETTIMANA` | `Europe/Rome` | Inizio della classifica settimanale |
| `CLASSIFICA_MAX_N` | 100 | `n` massimo della classifica |
| `RIGIOCO_ATTIVO` | `True` | Rigioca le partite di Zucco con Node. Spento, le partite restano valide e non verificate |
| `RIGIOCO_NODE` | `None` | Percorso di `node`; `None` = quello nel `PATH` |
| `RIGIOCO_TIMEOUT_S` | 5 | Secondi massimi per rigiocare una partita; oltre, la partita resta non verificata |
| `RIGIOCO_MAX_BYTE` | 262144 | Byte massimi della richiesta a Node (seme, input, versione); oltre, la partita è rifiutata |
| `VERIFICA_OBBLIGATORIA` | `[]` | Slug dei giochi in cui in classifica entrano solo le partite verificate (per i premi), es. `["zucco"]` |

Le partite al minuto e al giorno per utente si impostano per gioco dall'admin. I limiti di richieste (`LIMITI`) usano la cache di Django: in produzione è il Redis dell'istanza (`CACHE_URL`, obbligatoria con `DJANGO_ENV=prod`), condiviso fra i processi gunicorn; in sviluppo, con la cache in memoria, ogni processo conta per sé. I limiti di partite sono sul database e valgono sempre. Su ELEFIX l'IP vero del visitatore lo mette in `REMOTE_ADDR` `backend.middleware.RealClientIpMiddleware` (da `CF-Connecting-IP`, solo se la richiesta arriva dal proxy), con `NUM_PROXIES=0`: vedi `docs/ELEFIX.md`, "IP del visitatore".

## Client JavaScript: `giochi-sdk.js`

File: `backend/giochi/static/giochi/giochi-sdk.js`, servito da Django come statico (`/static/giochi/giochi-sdk.js`, con whitenoise dopo `collectstatic`). Nessuna dipendenza, script classico: si include con `<script src>` e funziona anche nelle pagine a moduli ES. Definisce `window.GiochiSDK`.

Usa il JWT del sito, nelle stesse chiavi di `localStorage` del frontend (`access`, `refresh`), e lo rinnova da solo con `/api/token/refresh/` quando è scaduto. Gli errori sono `GiochiSDK.Errore` con `stato` (HTTP), `codice` e `message` in italiano.

| Funzione | |
|---|---|
| `avviaPartita(slug)` | → `{ partita, token, seme, scade_il }` |
| `inviaRisultato(partita, { punteggio, durata, caramelle, dati })` | `partita` è l'oggetto di `avviaPartita` o il suo token |
| `classifica(slug, { n, periodo })` | Pubblica (`offset` e `ambito` per ora solo dall'API, non dall'SDK) |
| `obiettivi({ gioco })` | Pubblica |
| `profilo()`, `impostaNickname(nickname)` | Nickname |
| `haAccesso()` | C'è un accesso salvato nel browser |
| `crea({ base, accesso, rinnova, fetch })` | Un client con un altro indirizzo delle API o un altro modo di leggere il JWT |

### Esempio

```html
<script src="/static/giochi/giochi-sdk.js"></script>
<script type="module">
  const sdk = GiochiSDK;

  async function giocaInClassifica() {
    if (!sdk.haAccesso()) return mostra("Accedi per entrare in classifica.");
    const { nickname } = await sdk.profilo();
    if (!nickname) await sdk.impostaNickname(prompt("Il tuo nickname"));

    const partita = await sdk.avviaPartita("zucco");
    const risultato = await giocaUnaPartita(partita.seme); // il gioco usa il seed del server

    try {
      const esito = await sdk.inviaRisultato(partita, {
        punteggio: risultato.punteggio,
        durata: risultato.tick / 60,
        caramelle: risultato.caramelle,
        dati: risultato,
      });
      if (esito.record_personale) mostra("Nuovo record!");
    } catch (e) {
      if (e instanceof GiochiSDK.Errore) mostra(e.message); // es. «Partita troppo breve.»
    }

    const { voci, tua } = await sdk.classifica("zucco", { n: 10 });
    const cesto = await sdk.obiettivi({ gioco: "zucco" });
  }
</script>
```

### Agganciare i due giochi

**La fuga di Zucco.** Fatto nel repo del gioco (`halloween-2027`, ramo `feat/zucco-sito`): `src/sito.js` fa quanto segue quando nella pagina c'è `window.GiochiSDK`, e senza SDK il gioco resta com'è su `zucco.getinvolvd.com`. I file del gioco stanno **in copia nel repo del sito**, in `client/public/giochi/zucco/<impronta>/` (Vite li mette nella build, in produzione li serve WhiteNoise con cache lunga): la pagina `/giochi/zucco` (`client/src/giochi/GiocaPage.tsx`) li apre in un iframe sulla stessa origine, così `giochi-sdk.js` vede l'accesso del sito. La copia si rifà con `node src/giochi/zucco/aggiorna.mjs <cartella del gioco>` (da `client/`), che scrive `client/src/giochi/zucco/ORIGINE.json` e controlla che `sim.js` e i moduli che importa siano identici alle regole del backend; `--controlla` verifica la copia. A ogni nuova `VERSIONE` si aggiornano e si pubblicano insieme le due copie. Lo schema seguito: `avviaGioco(elemento, { seme, alTermine, classifica })` chiama `seme()` in modo sincrono all'inizio di ogni partita, Rigioca compreso. Quindi:

1. prima di ogni partita aprire la sessione con `await GiochiSDK.avviaPartita("zucco")` e tenerla da parte; `seme: () => sessione.seme`;
2. in `alTermine(risultato)` chiamare `inviaRisultato(sessione, { punteggio: risultato.punteggio, durata: risultato.tick / 60, caramelle: risultato.caramelle, dati: risultato })` e aprire subito la sessione successiva per Rigioca. Le partite `prova` (`?boss=1`, codice PADRONE) non vanno inviate;
3. passare una `classifica` con `leggi()` → `GiochiSDK.classifica("zucco")` trasformata in `{ voci: [{ posizione, nome: nickname, punti: punteggio }], tua }`, e `salva(nome, risultato)` che non chiede più il nome (viene dal profilo) e ritorna lo stesso elenco;
4. togliere il servizio `classifica` e la cartella `server/` di Zucco, come dice il suo README (quando il gioco sarà spostato sul sito).

**Escape room.** Il README 14 vuole che il server controlli **ogni risposta** dei rompicapi, conti gli errori e salvi l'avanzamento sul profilo: è un'API diversa (stato del rompicapo, mosse, dorate, indizi), da scrivere quando il gioco esisterà. Con questa app si può già:

- versare nel cesto 100 caramelle per ogni dorata guadagnata, con un `Versamento(fonte="escape-room", gioco=…, utente=…, caramelle=100)` creato dal codice che controllerà le risposte;
- tenere la classifica delle dorate con il gioco `escape-room` in modalità `somma` (creato spento da `crea_giochi`), aprendo una partita per rompicapo. Non va acceso finché le dorate le manda il browser.

## Cosa manca

- **Node nell'immagine di produzione** (vedi «Node nell'immagine di produzione»): finché manca, le partite di Zucco restano `verificata: false`.
- **Riverificare** le partite rimaste non verificate quando Node era giù (azione dell'admin o comando): oggi vanno annullate o lasciate così a mano.
- Accendere `VERIFICA_OBBLIGATORIA` per Zucco prima di legare premi alla classifica.
- API dell'escape room per risposte, errori, indizi e avanzamento.
- **Classifica generale** fra tutti i giochi (somma dei piazzamenti o dei punti): il README 14 la vuole, ma il criterio è da decidere.
- **Premi** legati all'account e al QR del biglietto, ritiro alla festa: dipende dalla biglietteria.
- I **biglietti venduti** che contano per l'obiettivo: si può fare con un `Versamento(fonte="biglietto")` dalla biglietteria, quanto vale un biglietto è da decidere.
- Email verificata come condizione per giocare ("un account per persona"): oggi basta l'account.
- Annuncio sui social a ogni traguardo.
- Conservazione degli IP delle partite: decidere per quanto tempo (privacy) e cancellarli dopo la festa.
- **Verifica legale sui concorsi a premio** (DPR 430/2001) prima di annunciare i premi.
