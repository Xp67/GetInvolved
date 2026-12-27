# API Biglietteria

Backend della vendita biglietti di GetInvolved: ordini, pagamento, biglietti con QR, PDF, email, Google Wallet, scanner all'ingresso, rimborsi, statistiche.
Codice in `backend/biglietteria/`. Questo documento è il riferimento per il frontend (`client/` per chi compra, `admin/` per l'organizzatore e lo scanner).

## Indice

1. [Concetti](#1-concetti)
2. [Convenzioni](#2-convenzioni)
3. [Permessi](#3-permessi)
4. [Acquisto (sito pubblico)](#4-acquisto-sito-pubblico)
5. [Ordini e biglietti del cliente](#5-ordini-e-biglietti-del-cliente)
6. [Link firmati dell'email](#6-link-firmati-dellemail)
7. [Organizzatore: ordini, rimborsi, statistiche](#7-organizzatore-ordini-rimborsi-statistiche)
8. [Scanner all'ingresso](#8-scanner-allingresso)
9. [Endpoint esistenti modificati](#9-endpoint-esistenti-modificati)
10. [Webhook (server-to-server)](#10-webhook-server-to-server)
11. [Lavori in background](#11-lavori-in-background)
12. [Configurazione](#12-configurazione)

---

## 1. Concetti

**Evento** (`api.Event`): campi nuovi `legal_capacity` (capienza legale, `0` = nessun limite) e `max_tickets_per_order` (default 6). Si modificano con gli endpoint evento già esistenti (`PATCH /api/event/update/<id>/`). Si vende solo se l'evento è `PUBLISHED`.

**Fascia / tipo di biglietto** (`api.TicketCategory`): campi nuovi `tier_group` e `sort_order`.
- Le categorie con lo stesso `tier_group` (non vuoto) sono **fasce in sequenza** (Early bird → Prevendita 1 → Prevendita 2): è in vendita solo la prima, per `sort_order`, che ha ancora posti e la cui finestra di vendita è aperta. Quando si esaurisce (venduti + prenotati) o la sua `sale_end` passa, va in vendita da sola la successiva.
- Una fascia successiva non apre mai prima che la precedente sia finita.
- Le categorie con `tier_group` vuoto (es. "Privé", "Ridotto in costume") sono indipendenti: in vendita se la finestra è aperta e ci sono posti.
- Un ordine **non si divide** tra due fasce: se restano 2 Early bird e se ne chiedono 3 la risposta è `409 not_enough_left` con `available: 2`.
- Date e orari (`sale_start_*`, `sale_end_*`, `date`, `start_time`, `end_time` dell'evento) sono ore locali di `BIGLIETTERIA_EVENT_TIMEZONE` (default `Europe/Rome`). Un `end_time` minore di `start_time` vuol dire il giorno dopo.

**Ordine** (`biglietteria.Order`): un acquisto. Alla creazione **prenota i posti** per `BIGLIETTERIA_RESERVATION_MINUTES` (default 30). I biglietti si emettono **solo** quando il gateway conferma il pagamento al server (webhook), mai al ritorno del browser.

| `status` | Significato |
|---|---|
| `pending` | in attesa di pagamento, posti prenotati fino a `expires_at` |
| `paid` | pagato, biglietti emessi |
| `failed` | pagamento annullato o non avviato (posti liberati) |
| `expired` | prenotazione scaduta senza pagamento (posti liberati) |
| `cancelled` | annullato dal cliente prima di pagare |
| `refunded` | rimborsato per intero |
| `partially_refunded` | rimborsato in parte |
| `needs_refund` | il pagamento è arrivato a prenotazione scaduta e i posti erano finiti: nessun biglietto, da rimborsare (il cliente riceve un'email) |
| `booked` | prenotazione da pagare all'ingresso (Abbonamento Booking ELEFIX, `payment_provider: door`): biglietti emessi subito, nessun pagamento registrato. Vedi docs/ELEFIX.md, "Abbonamento Booking" |

**Biglietto** (`api.Ticket`): campi nuovi `holder_name` (nome del titolare), `status`, `order`, `unit_price_cents` (prezzo pagato, sconto compreso), `checked_in_by`, `updated_at`. Il QR contiene `ticket_code` (UUID v4, non indovinabile). **Il biglietto è valido da solo**: il titolo fiscale non lo blocca mai.

| `status` | Significato | Ingresso |
|---|---|---|
| `valid` | valido, non ancora entrato | sì |
| `used` | entrato (`checked_in_at` = ora del primo ingresso) | no, "già usato" |
| `void` | annullato dall'organizzatore senza rimborso | no |
| `refunded` | rimborsato | no |

`is_checked_in` resta e segue lo stato (`true` se `used`).

**Titolo fiscale** (`biglietteria.FiscalTitle`, uno per biglietto), modalità da `TITOLO_FISCALE_MODE`:
- `registratore` (piano B, default): stato `to_print` al pagamento; lo scanner segna `printed` ("titolo battuto") con ora e operatore.
- `provider` (piano A): stato `pending` al pagamento; un lavoro in background chiede il titolo al provider (`issued`), riprovando in caso di errore (`error`). Il client del provider è ancora uno stub. Anche in questa modalità lo scanner può segnare "battuto" (ripiego).
- `cancelled` quando il biglietto è rimborsato o annullato prima della stampa.

**Importi**: sempre in **centesimi** interi (`*_cents`), valuta in `currency` (default `eur`).

## 2. Convenzioni

- Base: `/api/biglietteria/`. Autenticazione JWT come il resto dell'API: header `Authorization: Bearer <access>`.
- Errori di business: corpo `{"code": "<codice>", "detail": "<messaggio in italiano da mostrare>", ...campi extra}`. Il frontend decide sul `code`, mostra `detail`.
- Errori di validazione DRF (campi mancanti o di tipo sbagliato): `400` con il formato standard DRF `{"campo": ["messaggio"]}`.
- `401` senza token valido, `403 {"code": "forbidden", "detail": "Permesso negato."}` senza permesso, `404` se l'oggetto non esiste o non è tuo.
- Date in ISO 8601 con fuso orario.
- Identificativi: l'ordine si identifica con `id` (UUID pubblico) e `reference` (codice breve tipo `K4YASXMR`, da mostrare al cliente e all'assistenza). Il biglietto con `ticket_code` (UUID).

## 3. Permessi

L'organizzatore dell'evento e i Super Admin possono sempre tutto sul proprio evento. Gli altri utenti servono i permessi (`api/permission_registry.py`, categoria "Biglietti"), assegnati ai ruoli dal pannello:

| Codename | Nome | Cosa apre |
|---|---|---|
| `tickets.manage` | Gestione Biglietti (esistente) | tutto quanto sotto, su tutti gli eventi |
| `tickets.scan` | Scanner ingresso | sezione 8 (scanner) |
| `tickets.refund` | Rimborsi | rimborsi, annullo biglietti, elenco/dettaglio ordini |
| `tickets.sales_view` | Statistiche vendite | statistiche, elenco/dettaglio ordini |

I permessi nuovi si creano da soli al `migrate` (anche sui database esistenti) e vengono dati al ruolo Super Admin. Regola di visibilità del pannello (AGENTS.md): una sezione si mostra se l'utente ha almeno uno dei suoi permessi; per esempio la sezione "Scanner" con `tickets.scan` o `tickets.manage` (o organizzatore), "Ordini e rimborsi" con `tickets.refund` o `tickets.manage`, "Vendite" con `tickets.sales_view` o `tickets.manage` (le statistiche 7.6 rispondono `403` a chi ha solo `tickets.refund`; i pagamenti da rimborsare li vede comunque con 7.7). La lista permessi dell'utente è in `GET /api/user/profile/` come già oggi.

---

## 4. Acquisto (sito pubblico)

### 4.1 `GET /api/biglietteria/config/`

Pubblico. Configurazione per il frontend.

```json
{
  "payment_provider": "elefix",
  "payment_flow": "elements",
  "stripe_publishable_key": "pk_live_...",
  "currency": "eur",
  "wallet_available": true,
  "titolo_fiscale_mode": "registratore",
  "reservation_minutes": 30
}
```

- `payment_flow` è sempre `"elements"`: in produzione (ELEFIX) e in sviluppo il browser paga con Stripe.js **Payment Element** su un PaymentIntent. `payment_provider` è solo informativo (`elefix` in produzione, `stripe` con chiavi proprie in locale).
- `wallet_available`: mostrare o no i pulsanti "Aggiungi a Google Wallet".

### 4.2 `GET /api/biglietteria/events/<event_id>/offer/`

Pubblico. Cosa si può comprare adesso. `404` se l'evento non è pubblicato.

```json
{
  "event": {"id": 3, "title": "Halloween 2027", "location": "Via dei Morti 13, Torino",
            "start": "2027-10-30T22:00:00+02:00", "end": "2027-10-31T05:00:00+01:00"},
  "sales_open": true,
  "max_tickets_per_order": 4,
  "sold_out": false,
  "categories": [
    {"id": 10, "name": "Early bird", "description": "", "price_cents": 1500, "tier_group": "ingresso",
     "sort_order": 1, "on_sale": true, "state": "on_sale", "remaining": 2, "sale_start": null},
    {"id": 11, "name": "Prevendita 1", "description": "", "price_cents": 2000, "tier_group": "ingresso",
     "sort_order": 2, "on_sale": false, "state": "waiting", "remaining": 3, "sale_start": null},
    {"id": 13, "name": "Privé", "description": "", "price_cents": 5000, "tier_group": "",
     "sort_order": 10, "on_sale": true, "state": "on_sale", "remaining": 4, "sale_start": null},
    {"id": 14, "name": "Ridotto in costume", "description": "", "price_cents": 1200, "tier_group": "",
     "sort_order": 20, "on_sale": false, "state": "not_started", "remaining": 5,
     "sale_start": "2027-09-01T10:00:00+02:00"}
  ]
}
```

`payment_mode`: `online` o `door` ("prenoti ora, paghi all'ingresso"): `door` solo se la fascia lo chiede **e** l'Abbonamento Booking ELEFIX è attivo, altrimenti la fascia si vende online. Un ordine non mescola fasce `door` e `online` (`400 mixed_payment_modes`); per le `door` vale un massimo di `max_tickets_per_order` biglietti prenotati non pagati per account (`409 too_many_bookings`). La risposta del checkout di un ordine `door` ha `payment: null` e l'ordine già `booked`; `config/` ha `booking_attivo`.

`state`: `on_sale` | `waiting` (fascia successiva, apre quando finisce la precedente) | `sold_out` | `not_started` | `ended`. `remaining` tiene già conto delle prenotazioni in corso e della capienza legale. `sale_start` (ISO con l'offset di `BIGLIETTERIA_EVENT_TIMEZONE`) c'è solo per le fasce `not_started` e dice quando apre la vendita; il sito mostra "In vendita dal …". Per le altre è `null`. Suggerimento: mostrare le fasce `sold_out` barrate (crea urgenza), la `on_sale` evidenziata, le `waiting` col prezzo successivo.

### 4.3 `POST /api/biglietteria/checkout/`

Utente autenticato (il cliente deve avere un account: i biglietti finiscono in "i miei biglietti"). Crea l'ordine, prenota i posti e prepara il pagamento.

Richiesta:

```json
{
  "event": 3,
  "items": [
    {"category": 10, "quantity": 2, "holder_names": ["Mario Rossi", "Anna Bianchi"]}
  ],
  "idempotency_key": "6f1c1d2e-8a0b-4c55-9d1e-2b7e0c7a9f10",
  "codice_pr": ""
}
```

- `holder_names`: un nome non vuoto per **ogni** biglietto (max 120 caratteri).
- `idempotency_key`: generata dal frontend (UUID) **una volta per tentativo d'acquisto** e riusata se la richiesta si ripete (doppio clic, rete caduta). Con la stessa chiave e la stessa richiesta si ottiene lo stesso ordine e lo stesso pagamento; con la stessa chiave e una richiesta diversa `409 idempotency_mismatch`. Per un nuovo acquisto, nuova chiave.
- `codice_pr`: facoltativo, il codice personale di un PR (programma PR, [PROGRAMMA_PR.md](PROGRAMMA_PR.md)), senza distinzione tra maiuscole e minuscole. Il sito lo precompila dal link `?pr=<CODICE>` (salvato 30 giorni in `localStorage`, chiave `gi_pr`); se il cliente scrive un altro codice, vale quello scritto. Prima del checkout il sito può controllarlo con `GET /api/biglietteria/pr-codes/validate/?code=<c>&event=<id>` (vedi PROGRAMMA_PR.md, §3.1).
  - Codice valido: l'ordine è attribuito al PR (`pr_reference`, visibile all'organizzatore) e il codice resta copiato nell'ordine (`codice_pr`). Lo sconto, se l'evento lo prevede, arriva in `discount_cents` ed è ripartito solo sui biglietti delle fasce scontate. Con lo sconto finito (tetto di ordini scontati del PR) o una fascia non scontata il codice vale solo come attribuzione: `discount_cents: 0`.
  - Codice non valido: `400 codice_pr_invalid` con `reason`: `not_found` (non esiste), `inactive` (PR sospeso o codice vecchio, sostituito dal PR), `not_applicable` (programma PR chiuso per l'evento), `own_code` (il PR usa il proprio codice: niente sconto né provvigione su sé stessi). Il sito può togliere il codice e riprovare senza.
  - La provvigione del PR matura **solo a pagamento confermato** (quando si emettono i biglietti) e si storna se il biglietto viene rimborsato o annullato.
- Più `items` nello stesso ordine sono ammessi (es. 2 Early bird + 1 Privé), entro `max_tickets_per_order` in totale.
- `metodo`: facoltativo, `"carta"` (default) o `"bonifico"` (app bonifici, docs/ELEFIX.md "Add-on documenti"). Col bonifico l'ordine tiene i posti per i giorni impostati nel pannello, `payment_provider: "bonifico"`, e `payment` ha `flow: "bonifico"` con `intestatario`, `iban`, `banca`, `causale` (`BIGLIETTI <reference>`), `amount_cents`, `expires_at`. Bonifico non attivo: `409 bonifico_non_disponibile`. `config/` dice `bonifico_available` e `bonifico_days`.
- `fattura`: facoltativo, i dati per la fattura (app fatture: `tipo` `azienda`/`privato`, `denominazione`, `partita_iva`, `codice_fiscale`, `codice_destinatario`, `pec`, `indirizzo`, `cap`, `comune`, `provincia`, `nazione`). Controllati prima di riservare i posti: `400 fattura_non_valida` con gli errori per campo in `fattura`.

Risposta `201` (ordine nuovo) o `200` (stessa `idempotency_key`):

```json
{
  "order": {
    "id": "606f60c6-44bb-462e-9670-609adeba602a",
    "reference": "K4YASXMR",
    "status": "pending",
    "status_label": "In attesa di pagamento",
    "event": {"id": 3, "title": "Halloween 2027", "location": "Via dei Morti 13, Torino",
              "start": "2027-10-30T22:00:00+02:00", "end": "2027-10-31T05:00:00+01:00"},
    "buyer_email": "mario@example.com",
    "currency": "eur",
    "subtotal_cents": 3000,
    "discount_cents": 0,
    "total_cents": 3000,
    "refunded_cents": 0,
    "codice_pr": "",
    "lines": [{"category": 10, "category_name": "Early bird", "quantity": 2, "unit_price_cents": 1500,
               "holder_names": ["Mario Rossi", "Anna Bianchi"]}],
    "tickets": [],
    "expires_at": "2026-12-26T22:30:00+01:00",
    "expires_in_seconds": 1800,
    "server_time": "2026-12-26T22:00:00.123456+01:00",
    "paid_at": null,
    "created_at": "2026-12-26T21:00:00Z",
    "last_payment_error": ""
  },
  "payment": {
    "provider": "elefix",
    "flow": "elements",
    "client_secret": "pi_3Q..._secret_...",
    "payment_intent_id": "pi_3Q...",
    "publishable_key": "pk_live_...",
    "connected_account_id": "acct_1P...",
    "amount_cents": 3000
  }
}
```

`expires_in_seconds` (in ogni risposta con un ordine: checkout, dettaglio, elenco, pagamento, annullo) sono i secondi alla scadenza della prenotazione calcolati dal server: `null` se l'ordine non è `pending`, `0` se è già scaduta, mai negativo. `server_time` è l'ora del server della risposta. Il conto alla rovescia va fatto da `expires_in_seconds` contato dal momento in cui arriva la risposta, non da `expires_at` confrontato con l'orologio del telefono (`client/src/biglietteria/clock.ts`).

Pagamento nel browser (uguale in produzione e in sviluppo):

```ts
const stripe = await loadStripe(payment.publishable_key,
  payment.connected_account_id ? { stripeAccount: payment.connected_account_id } : undefined);
const elements = stripe.elements({ clientSecret: payment.client_secret });
elements.create('payment').mount('#payment');
// al clic su "Paga":
await stripe.confirmPayment({ elements,
  confirmParams: { return_url: `${location.origin}/ordini/${order.id}` } });
```

Al ritorno (o dopo `confirmPayment` senza redirect) il frontend **non** considera pagato l'ordine: fa polling di `GET /api/biglietteria/orders/<id>/` (es. ogni 2 s per 60 s) finché `status` diventa `paid` (biglietti pronti) o un altro stato finale. Se resta `pending`, mostrare "Pagamento in verifica, riceverai un'email" con il link all'ordine.

`payment` è `null` se l'ordine è gratuito (totale 0): in quel caso `order.status` è già `paid` e i biglietti sono in `order.tickets`.

Se il cliente chiude la pagina, `POST .../orders/<id>/payment/` restituisce di nuovo lo stesso `payment` finché la prenotazione non scade.

Errori:

| HTTP | `code` | Quando | Campi extra |
|---|---|---|---|
| 400 | `holder_names_required` | manca un nome | `category` |
| 400 | `holder_name_too_long` | nome oltre 120 caratteri | |
| 400 | `invalid_quantity` | quantità < 1 | |
| 400 | `max_per_order` | troppi biglietti nell'ordine | `max_per_order` |
| 400 | `codice_pr_invalid` | codice PR non valido | `reason`: `not_found` / `inactive` / `not_applicable` / `own_code` |
| 400 | `idempotency_key_required` | chiave vuota | |
| 400 | `fattura_non_valida` | dati della fattura sbagliati | `fattura: {campo: [messaggio]}` |
| 409 | `bonifico_non_disponibile` | `metodo: "bonifico"` con il bonifico spento | |
| 404 | `event_not_found` / `category_not_found` | | |
| 409 | `sales_closed` | evento non pubblicato | |
| 409 | `tier_changed` | la fascia scelta non è più quella in vendita (finita mentre il cliente sceglieva) | `category`, `current_category: {id, name, price_cents}` |
| 409 | `sold_out` | fascia (o gruppo di fasce) esaurita | `category`, `available: 0` |
| 409 | `not_on_sale` | categoria fuori finestra di vendita | `category`, `sale_state` |
| 409 | `not_enough_left` | ne restano meno di quanti chiesti | `category`, `available` |
| 409 | `capacity_reached` | capienza legale dell'evento raggiunta | `available` |
| 409 | `idempotency_mismatch` | la `idempotency_key` è già stata usata da questo account per un checkout diverso (altro evento, altre fasce o quantità, altri titolari, altro codice PR): non si restituisce l'ordine vecchio. Il client genera una chiave nuova e fa ripremere il pulsante, senza reinvio automatico | `order_id` (l'ordine creato con quella chiave) |
| 409 | `too_many_pending` | l'account ha già `BIGLIETTERIA_MAX_PENDING_ORDERS` (default 2) ordini non pagati e non scaduti per l'evento: completarli o annullarli | `pending_orders` (id degli ordini) |
| 502 | `payment_unavailable` | gateway di pagamento non raggiungibile (l'ordine passa a `failed`, posti liberati): riprovare con una **nuova** `idempotency_key` | |

Con `tier_changed` il frontend propone la nuova fascia col nuovo prezzo e, se il cliente accetta, rimanda il checkout con `category = current_category.id` e una nuova `idempotency_key`.

---

## 5. Ordini e biglietti del cliente

Tutti richiedono login e vedono solo gli ordini del cliente (`404` altrimenti).

### 5.1 `GET /api/biglietteria/orders/`
Elenco degli ordini del cliente (più recenti prima), stesso formato di `order` sopra. Lista semplice, non paginata.

### 5.2 `GET /api/biglietteria/orders/<order_id>/`
Dettaglio ordine. Quando `status` è `paid`:

```json
{
  "id": "606f60c6-...", "reference": "K4YASXMR", "status": "paid", "status_label": "Pagato",
  "tickets": [
    {"id": 41, "ticket_code": "0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10", "holder_name": "Mario Rossi",
     "category": 10, "category_name": "Early bird", "status": "valid", "unit_price_cents": 1500,
     "checked_in_at": null}
  ],
  "paid_at": "2026-12-26T21:02:10Z",
  "...": "altri campi come in 4.3"
}
```

Per disegnare il QR nella pagina: il valore è esattamente `ticket_code`.

### 5.3 `POST /api/biglietteria/orders/<order_id>/payment/`
Riprende il pagamento di un ordine `pending`. Corpo vuoto. Risposta `200 {"order": {...}, "payment": {...}}` come in 4.3. Errori: `409 not_pending` (con `status` attuale) se l'ordine non è più in attesa o la prenotazione è scaduta; `502 payment_unavailable`.

### 5.4 `POST /api/biglietteria/orders/<order_id>/cancel/`
Il cliente rinuncia prima di pagare: libera i posti e annulla il pagamento. Risposta `200` con l'ordine (`status: "cancelled"`). `409 not_pending` se non è più in attesa.

Un ordine `booked` si annulla con lo stesso endpoint finché nessun biglietto è entrato (i biglietti diventano `void`, i posti tornano liberi); altrimenti `409 already_used`.

### 5.5 `GET /api/biglietteria/orders/<order_id>/pdf/`
PDF con una pagina per ogni biglietto valido (QR grande ad alto contrasto, nome del titolare, fascia, prezzo, data, orario, indirizzo; leggibile da iPhone). `Content-Type: application/pdf`, `inline` (con `?download=1` diventa `attachment`). `404 no_tickets` se non ci sono biglietti validi. Il frontend lo scarica con `responseType: 'blob'` (serve il token).

Il PDF di un solo biglietto resta su `GET /api/tickets/<ticket_id>/download/pdf/` (esistente; ora mostra il titolare e, se rimborsato/annullato, la scritta RIMBORSATO/ANNULLATO).

### 5.6 `POST /api/biglietteria/orders/<order_id>/resend-email/`
Rimette in coda l'email con i biglietti. Lo può chiedere il cliente, o l'organizzatore con `tickets.refund`/`tickets.sales_view`. Risposta `202 {"queued": true, "email_id": 12}`. `409 no_tickets` se l'ordine non ha biglietti validi.

### 5.7 `GET /api/biglietteria/tickets/<ticket_code>/wallet/`
Link "Aggiungi a Google Wallet" di un biglietto del cliente. Crea il pass sull'add-on ELEFIX se serve (può metterci qualche secondo: mostrare uno spinner).

| HTTP | Corpo | Cosa fa il frontend |
|---|---|---|
| 200 | `{"available": true, "save_url": "https://pay.google.com/gp/v/save/..."}` | apre `save_url` (pulsante ufficiale Google) |
| 403 | `{"available": false, "code": "addon_inactive"}` (o `ticket_not_valid`) | nasconde il pulsante |
| 503 | `{"available": true, "code": "wallet_unavailable", "detail": "..."}` | "Riprova tra qualche minuto"; il PDF resta valido |

Mostrare il pulsante solo se `config.wallet_available` è `true` e il biglietto è `valid`/`used`. Su iPhone non mostrarlo (solo PDF).

### 5.8 "I miei biglietti"
Resta `GET /api/tickets/my/` (esistente). Ogni biglietto ora ha in più: `holder_name`, `status`, `unit_price_cents`, `order_id` (UUID dell'ordine o `null` per i biglietti vecchi), `order_reference`. Mostrare lo stato (`valid`/`used`/`void`/`refunded`) al posto del solo `is_checked_in`.

---

## 6. Link firmati dell'email

Nell'email ci sono link che funzionano **senza login** (la firma è l'autorizzazione, scadenza `BIGLIETTERIA_LINK_MAX_AGE_DAYS`, default 400 giorni). Non servono al frontend, ma è utile sapere che esistono:

- `GET /api/biglietteria/links/pdf/<token>/` → PDF dell'ordine. `404` testo semplice se il link è falso o scaduto o se non ci sono biglietti validi.
- `GET /api/biglietteria/links/wallet/<token>/` → `302` verso il `save_url` di Google Wallet. `404` se il Wallet non è disponibile o il biglietto non è valido, `503` se l'add-on non risponde (messaggio in testo semplice).

L'email contiene anche il link alla pagina dell'ordine sul sito: `{FRONTEND_URL}/ordini/<order_id>`. **Il frontend deve avere questa rotta** (richiede login; dopo il login mostra l'ordine con QR, PDF e Wallet).

---

## 7. Organizzatore: ordini, rimborsi, statistiche

### 7.1 `GET /api/biglietteria/organizer/events/<event_id>/orders/`
Permesso: `tickets.sales_view` o `tickets.refund` (o organizzatore). Paginato (`?page=`, `?page_size=` fino a 200, default 50).
Filtri: `?status=paid,partially_refunded` (lista separata da virgole), `?q=` (codice ordine esatto, email del cliente o nome di un titolare, parziale).

```json
{
  "count": 1, "next": null, "previous": null,
  "results": [{
    "id": "606f60c6-...", "reference": "K4YASXMR", "status": "paid", "status_label": "Pagato",
    "buyer": {"id": 7, "email": "mario@example.com", "name": "Mario Rossi"},
    "buyer_email": "mario@example.com", "total_cents": 3000, "refunded_cents": 0,
    "payment_provider": "elefix", "pr_reference": "",
    "lines": [...], "tickets": [...],
    "payments": [{"id": 5, "provider": "elefix", "payment_intent_id": "pi_3Q...", "amount_cents": 3000,
                  "refunded_cents": 0, "kind": "primary", "needs_refund": false, "created_at": "..."}],
    "refunds": [{"id": 2, "amount_cents": 1500, "status": "succeeded", "source": "organizer", "reason": "Malata",
                 "tickets": ["0b9c3c1e-..."], "error": "", "created_at": "...", "completed_at": "..."}],
    "...": "altri campi dell'ordine"
  }]
}
```

`payments[].kind`: `primary` (il pagamento dell'ordine), `duplicate` (pagato due volte: da rimborsare), `late` (pagato a posti finiti: da rimborsare). `needs_refund: true` va evidenziato.

### 7.2 `GET /api/biglietteria/organizer/orders/<order_id>/`
Stesso oggetto di un elemento di 7.1. Permessi come 7.1.

### 7.3 `POST /api/biglietteria/organizer/orders/<order_id>/refund/`
Permesso: `tickets.refund` (o organizzatore). Rimborso sul gateway (Stripe tramite ELEFIX) e annullo dei biglietti; il pass Wallet diventa `INACTIVE` (in background) e il titolo fiscale non ancora battuto si annulla.

Richiesta (tutti i campi facoltativi):

```json
{"ticket_codes": ["0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10"], "amount_cents": null, "reason": "Malattia"}
```

| Corpo | Effetto |
|---|---|
| `{}` | rimborso di tutto ciò che resta, tutti i biglietti → `refunded` |
| `ticket_codes` | quei biglietti → `refunded`; importo = quanto pagato per loro (o `amount_cents` se indicato) |
| solo `amount_cents` | restituisce l'importo, i biglietti **restano validi** (gesto commerciale) |

Per un ordine `needs_refund`, `{}` rimborsa tutto il pagamento tardivo.

Risposta `200`:

```json
{"refund": {"id": 3, "amount_cents": 1500, "status": "succeeded", "source": "organizer", "reason": "Malattia",
            "tickets": ["0b9c3c1e-..."], "error": "", "created_at": "...", "completed_at": "..."},
 "order": {"...": "ordine aggiornato come in 7.2"}}
```

Errori: `409 not_refundable` (ordine non pagato), `400 ticket_not_in_order`, `409 ticket_already_refunded`, `400 invalid_amount` (oltre il rimborsabile; il messaggio dice quanto resta), `409 nothing_to_refund`, `409 no_payment`, `502 gateway_error` (il gateway ha rifiutato: **niente è cambiato**, il tentativo resta in `refunds` con `status: "failed"` ed `error`).

Chiedere conferma prima di inviare: il rimborso non si annulla.

Programma PR: i biglietti che passano a `refunded` (o `void` con 7.5) stornano la provvigione del PR. Il rimborso del solo importo (biglietti validi) non la tocca. Vedi [PROGRAMMA_PR.md](PROGRAMMA_PR.md).

### 7.4 `POST /api/biglietteria/organizer/payments/<payment_id>/refund/`
Permesso: `tickets.refund`. Rimborsa per intero un pagamento `duplicate` o `late` (vedi `payments` in 7.1). Corpo facoltativo `{"reason": "..."}`. Risposta `200 {"refund": {...}}`. Errori: `400 primary_payment` (per il pagamento principale si usa 7.3), `409 nothing_to_refund`, `502 gateway_error`.

### 7.5 `POST /api/biglietteria/organizer/tickets/<ticket_code>/void/`
Permesso: `tickets.refund`. Annulla un biglietto **senza** rimborso (es. omaggio ritirato). Corpo facoltativo `{"reason": "..."}`. Risposta `200` con il biglietto nel formato dello scanner (8.1). `409 not_active` se non è valido.

### 7.6 `GET /api/biglietteria/organizer/events/<event_id>/stats/`
Permesso: `tickets.sales_view` (o organizzatore).

```json
{
  "event": {"id": 3, "title": "Halloween 2027", "legal_capacity": 800},
  "categories": [
    {"id": 10, "name": "Early bird", "tier_group": "ingresso", "sort_order": 1, "price_cents": 1500,
     "total_quantity": 100, "sold": 100, "reserved": 0, "remaining": 0, "checked_in": 0,
     "refunded": 2, "void": 0, "revenue_cents": 150000}
  ],
  "totals": {
    "sold": 412, "checked_in": 0, "not_checked_in": 412, "refunded_tickets": 3, "void_tickets": 0,
    "reserved": 6, "capacity_remaining": 382, "orders_paid": 180,
    "gross_cents": 865000, "refunded_cents": 4500, "net_cents": 860500,
    "fiscal_printed": 0, "fiscal_to_print": 412, "fiscal_issued": 0, "fiscal_errors": 0,
    "checked_in_without_fiscal": 0
  },
  "orders_by_status": {"paid": 180, "pending": 3, "expired": 25, "refunded": 1},
  "payment_issues": [
    {"payment_id": 9, "order_id": "...", "order_reference": "PLCMY5LJ", "kind": "duplicate",
     "amount_cents": 1500, "refunded_cents": 0}
  ]
}
```

- `sold` = biglietti validi + usati; `revenue_cents` per categoria = somma dei prezzi pagati dei biglietti venduti (al netto dei rimborsati).
- `gross_cents` = incassato dai pagamenti principali; `net_cents` = incasso meno i rimborsi dei pagamenti principali; `refunded_cents` comprende anche i rimborsi dei pagamenti doppi.
- `checked_in_without_fiscal` (piano B): entrati senza titolo battuto. A fine serata deve tornare a 0, o è il numero di scontrini mancanti.
- `payment_issues`: pagamenti doppi o tardivi ancora da rimborsare (pulsante → 7.4). Lo stesso elenco c'è da solo in 7.7.

### 7.7 `GET /api/biglietteria/organizer/events/<event_id>/payment-issues/`
Permesso: `tickets.refund` **o** `tickets.sales_view` (o `tickets.manage`, o organizzatore). Solo i pagamenti doppi o tardivi da rimborsare, così chi fa i rimborsi li vede senza avere le statistiche. Risposta `200 {"payment_issues": [...]}`, stesso formato di 7.6. La sezione "Ordini e rimborsi" del pannello usa questo.

---

## 8. Scanner all'ingresso

Permesso: `tickets.scan` (o `tickets.manage`, o organizzatore dell'evento). Base: `/api/biglietteria/scanner/events/<event_id>/`. La pagina va aperta in **HTTPS** (fotocamera).

Il check-in è atomico: con più telefoni sullo stesso QR ne passa uno solo. Ogni scansione è registrata (`ScanLog`).

### 8.1 `GET .../tickets/`
Elenco completo per il funzionamento offline. `?since=<server_time di una risposta precedente>` restituisce solo i biglietti cambiati da allora (per aggiornare l'elenco locale ogni minuto).

```json
{
  "event": {"id": 3, "title": "Halloween 2027"},
  "server_time": "2027-10-30T21:00:00+00:00",
  "titolo_fiscale_mode": "registratore",
  "tickets": [
    {"ticket_code": "0b9c3c1e-...", "holder_name": "Mario Rossi", "category": "Early bird", "category_id": 10,
     "status": "valid", "checked_in_at": null, "order_reference": "K4YASXMR",
     "fiscal_status": "to_print", "fiscal_printed_at": null}
  ]
}
```

Salvare `server_time` e usarlo come `since` alla volta dopo. Conservare l'elenco in IndexedDB.

Ogni biglietto ha anche `pagamento_ingresso` (bool) e `da_pagare_cents`: per le prenotazioni `booked` l'importo da incassare alla porta, altrimenti `false` e `0`. Le statistiche dell'organizzatore (7.6) hanno `door: {booked_tickets, due_cents, collected_cents}`.

### 8.2 `POST .../checkin/`
Scansione online. Richiesta `{"ticket_code": "<testo del QR>", "device_id": "telefono-porta-1"}` (`device_id` facoltativo).

| HTTP | `result` | Schermata |
|---|---|---|
| 200 | `ok` | **verde**: entra. Mostrare `ticket.holder_name` e `ticket.category` |
| 409 | `already_used` | **rosso**: già entrato alle `first_checked_in_at` |
| 409 | `refunded` | rosso: rimborsato |
| 409 | `void` | rosso: annullato |
| 409 | `wrong_event` | rosso: biglietto di un altro evento (senza dati del biglietto) |
| 404 | `not_found` | rosso: QR non valido |

```json
{"result": "already_used", "ok": false,
 "ticket": {"ticket_code": "0b9c3c1e-...", "holder_name": "Mario Rossi", "category": "Early bird", "category_id": 10,
            "status": "used", "checked_in_at": "2027-10-30T21:14:03+00:00", "order_reference": "K4YASXMR",
            "fiscal_status": "to_print", "fiscal_printed_at": null},
 "first_checked_in_at": "2027-10-30T21:14:03+00:00"}
```

Se la rete non risponde entro ~3 s: controllare sull'elenco locale, segnare il biglietto come entrato in locale e mettere la scansione in coda per 8.4.

### 8.3 `GET .../search/?q=<testo>`
Ricerca per chi ha il telefono scarico: nome del titolare, nome/cognome/email dell'account, o codice ordine esatto. Almeno 2 caratteri (`400 query_too_short`). Massimo 50 risultati: `{"results": [<biglietto come in 8.1>]}`. Per farlo entrare: `POST .../checkin/` con il suo `ticket_code`.

### 8.4 `POST .../sync/`
Invio a lotti delle scansioni fatte offline, appena torna la rete.

```json
{
  "device_id": "telefono-porta-1",
  "scans": [
    {"ticket_code": "0b9c3c1e-...", "scanned_at": "2027-10-30T21:10:00+00:00", "client_scan_id": "a1b2c3"}
  ]
}
```

- `client_scan_id`: id univoco della scansione sul telefono (es. UUID). Se il lotto viene rimandato (risposta persa), le scansioni già ricevute non si contano due volte: la risposta le ripete con `"replay": true`.
- Massimo 2000 scansioni per lotto. Il server le elabora dalla più vecchia.

Risposta `200`:

```json
{
  "results": [
    {"client_scan_id": "a1b2c3", "ticket_code": "0b9c3c1e-...", "result": "conflict", "ok": false,
     "ticket": {"...": "come 8.1"}, "first_checked_in_at": "2027-10-30T21:05:00+00:00"}
  ],
  "summary": {"ok": 40, "conflict": 1},
  "server_time": "2027-10-30T21:20:00+00:00"
}
```

`result` come in 8.2, più **`conflict`**: il biglietto era già entrato (da un altro telefono, o dallo stesso QR due volte) e il telefono offline l'ha fatto entrare di nuovo. Lo scanner deve mostrare un avviso con nome e ora del primo ingresso ("possibile QR condiviso"). Il server tiene come `checked_in_at` l'ora del primo ingresso reale (la più vecchia). Anche `void`/`refunded` in un sync vanno segnalati: qualcuno è entrato con un biglietto non più valido.

### 8.5 `POST .../fiscal/`
Piano B: "titolo battuto" dopo aver stampato lo scontrino col registratore. Richiesta `{"ticket_code": "..."}`.

- `200 {"ticket_code": "...", "fiscal": {"mode": "registratore", "status": "printed", "printed_at": "...", "printed_by": {"id": 4, "name": "Luca"}, "provider_id": "", "provider_status": "", "issued_at": null, "last_error": ""}}`
- `409 already_printed` con `fiscal` (chi e quando l'ha già battuto)
- `409 refunded` / `409 void` (biglietto non valido) · `409 fiscal_error` · `404 not_found`

Non blocca mai l'ingresso: check-in e titolo sono indipendenti (si può fare l'uno senza l'altro). Flusso consigliato alla cassa: scansione → verde → stampa scontrino → pulsante "Titolo battuto". `fiscal_status` arriva anche in 8.1/8.2 per mostrare "da battere".

### 8.6 `GET .../stats/`
Contatori per lo schermo dello scanner:

```json
{"sold": 412, "checked_in": 230, "not_checked_in": 182, "fiscal_printed": 228, "fiscal_to_print": 184,
 "checked_in_without_fiscal": 2}
```

---

## 9. Endpoint esistenti modificati

| Endpoint | Cambiamento |
|---|---|
| `GET /api/tickets/<id>/download/pdf/` | biglietto rimborsato o annullato: `410 {"code": "ticket_not_valid", "status": "refunded"|"void"}`, nessun PDF. Anche il PDF dell'ordine (5.5, link firmato, email) contiene solo i biglietti validi o già entrati. |
| `GET /api/tickets/my/` | campi nuovi del biglietto (5.8) |
| `GET/PATCH` evento | campi nuovi `legal_capacity`, `max_tickets_per_order` |
| categorie biglietto (`/api/tickets/categories/...`) | campi nuovi `tier_group`, `sort_order`; `remaining_quantity` ora toglie anche le prenotazioni in corso e non conta i biglietti rimborsati/annullati |

Tolti in v0.2.0 (vecchio GetInvolved): `POST /api/tickets/purchase/` (i biglietti
gratuiti passano dal checkout, 4.x), `POST /api/tickets/validate/` (scanner,
sezione 8), `GET /api/tickets/event/<id>/` (ordini dell'evento, 7.x, ed elenco
dello scanner, 8.1), `GET /api/tickets/<id>/download/google/` (Wallet, 5.7).

## 10. Webhook (server-to-server)

Non li chiama il frontend. I biglietti si emettono solo qui.

- **ELEFIX (produzione)**: `POST /api/v1/payments/internal/payment-update/` (percorso fisso del contratto ELEFIX). Verifica `X-Elefix-Auth-Token` e la firma `X-Elefix-Signature: sha256=<HMAC del body>`; corpo massimo 64 KB. `kind`: `payment_succeeded` → emissione; `payment_failed` → l'ordine resta `pending` con `last_payment_error` (il cliente può riprovare con un'altra carta); `payment_canceled` → `failed`; `charge_refunded` → rimborso fatto fuori dall'API (totale: biglietti rimborsati; parziale: solo importi). Idempotente su `(payment_intent_id, kind, status, importo rimborsato)`; risponde 5xx se l'elaborazione fallisce, così ELEFIX ritenta.
- **Stripe con chiavi proprie (sviluppo)**: `POST /api/biglietteria/stripe/webhook/`, firma `Stripe-Signature` con `STRIPE_WEBHOOK_SECRET`. Eventi: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`. In locale: `stripe listen --forward-to localhost:8000/api/biglietteria/stripe/webhook/ --events payment_intent.succeeded,payment_intent.payment_failed,payment_intent.canceled,charge.refunded`.

Casi gestiti all'emissione: stesso pagamento ricevuto più volte (una sola emissione); secondo pagamento per un ordine già pagato (registrato come `duplicate`, da rimborsare); pagamento a prenotazione scaduta (si emette se i posti ci sono ancora, altrimenti `needs_refund` senza superare la capienza).

## 11. Lavori in background

Registrati in `api/scheduler.py` → `register_jobs()` (`biglietteria.jobs.register_jobs`); su ELEFIX li esegue `manage.py run_scheduler`.

| Job | Ogni | Cosa |
|---|---|---|
| `biglietteria_send_outbox` | 30 s | invia le email in coda (max 25/min e 950/giorno, limiti ELEFIX 30/min e 1000/giorno); nuovi tentativi con attesa crescente (1, 4, 16, 64 min… fino a 6 h), 10 tentativi al massimo, errori registrati sulla riga |
| `biglietteria_maintenance` | 1 min | ordini scaduti → `expired` (e PaymentIntent annullato); pass Wallet da creare o da aggiornare (INACTIVE dopo rimborso); titoli fiscali da chiedere al provider (piano A) |

A mano: `python manage.py send_outbox` (un giro), `send_outbox --loop [--interval 10]`, `python manage.py biglietteria_maintenance`. Nell'admin Django: azioni "Rimborsa per intero", "Reinvia l'email", "Riprova subito" sulle email, "Rimborsa pagamento doppio".

## 12. Configurazione

Elenco completo con segnaposto in `.env.example` (blocco `biglietteria`). Le principali:

| Variabile | Default | Note |
|---|---|---|
| `BIGLIETTERIA_PAYMENT_PROVIDER` | `auto` | `auto` = ELEFIX se ci sono `ELEFIX_BASE_URL`/`ELEFIX_INSTANCE_SLUG`/`ELEFIX_INSTANCE_AUTH_TOKEN` e non c'è `STRIPE_SECRET_KEY` |
| `STRIPE_PUBLISHABLE_KEY` | | iniettata da ELEFIX |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | | solo sviluppo locale |
| `BIGLIETTERIA_RESERVATION_MINUTES` | `30` | durata della prenotazione |
| `BIGLIETTERIA_EVENT_TIMEZONE` | `Europe/Rome` | |
| `BACKEND_PUBLIC_URL`, `FRONTEND_URL` | `SITE_URL` | link nelle email |
| `GOOGLE_WALLET_ENABLED`, `GOOGLE_WALLET_STATUS_URL`, `GOOGLE_WALLET_PASSES_URL` | `0` | iniettate da ELEFIX |
| `BIGLIETTERIA_WALLET_ISSUER_NAME` | nome istanza | |
| `TITOLO_FISCALE_MODE` | `registratore` | o `provider` |
| `BIGLIETTERIA_EMAIL_PER_MINUTE` / `_PER_DAY` | `25` / `950` | |
| `BIGLIETTERIA_EMAIL_CATEGORY` | `account` | i biglietti sono email di servizio |
| `BIGLIETTERIA_LINK_MAX_AGE_DAYS` | `400` | |
