# Programma PR

Chiunque abbia un account sul sito può diventare PR e portare clienti in due modi:

1. con il **link personale** `https://<sito>/?pr=<CODICE>`: il sito ricorda il PR;
2. con il **codice sconto personale**, scelto dal PR (es. `GIULIA10`), da scrivere al checkout.

Link e codice usano lo stesso codice. A pagamento confermato la vendita viene attribuita al PR e matura la provvigione.

Specifica: `05_Biglietteria/README.md`, sezione "Programma PR" (decisa il 2026-11-03). Privacy: `04_Legale_e_Permessi/bozze/privacy.md`. **I PR vedono solo numeri, mai i dati dei clienti che portano.**

Codice in `backend/pr/` (app Django `pr`), con agganci minimi in `backend/biglietteria/pr.py`. Biglietteria: [API_BIGLIETTERIA.md](API_BIGLIETTERIA.md).

## Indice

1. [Regole](#1-regole)
2. [Modello dei dati](#2-modello-dei-dati)
3. [API del sito pubblico](#3-api-del-sito-pubblico)
4. [API del pannello](#4-api-del-pannello-prmanage)
5. [Pagine](#5-pagine)
6. [Configurazione](#6-configurazione)
7. [Scelte fatte e punti aperti](#7-scelte-fatte-e-punti-aperti)

---

## 1. Regole

### 1.1 Diventare PR
- Serve un account. Si diventa PR subito, senza approvazione (`POST /api/pr/join/`), accettando il **regolamento PR**: ne salviamo versione e data (`PR.TERMS_VERSION`).
- Nelle classifiche compare solo il **nickname pubblico**, lo stesso dei giochi (`giochi.ProfiloGiocatore`). Chi non ce l'ha lo sceglie quando diventa PR, con le stesse regole: niente parole riservate o offensive, niente email o nome e cognome.
- L'organizzatore può **sospendere** un PR. Un PR sospeso ha link e codice disattivati (`inactive`), non matura provvigioni sui pagamenti che arrivano dopo la sospensione, non compare in classifica, non cambia codice e non chiede pagamenti.

### 1.2 Il codice
- È il codice di affiliazione che ogni utente ha già (`User.affiliate_code`), quindi vale anche per gli inviti alla registrazione.
- Solo lettere e numeri, da 4 a 15 caratteri. È unico e si confronta in maiuscolo, quindi `giulia10` e `GIULIA10` sono lo stesso codice.
- Parole vietate, cercate anche dentro il codice (`FREE10` è rifiutato): `STAFF`, `ADMIN`, `FREE`, `OMAGGIO`, `GRATIS`, `SCONTO`, `PROMO`, marchi (`BUSTHORROR`, `GETINVOLV…`, `ELEFIX`, `SIAE`, `STRIPE`…) e altre parole che sembrano ufficiali (`pr/codes.py`), più le parole offensive del filtro dei nickname. Altre parole si aggiungono con `PR.EXTRA_RESERVED`.
- Il PR può cambiarlo al massimo `PR.CODE_MAX_CHANGES` volte (3). Il codice automatico iniziale non conta.
- Dopo un cambio le vendite fatte restano al PR, con il codice usato all'acquisto copiato su ordine e provvigione. Il vecchio codice **smette di funzionare** (`inactive`) e resta **bloccato**: nessun altro può prenderlo. Il PR può tornare a un proprio codice vecchio, e anche questo conta come cambio.
- Anche il vecchio `PATCH /api/user/profile/ {"affiliate_code": ...}` segue queste regole.

### 1.3 Regole per evento (le imposta l'organizzatore)
Senza regole, o con il programma chiuso (`enabled: false`), i codici su quell'evento danno `not_applicable`.

| Campo | Significato |
|---|---|
| `enabled` | programma PR aperto per l'evento |
| `discount_type` | `none` (solo attribuzione, nessuno sconto), `percent`, `fixed` |
| `discount_value` | percentuale (`10.00` = 10%) o euro (`2.00` = 2 €) |
| `fixed_scope` | sconto fisso `ticket` (per ogni biglietto scontato) o `order` (una volta per ordine) |
| `max_discount_cents` | sconto massimo per ordine (0 = nessun tetto) |
| `discount_categories` | fasce a cui si applica lo sconto (vuoto = tutte). Es. "solo early bird" |
| `max_discounted_orders_per_pr` | ordini scontati per codice PR sull'evento (0 = senza limite). Oltre il tetto il codice attribuisce ancora la vendita ma senza sconto: serve contro i codici finiti sui siti di coupon |
| `commission_cents` | provvigione per biglietto, in centesimi |
| `commission_levels` | livelli: `[{"from_ticket": 11, "commission_cents": 150}]`. Dall'n-esimo biglietto venduto dal PR sull'evento vale il livello più alto raggiunto |
| `commission_categories` | fasce che danno provvigione (vuoto = tutte) |

### 1.4 Sconto
- Percentuale: arrotondata per difetto al centesimo, calcolata sul totale delle fasce scontate.
- Fisso per biglietto: mai oltre il prezzo del biglietto. Fisso per ordine: mai oltre il totale delle fasce scontate.
- Poi si applica `max_discount_cents`. Lo sconto non supera mai il subtotale.
- Al pagamento lo sconto viene ripartito **solo sui biglietti delle fasce scontate** (`Ticket.unit_price_cents`). Così rimborsi per biglietto e titoli fiscali tornano con il prezzo pagato davvero.
- **Proprio codice:** il PR non può usare il proprio codice (`own_code`), quindi niente sconto né provvigione su sé stesso. Per sicurezza, se un ordine del PR arrivasse comunque attribuito a lui, la provvigione resta a zero (`void`, `self_purchase`).
- **Link e codice insieme:** vince il codice scritto al checkout. Il sito mette nel campo il codice dell'ultimo link e il cliente può cambiarlo.

### 1.5 Attribuzione e provvigione
- Al checkout: `Order.pr_reference = "pr:<id profilo>"` e `Order.codice_pr` = copia del codice usato.
- **Solo a pagamento confermato**, quando la biglietteria emette i biglietti (`biglietteria.services._issue`, chiamato dal webhook), si crea una riga `PrCommission` per ogni biglietto: stato `accrued`, con importo secondo le regole dell'evento in quel momento. Gli ordini in attesa, scaduti, falliti o pagati a posti finiti non danno nulla. Un webhook ripetuto non crea doppioni.
- I biglietti a 0 € e quelli di fasce senza provvigione contano come venduti dal PR, ma con provvigione 0.
- La provvigione di un biglietto non supera mai il prezzo pagato.
- **Rimborso o annullo:** quando un biglietto passa a `refunded` o `void` (`biglietteria.refunds._cancel_tickets`: rimborso dall'API, dall'admin di Django, dalla dashboard Stripe con rimborso totale, annullo del biglietto) la provvigione passa a `reversed`. Se era già stata pagata, resta segnata `reversed_after_payout` e il pannello la mostra come da recuperare a mano. Il rimborso del solo importo, con biglietti ancora validi, non tocca le provvigioni.
- I livelli contano i biglietti venduti dal PR sull'evento al momento del pagamento. Un rimborso successivo non ricalcola i livelli degli altri biglietti.

### 1.6 Pagamento ai PR
- Le provvigioni si pagano **dopo la festa, a rimborsi chiusi**. Diventano pagabili `PR.PAYOUT_HOLD_DAYS` giorni (14) dopo la data dell'evento. Gli eventi senza data non diventano pagabili.
- Il PR chiede il pagamento solo se ha almeno `PR.PAYOUT_THRESHOLD_CENTS` (20 €) pagabili. **Solo allora** lascia i dati: nome e cognome, codice fiscale, indirizzo, IBAN e la conferma della prestazione occasionale. Il PR li rivede mascherati. In chiaro li vede solo chi ha `pr.manage`, nel pannello e nel CSV.
- Noi esportiamo il CSV delle provvigioni da pagare, facciamo il bonifico e poi premiamo "segna come pagato" (con il riferimento del bonifico). Tutte le provvigioni pagabili del PR passano a `paid` e vengono legate al pagamento (`PrPayout`).
- **TODO legale** (da confermare con il commercialista): prestazione occasionale con ritenuta d'acconto, limiti annui, ricevuta firmata, dati necessari e testo da mostrare. Va scritto anche nel regolamento PR.

### 1.7 Numeri del PR, classifica, clic
- Il PR vede: clic sul link (totali e ultimi 30 giorni), biglietti venduti (non stornati), provvigioni maturate, pagabili e pagate, per evento e in totale, la sua posizione in classifica e le regole di ogni evento.
- **Classifica** per evento: PR attivi, ordinati per biglietti venduti, con solo `nickname` e numero di biglietti. A pari biglietti, pari posizione. Il PR può togliersi dalla classifica (`show_in_leaderboard`). Chi è escluso dalle classifiche dei giochi è escluso anche qui.
- **Clic:** il sito, quando arriva un `?pr=` ben formato, chiama `POST /api/pr/clicks/` una volta per arrivo (`client/src/biglietteria/prCode.ts`, `reportPrClick`). Contiamo i clic per PR e per giorno, senza salvare IP o browser.

## 2. Modello dei dati

| Modello | Cosa contiene |
|---|---|
| `PrProfile` | utente, stato (`active`/`suspended`), versione e data del regolamento accettato, numero di cambi di codice, visibilità in classifica |
| `PrCode` | tutti i codici avuti da ogni PR (maiuscoli, unici); `retired_at` per quelli sostituiti |
| `PrEventRule` | regole di sconto e provvigione di un evento (§1.3) |
| `PrCommission` | una riga per biglietto attribuito: ordine, evento, PR, codice usato, importo, stato (`accrued`, `paid`, `reversed`, `void`), pagamento |
| `PrPayout` | richiesta di pagamento del PR (`requested`) e pagamento fatto (`paid`, importo, data, riferimento) |
| `PrPayoutDetails` | dati per pagare il PR (solo per chi ha chiesto un pagamento) |
| `PrClickDaily` | clic sul link per PR e per giorno |

Sull'ordine (biglietteria) restano `codice_pr` (copia del codice) e `pr_reference` (`pr:<id>`). Nelle tabelle del programma PR non c'è nessun dato dei clienti.

## 3. API del sito pubblico

Le risposte del PR contengono solo numeri: niente nomi, email, intestatari, codici d'ordine o di biglietto dei clienti.

### 3.1 `GET /api/biglietteria/pr-codes/validate/?code=<c>&event=<id>`
Pubblico, con login facoltativo (con login si riconosce `own_code`; un token scaduto vale come anonimo). **Limite di richieste**: 30/min per IP e 30/min per utente (`PR.RATES`); oltre risponde `429`.

| Caso | Risposta `200` |
|---|---|
| codice valido con sconto | `{"valid": true, "discount": {"type": "percent", "value": "10.00", "label": "-10%", "scope": "order", "categories": null, "max_discount_cents": null}}` |
| codice valido, solo attribuzione | `{"valid": true, "discount": null}` |
| codice non valido | `{"valid": false, "reason": "not_found" \| "inactive" \| "not_applicable" \| "own_code"}` |

- `type`: `percent` o `fixed`. `value`: stringa con due decimali. `label`: testo pronto (`-10%`, `-2 € a biglietto`, `-5 €`).
- In più rispetto al contratto: `scope` (`ticket`/`order`), `categories` (id delle fasce scontate, `null` = tutte), `max_discount_cents`. Lo sconto vero lo calcola il checkout (`discount_cents`).
- `discount: null` anche quando il PR ha finito gli ordini scontati (`max_discounted_orders_per_pr`).
- `not_applicable`: evento inesistente, non pubblicato o con il programma chiuso. `inactive`: PR sospeso o codice vecchio.
- Senza `code` o `event` numerico: `400 invalid_request`.

### 3.2 `POST /api/pr/clicks/` `{"code": "GIULIA10"}`
Pubblico, senza login. 60/min per IP. Risponde sempre `204`, anche con codici sconosciuti, quindi non serve a provare codici. Conta un clic per i codici attivi.

### 3.3 Area del PR (login obbligatorio)

| Metodo e percorso | Cosa fa |
|---|---|
| `GET /api/pr/me/` | stato e numeri del PR (sotto) |
| `PATCH /api/pr/me/` `{"show_in_leaderboard": false}` | visibilità in classifica |
| `POST /api/pr/join/` `{"accept_terms": true, "nickname": "Lupetto"}` | diventa PR. `201` (o `200` se lo era già). Errori `400 terms_required`, `400 nickname_invalid` |
| `POST /api/pr/me/code/` `{"code": "giulia10"}` | cambia codice → `{"code", "share_path", "code_changes_left"}`. Errori `400 code_invalid`, `400 code_taken`, `409 code_change_limit`, `403 pr_suspended`, `404 not_pr`. 10 cambi/ora per utente |
| `GET /api/pr/me/qr/?origin=https://busthorror.com` | `{"url", "svg"}`: QR (SVG) del link. `origin` deve essere l'indirizzo del sito (`FRONTEND_URL`, `SITE_URL` o l'host della richiesta), altrimenti `400 origin_not_allowed` |
| `POST /api/pr/me/payout-request/` | chiede il pagamento (sotto) |
| `GET /api/pr/leaderboard/?event=<id>` | `{"event", "top": [{"rank", "nickname", "tickets", "is_me"}], "me", "participants"}` |

`GET /api/pr/me/` per un PR:

```json
{
  "is_pr": true, "terms_version": "2027-bozza-1", "nickname": "Lupetto", "payout_threshold_cents": 2000,
  "code_rules": {"min_length": 4, "max_length": 15, "max_changes": 3},
  "profile": {"status": "active", "suspended_reason": "", "code": "GIULIA10", "share_path": "/?pr=GIULIA10",
              "code_changes_left": 2, "show_in_leaderboard": true, "joined_at": "...", "terms_version": "...",
              "terms_outdated": false},
  "totals": {"tickets_sold": 12, "tickets_reversed": 1, "commission_accrued_cents": 1200,
             "commission_payable_cents": 0, "commission_paid_cents": 0, "clicks_total": 80, "clicks_30d": 41},
  "events": [{"event": {"id": 3, "title": "Halloween 2027", "date": "2027-10-30"}, "programme_open": true,
              "rules": {"discount": {"type": "percent", "value": "10.00", "label": "-10%", "...": "..."},
                        "commission_cents": 100, "commission_levels": [{"from_ticket": 11, "commission_cents": 150}],
                        "commission_categories": null},
              "tickets_sold": 12, "tickets_reversed": 1, "commission_accrued_cents": 1200,
              "commission_payable_cents": 0, "commission_paid_cents": 0, "rank": 2, "participants": 9}],
  "payout": {"payable_cents": 0, "can_request": false, "open_request": null,
             "details": null, "history": []}
}
```

Per chi non è PR: `is_pr: false`, `profile: null`, senza `totals`, `events` e `payout`.

Il link si compone nel sito: `window.location.origin + share_path`.

`POST /api/pr/me/payout-request/`:

```json
{"full_name": "Giulia Bianchi", "fiscal_code": "BNCGLI95A41L219X", "address": "Via Roma 1, Torino",
 "iban": "IT60X0542811101000000123456", "accept_occasional": true}
```

Controlli: codice fiscale (forma), IBAN (forma e controllo mod 97), conferma della prestazione occasionale. Errori: `409 below_threshold` (sotto la soglia o niente di pagabile), `400 occasional_required`, `403 pr_suspended`, `400` con i campi sbagliati. Rispedirla aggiorna i dati e la data della richiesta. In `me.payout.details` i dati tornano mascherati.

## 4. API del pannello (`pr.manage`)

Permesso nuovo `pr.manage` ("Programma PR" → "Gestione PR, regole e pagamenti"), in `api/permission_registry.py`. Lo hanno i Super Admin. Le API rispondono `403` a chiunque altro, **organizzatore dell'evento compreso**. Nel pannello la sezione "Programma PR" si vede solo con questo permesso (regola di `AGENTS.md`).

| Metodo e percorso | Cosa fa |
|---|---|
| `GET /api/pr/admin/profiles/?search=&status=active\|suspended&event=<id>` | elenco dei PR con i numeri (clic, biglietti, maturata, pagabile, pagata, richiesta di pagamento). `event` limita i numeri a un evento |
| `GET /api/pr/admin/profiles/<id>/` | dettaglio: codici avuti, numeri per evento, storni dopo il pagamento, dati per il pagamento in chiaro, pagamenti |
| `POST /api/pr/admin/profiles/<id>/suspend/` `{"reason": "..."}` | sospende (il PR vede il motivo) |
| `POST /api/pr/admin/profiles/<id>/reactivate/` | riattiva |
| `POST /api/pr/admin/profiles/<id>/mark-paid/` `{"reference": "CRO…", "note": ""}` | segna come pagate tutte le provvigioni pagabili ora del PR. `409 nothing_to_pay` se non ce ne sono |
| `GET /api/pr/admin/events/` | eventi (non archiviati) con `programme_enabled` |
| `GET /api/pr/admin/events/<id>/rule/` | `{"event", "categories": [{id, name, price}], "rule": {...} \| null}` |
| `PUT /api/pr/admin/events/<id>/rule/` | crea o aggiorna le regole (§1.3; campi parziali ammessi su regole esistenti). Errori `400` con il campo |
| `GET /api/pr/admin/events/<id>/summary/` | biglietti con e senza PR, PR che hanno venduto, sconti dati, provvigioni maturate e pagate, storni dopo il pagamento |
| `GET /api/pr/admin/payouts/` | provvigioni pagabili ora, per PR |
| `GET /api/pr/admin/payouts/export.csv` | stesso elenco in CSV (`;`, UTF-8 con BOM, importi con la virgola): id, codice, stato, email, nome, codice fiscale, indirizzo, IBAN, biglietti, importo, data della richiesta e della conferma della prestazione occasionale |

## 5. Pagine

- **Sito, profilo → "Programma PR"** (`client/src/pages/sections/ProgrammaPR.tsx`, al posto della vecchia sezione Affiliazioni): diventa PR (regolamento e nickname), codice grande con copia e cambio, link con copia, QR da mostrare o scaricare, numeri, eventi con regole e classifica, richiesta di pagamento con i dati.
- **Pannello → "Programma PR"** (`admin/src/pages/sections/PrProgram.tsx`, voce di menu con `pr.manage`): schede "PR" (elenco, filtri, sospendi o riattiva, dettaglio), "Regole per evento" (regole e riepilogo con e senza PR), "Pagamenti" (export CSV, segna come pagato).
- Il link `?pr=`, il campo `codice_pr` del checkout e la chiamata a `validate` li fa il sito pubblico (pagina evento e checkout), con le API di §3.1 e §3.2.

## 6. Configurazione

Dizionario `PR` in `settings.py` (blocco `# --- programma PR ---`). I valori predefiniti stanno in `pr/conf.py`.

| Chiave | Predefinito | |
|---|---|---|
| `TERMS_VERSION` | `2027-bozza-1` | versione del regolamento PR |
| `CODE_MIN_LENGTH` / `CODE_MAX_LENGTH` | 4 / 15 | |
| `CODE_MAX_CHANGES` | 3 | |
| `EXTRA_RESERVED` | `[]` | altre parole vietate nei codici |
| `PAYOUT_HOLD_DAYS` | 14 | giorni dopo l'evento prima di pagare |
| `PAYOUT_THRESHOLD_CENTS` | 2000 | soglia per chiedere il pagamento |
| `LEADERBOARD_SIZE` | 20 | |
| `RATES` | `validate_ip` 30/min, `validate_user` 30/min, `click_ip` 60/min, `code_change_user` 10/hour | limiti di richieste (cache Redis in produzione) |

## 7. Scelte fatte e punti aperti

La tabella "Da decidere" della specifica non ha ancora risposte. Dove possibile la scelta è una regola dell'evento, con un valore predefinito prudente.

| Voce | Come è fatto ora |
|---|---|
| Cosa ottiene il cliente | regola per evento: nessuno sconto, percentuale o fisso. Link e codice danno lo stesso sconto, perché il link precompila il codice |
| Cosa ottiene il PR | provvigione in € per biglietto, con livelli. **Biglietti omaggio come premio: non fatto** (gli omaggi non esistono ancora in biglietteria) |
| Premi ai primi in classifica | solo la classifica; i premi si danno a mano |
| Approvazione | nessuna, si diventa PR subito; sospensione dal pannello |
| Durata del ricordo del link | 30 giorni, nel sito |
| Link e codice insieme | vince il codice scritto |
| Pagamento | dopo `PAYOUT_HOLD_DAYS` dalla data dell'evento, con bonifico, segnato a mano |

Aperti:
- **TODO legale:** prestazione occasionale, ritenuta d'acconto, limiti annui, ricevuta, dati da chiedere e conservazione per 10 anni (privacy §4), da confermare con il commercialista e da scrivere nel regolamento PR.
- **TODO:** testo del regolamento PR, poi collegato dalla pagina "Diventa PR".
- **TODO:** la specifica chiede "email verificata" per i PR, ma oggi il sito non verifica le email. Va fatto nella registrazione.
- **TODO:** account multipli della stessa persona per scalare la classifica. Oggi non c'è un controllo automatico: si sospende dal pannello.
- Grafiche pronte per storie e post (sezione 06 della specifica): non fatte.
