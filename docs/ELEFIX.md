# GetInvolved su ELEFIX

GetInvolved è un **prodotto a catalogo ELEFIX**. Ogni sito (per primo
`busthorror.com`) è un'**istanza** ELEFIX: un container con l'immagine di
GetInvolved, un Postgres e un Redis dedicati, un volume per gli upload, e il
dominio personalizzato collegato da ELEFIX.

Riferimenti ELEFIX (repo `Xp67/ELEFIX`): `docs/PRODUCT_INTEGRATION_GUIDE.md`
(qui citata come "guida §N") e `docs/RUNTIME_CONTRACT.md`.

## Come è fatto il container

Un solo container, una sola origine (`Dockerfile`, `docker-entrypoint.sh`):

| Percorso | Cosa | Chi lo serve |
|---|---|---|
| `/` e ogni route del sito | sito pubblico `client` | `backend/spa.py` → `index.html` con i meta della pagina |
| `/assets/*` | JS/CSS con hash del sito | WhiteNoise, `Cache-Control: immutable` (1 anno) |
| `/gestione/`, `/gestione/*` | pannello organizzatore `admin` (Vite `base: '/gestione/'`, router con `basename`) | `backend/spa.py` → `index.html` del pannello + widget ELEFIX |
| `/gestione/assets/*` | JS/CSS con hash del pannello | WhiteNoise, immutable |
| `/api/` | API Django REST | Django |
| `/api/biglietteria/` | biglietteria: acquisto, ordini, scanner, rimborsi ([`API_BIGLIETTERIA.md`](API_BIGLIETTERIA.md)) | Django |
| `/api/v1/payments/internal/payment-update/` | esiti dei pagamenti dal broker ELEFIX (token + firma HMAC) | Django |
| `/api/auth/account-link/`, `/api/auth/setup-account/`, `/api/auth/password-reset/`, `/api/auth/password-reset/confirm/` | link monouso: primo accesso del proprietario e password dimenticata (`api/account_views.py`) | Django |
| `/api/v1/users/onboarding/status/` | riconciliazione dell'onboarding per ELEFIX (guida §10.4, header `X-Elefix-Auth-Token`) | Django |
| `/api/vetrina/` | evento in vetrina e tema per la home ([`VETRINA.md`](VETRINA.md)) | Django |
| `/api/fatture/`, `/api/bonifici/`, `/api/liberatorie/`, `/api/spese/` | add-on documenti: fatture SDI, bonifici, liberatorie, spese (vedi "Add-on documenti") | Django |
| `/api/v1/invoicing/event/`, `/api/v1/banking/internal/transactions/`, `/api/v1/core/signature/callback/` | percorsi fissi del contratto: notifiche SDI, accrediti Open Banking, firma completata (token + HMAC) | Django |
| `/impostazioni/banca` | ritorno dalla banca dopo il consenso Open Banking → `/gestione/?section=bonifici` | Django |
| `/api/giochi/` | giochi, classifiche, obiettivo di comunità ([`API_GIOCHI.md`](API_GIOCHI.md)) | Django |
| `/api/pr/`, `/api/biglietteria/pr-codes/validate/` | programma PR ([`PROGRAMMA_PR.md`](PROGRAMMA_PR.md)) | Django |
| `/admin-panel/impostazioni/pagamenti` | link fisso delle email Stripe di ELEFIX → `/gestione/dashboard?section=pagamenti` | Django (redirect) |
| `/gestione/scanner-sw.js` | service worker dello scanner (scope `/gestione/scanner/`) | WhiteNoise |
| `/api/pr/` | programma PR: area del PR e gestione nel pannello ([`PROGRAMMA_PR.md`](PROGRAMMA_PR.md)) | Django |
| `/static/giochi/giochi-sdk.js` | SDK JS dei giochi | WhiteNoise (dopo `collectstatic`, fatto nel build) |
| `/api/elefix/` | servizi ELEFIX: add-on (`servizi/`, `addons/`), PageSpeed, Google Business del pannello (vedi "Servizi e add-on") | Django |
| `/api/v1/integrations/google-business/` | contratto Google Business di ELEFIX (`oauth/complete/`, `pull/`, `disconnect-notify/`, guida §21.4) | Django |
| `/api/v1/payments/internal/booking-lock-enforce/` | lock dell'Abbonamento Booking da ELEFIX (guida §17.3, token + HMAC) | Django |
| `/api/health` | healthcheck (DB raggiungibile, build presenti) | Django |
| `/admin/` | admin Django | Django (statici da WhiteNoise su `/static/`) |
| `/media/` | upload, sul volume persistente | Django |
| `/robots.txt` | esclude `/gestione/`, `/admin/`, `/api/` | Django |

- Ricaricare qualsiasi route delle due SPA funziona: tutto ciò che non è
  `api/`, `admin/`, `media/`, `static/` cade sull'`index.html` giusto. Un
  file mancante (`/assets/x.js`) dà 404, non HTML.
- Processi: `gunicorn` (`WEB_CONCURRENCY` worker × `GUNICORN_THREADS` thread,
  default 3 × 4) e **un** processo `python manage.py run_scheduler` per i job
  pianificati. Su SIGTERM l'entrypoint li ferma entrambi (lo standby di ELEFIX
  dà 10 secondi).
- `WORKDIR /app/backend`, dove sta `manage.py`: ELEFIX esegue lì
  `python manage.py migrate --noinput` (hook `migrate`). L'entrypoint con
  argomenti fa solo `exec "$@"`, così il migrate one-shot degli aggiornamenti
  esce. Le migrazioni **non** partono dall'entrypoint (guida §3.1).
- L'entrypoint passa da `dos2unix` nel build: si può modificare da Windows.
- Node nel runtime: solo il binario `node` (da `node:22.23.2-bookworm-slim`,
  senza npm) per rigiocare le partite di Zucco sul server
  (`backend/giochi/verificatori/zucco/`, vedi `API_GIOCHI.md`). L'immagine
  cresce di circa 40 MB compressi (115-120 MB su disco). Se `node` mancasse le
  partite restano valide ma non verificate, con un WARNING nel log.
- Volume media: ELEFIX monta `inst_<slug>_media` su `/app/backend/media`
  (`services.app.media_path`) = `MEDIA_ROOT`. `.dockerignore` esclude
  `backend/media/`, così il volume nuovo nasce vuoto.

### Anteprime social

I crawler non eseguono JavaScript, quindi `backend/spa.py` riscrive `<title>`,
description, canonical e i tag Open Graph/Twitter nell'`index.html` prima di
servirlo:

| Pagina | Titolo | Description | Immagine |
|---|---|---|---|
| `/` con evento in vetrina ([`VETRINA.md`](VETRINA.md)) | `<titolo evento> · SITE_NAME` | data · luogo. descrizione (200 caratteri) | immagine social del tema, poi hero, poi locandina, poi `SITE_OG_IMAGE` |
| `/` senza evento in vetrina | `SITE_NAME` | `SITE_DESCRIPTION` | `SITE_OG_IMAGE` |
| `/event/<id>` (pubblicato o concluso) | `<titolo evento> · SITE_NAME` | data · luogo. descrizione (200 caratteri) | immagine social del tema, poi hero, poi locandina, poi `SITE_OG_IMAGE` |
| `/giochi/` e sotto | `Giochi · SITE_NAME` | testo fisso sui giochi | `SITE_OG_IMAGE` |
| tutto il resto | default | default | default |

URL assoluti da `SITE_URL`. `/login`, `/register`, `/profile`, `/onboarding` e
le anteprime `?preview=true` e `/?anteprima=<id>` hanno `noindex`. Eventi in bozza: meta di default
(niente fuga di bozze). Per aggiungere una pagina: `page_meta()` in
`backend/spa.py`.

### Job pianificati

`django-apscheduler` partiva dentro `AppConfig.ready()`: con più worker
gunicorn ogni job girava una volta per worker (e anche in `migrate`, nei test,
nella shell). Ora:

- i job si registrano in `api/scheduler.py` → `register_jobs()`;
- li esegue solo `python manage.py run_scheduler`, uno per container, avviato
  dall'entrypoint (`SCHEDULER_ENABLED=0` per spegnerlo);
- all'avvio fa subito un giro di tutti i job (recupera quello perso mentre il
  container era fermo), tranne se mancano migrazioni (primo avvio di
  un'istanza: ELEFIX migra dopo l'healthcheck);
- `run_scheduler --once` esegue un giro ed esce;
- in sviluppo: `run_scheduler` in un secondo terminale, oppure
  `SCHEDULER_IN_PROCESS=1` (con `runserver` partono due scheduler per via
  dell'autoreload: va bene solo per prove).

Job attuali, tutti tolleranti al ritardo (guida §35.2, standby):

| Job | Ogni | Cosa fa |
|---|---|---|
| `conclude_past_events` | 30 min | eventi `PUBLISHED` con data passata (ora italiana) → `CONCLUDED` |
| `biglietteria_send_outbox` | 30 s | coda email dei biglietti (`OutboxEmail`), entro i limiti del broker |
| `biglietteria_maintenance` | 1 min | scadenza degli ordini non pagati, sincronizzazione Wallet, ritentativi del titolo fiscale |
| `comunicazione_invia` | 30 s | coda delle notifiche: push, WhatsApp, email di cortesia ("Comunicazione e app") |
| `comunicazione_promemoria` | 15 min | promemoria del giorno prima a chi ha il biglietto |

I job della biglietteria si spengono con `BIGLIETTERIA_SCHEDULER_ENABLED=0`.
Fuso orario: `TIME_ZONE = 'Europe/Rome'` con `USE_TZ` acceso. Nel database le
ore restano in UTC; "oggi" è `timezone.localdate()`, cioè la data italiana,
e le API restituiscono le date con l'offset italiano (`+01:00`/`+02:00`).

Un job nuovo deve essere idempotente. Se deve partire a un'ora precisa anche
con l'istanza addormentata (es. email programmate), lo standby va spento per
l'istanza (`mode: off`) o il job va spostato su un trigger esterno.

## Servizi ELEFIX usati

| Servizio | Stato in GetInvolved | Senza il servizio |
|---|---|---|
| Provisioning, Postgres, Redis, volume media, migrate, aggiornamenti | usato | — |
| Dominio personalizzato (`busthorror.com`) | usato, niente codice: host da `ALLOWED_HOSTS`, URL canonica da `SITE_URL` | resta il subdominio ELEFIX |
| Backup | `pg_dump` notturno del DB fatto da ELEFIX | — |
| Widget feedback | montato solo nel pannello `/gestione/` se `WIDGET_SRC` e `WIDGET_TOKEN` ci sono; mai sul sito pubblico (pagine d'acquisto) | nessun pulsante, una riga nei log |
| Log ed eventi | log su stdout (`docker logs inst_<slug>_app`, portale ELEFIX) | — |
| Broker email | backend Django `backend.elefix_email.ElefixEmailBackend` | SMTP se `EMAIL_HOST`, altrimenti console |
| Stripe Connect | usato dalla biglietteria (`biglietteria/payments.py`), vedi sotto | `409`: "vendite online non ancora attive"; il biglietto con QR resta valido |
| GA4 | raccolta sul sito **non** caricata: serve prima un banner cookie (Garante privacy). Il pannello può leggere la dashboard aggregata di ELEFIX da `GET /api/elefix/analytics/` (solo staff, `backend/elefix_analytics.py`, guida §7.5) | `{"available": false, "reason": …}` |
| Staging: email | ogni email di Django passa da `backend/staging_email.py` con `ELEFIX_ENVIRONMENT=staging`: solo `STAGING_EMAIL_ALLOWLIST` e `@example.test` (guida §36.4) | — |
| Staging: copia dei dati | hook `anonymize` = `python manage.py elefix_anonymize` (guida §36.5), vedi sotto | senza hook ELEFIX non copia |
| Onboarding magic-link | hook `issue_magic_link` = `python manage.py issue_magic_link`, pagina `/setup-account`, callback e riconciliazione (guida §10), vedi "La prima volta" | `createsuperuser` a mano |
| Google Wallet | add-on ELEFIX, client in `biglietteria/wallet.py` (env `GOOGLE_WALLET_*` del layer core) | pulsante nascosto; PDF e QR del biglietto |
| Google Maps | add-on ELEFIX `google_maps`, autocomplete degli indirizzi nel pannello (`backend/luoghi/`, env `GOOGLE_MAPS_*` del layer core), vedi sotto | campo indirizzo di testo semplice, senza suggerimenti né coordinate |
| Listing add-on e ui-flags | `backend/piattaforma/addons.py`, pagina Servizi ELEFIX del pannello, helper condiviso (guida §19-§20), vedi "Servizi e add-on" | stato dalle env, tutto visibile (fail-open) |
| PageSpeed Insights | scheda nella pagina Servizi ELEFIX, `GET /api/elefix/pagespeed/` (guida §23) | segnaposto "punteggi non disponibili" |
| Abbonamento Booking | fasce "prenota ora, paga all'ingresso" (`biglietteria/booking.py`, env `BOOKING_SUBSCRIPTION_*` del layer core, guida §17) | solo pagamento online; al lock le fasce tornano online da sole |
| Google Business Profile | add-on `google_business`: scheda pubblica e recensioni dal pannello (`backend/piattaforma/google_business.py`, env `GOOGLE_BUSINESS_*` dichiarate in `elefix.yaml`, guida §21) | scheda nascosta, recensioni gestite su Google |
| Fatturazione elettronica SDI | add-on ELEFIX `invoicing_sdi` (`backend/fatture/`, env `INVOICING_*`), vedi "Add-on documenti" | documento di cortesia non fiscale; lo staff emette col suo gestionale e segna "emessa" |
| Open Banking | add-on ELEFIX `open_banking`, grant manuale del team (`backend/bonifici/`, env `OPEN_BANKING_*`) | il bonifico resta al checkout; lo staff "segna come pagato" |
| Firma elettronica (SES) | add-on ELEFIX `signature` (`backend/liberatorie/`, env `SIGNATURE_*`) | PDF da firmare a mano, copia caricata, verifica dello staff |
| AI (analisi documenti) | add-on ELEFIX `ai` (`backend/spese/`, env `ELEFIX_AI_*`) | importo della spesa scritto a mano |
| WhatsApp Business | add-on `whatsapp`: conferma, promemoria e avvisi a chi dà il consenso (`backend/comunicazione/`), vedi "Comunicazione e app" | email dei biglietti e avvisi sul sito; il consenso non compare |
| App Android | add-on `android_app`: guscio `mobile/`, push via `/api/push/devices/`, gate `app-active` | il sito dal telefono; notifiche = email e avvisi sul sito |
| App per Windows | add-on `desktop_app`: guscio `desktop/` sul pannello, per cassa e scanner | il pannello dal browser |
| Login Google | servizio gratuito, broker SSO (`backend/accesso_social/`) | email e password, come sempre |

Audit completo funzione per funzione, con ciò che resta da decidere (login
Google, GA4 sul sito): [`ELEFIX_AUDIT.md`](ELEFIX_AUDIT.md).

Regola ELEFIX "fallback obbligatorio senza add-on": ogni funzione legata a un
add-on deve funzionare anche senza (guida, "Servizi e Add-on"). Per
GetInvolved: email di cortesia (`notification`) solo con l'add-on "Servizio
email", altrimenti niente email ma tutto visibile nell'area utente; il
biglietto con QR univoco vale sempre da solo; SIAE è un passaggio in più che
non blocca la vendita. Fatture SDI, bonifici, liberatorie e spese: vedi "Add-on
documenti".

**Errori dell'applicazione**: ELEFIX raccoglie log ed eventi del ciclo di vita
dell'istanza, non le eccezioni. Per questo c'è Sentry facoltativo
(`SENTRY_DSN`, spento se vuota; `send_default_pii=False`). Senza Sentry gli
errori 500 finiscono comunque nei log con traceback.

## Servizi e add-on

Codice: app `backend/piattaforma/` (servizi ELEFIX), pagina **Servizi ELEFIX** del
pannello (`admin/src/elefix/`). Guida ELEFIX: "Servizi e Add-on", §17, §19-§21, §23.

### Add-on: helper condiviso (per tutte le funzioni)

Ogni funzione legata a un add-on usa questo helper invece di leggere le sue env a
mano. Regole fisse (guida §20.5-20.6 e "fallback obbligatorio"):

- **entitlement dalle env** del contratto runtime (`*_ENABLED` / `*_STATUS`): nessuna
  chiamata di rete, si usa in ogni richiesta. ELEFIX le rigenera e ricrea il container
  a ogni cambio (~30 s dopo l'acquisto);
- **ui-flags fail-open**: una sezione si nasconde solo se il cliente l'ha spenta dal
  portale ELEFIX (`false` esplicito); ELEFIX giù o chiave assente = visibile;
- il fallback della funzione resta sempre: l'helper decide solo cosa mostrare.

Backend (`from piattaforma import addons`):

| Funzione | Cosa dice |
|---|---|
| `addons.addon_attivo(slug)` | `True` se l'add-on è `active` o `grace` (env). Fail-closed: env incoerenti = no |
| `addons.stato_env(slug)` | `active` / `grace` / `locked` dalle env |
| `addons.sezione_visibile(slug)` | ui-flags §20 (`GET {ELEFIX_BASE_URL}/api/v1/billing/instances/{slug}/ui-flags/`, cache 60 s nella cache di Django, 30 s se ELEFIX non risponde) |
| `addons.mostra_sezione(slug)` | attivo **e** visibile: per le sezioni che esistono solo con l'add-on |
| `addons.stato(slug)` | dict per la UI: `stato` (`attivo`/`non_attivo`/`non_disponibile`), `in_sospeso`, `visibile`, `sblocca`, `fallback`, `link` e `link_label` verso il portale |
| `addons.panoramica()` / `addons.listing()` | tutti gli add-on (listing §19 + env), per la pagina del pannello |

Frontend (`shared/src/elefixAddons.ts`, senza React; hook in `shared/src/useAddonFlags.ts`):

```ts
import { sezioneVisibile, addonAttivo, mostraSezione, useAddons } from '../elefix/addons'; // admin/ o client/
const { flags } = useAddons();               // GET /api/elefix/addons/, cache 60 s, errore = {}
if (!sezioneVisibile(flags, 'whatsapp')) return null;   // nascosto dal portale
if (!mostraSezione(flags, 'signature')) return <FlussoManuale />;
```

`GET /api/elefix/addons/` è pubblica e risponde sempre 200 con
`{"addons": {<slug>: {"attivo": bool, "visibile": bool}}}`: niente URL, niente
dettagli. Il pannello per gli stati completi usa `GET /api/elefix/servizi/`.

Slug (tabella della guida): `invoicing_sdi`, `booking_subscription`, `whatsapp`,
`google_business`, `email_notifications`, `google_maps`, `android_app`, `signature`,
`open_banking`, `ai`, `desktop_app`, `google_wallet`. Per un add-on nuovo: una voce in
`CATALOGO` di `piattaforma/addons.py` (nome, sezione della guida, env, cosa sblocca,
fallback, dove si vede) e lo slug in `ADDON_SLUGS` di `shared/src/elefixAddons.ts`.
Uno slug che ELEFIX aggiunge al listing senza voce nel catalogo compare comunque
nella pagina, con le etichette di ELEFIX.

**Add-on degli altri branch** (v0.4.0): SDI (`fatture/elefix.py`), Open Banking
(`bonifici/elefix.py`), Firma (`liberatorie/elefix.py`), AI (`spese/elefix.py`),
WhatsApp (`comunicazione/whatsapp.py`), App Android (`comunicazione/push.py`), App per
Windows e Servizio email (`comunicazione/servizi.py`, `views.py`) leggono l'entitlement
con `addons.addon_attivo(...)`; il consenso WhatsApp del sito rispetta anche le
ui-flags (`useAddons()`). I testi `sblocca`, `fallback` e `dove` sono in `CATALOGO`.
Le env già lette da `settings.py` vanno bene: l'helper legge prima
`settings.<NOME>` e poi l'ambiente. Fail-closed: `*_ENABLED=1` con `*_STATUS=locked`
vale "spento".

### Pagina Servizi ELEFIX (pannello)

Permessi `services.view` (add-on, servizi gratuiti, PageSpeed) e
`services.google_business` (scheda Google), categoria "Servizi ELEFIX", solo Super
Admin in partenza (`piattaforma/apps.py` li crea anche sui database già migrati).
Per ogni add-on: stato (attivo / non attivo / non disponibile = ELEFIX non
collegato), "pagamento in sospeso" in grace, "nascosto dal portale", cosa sblocca,
il fallback in uso e il link al portale ELEFIX (`manage_url` se attivo,
`subscribe_url` altrimenti, guida §19.6; senza listing `*_SUBSCRIBE_URL` o
`{ELEFIX_PUBLIC_BASE_URL}/client/billing`). Open Banking e Google Wallet non sono a
listino: "chiedi l'attivazione". Sotto, la tabella dei servizi gratuiti con quello
che GetInvolved ne usa.

### PageSpeed Insights (§23, gratuito)

`GET /api/elefix/pagespeed/?days=30` (permesso `services.view`) fa da tramite a
`GET {ELEFIX_BASE_URL}/api/v1/pagespeed/self/`: ultimo audit mobile e desktop della
home (prestazioni, accessibilità, best practice, SEO, LCP, CLS, TBT, TTFB) e
andamento delle prestazioni da telefono. Cache 10 minuti; sempre 200, con
`available: false` e `reason` (`elefix_not_configured`, `no_runs_yet`,
`elefix_unreachable`, `elefix_error`) quando non ci sono dati.

### Abbonamento Booking (§17): "prenota ora, paga all'ingresso"

- Fascia di biglietti con `payment_mode = door` (interruttore nella fascia,
  pannello). Si può accendere solo con `BOOKING_SUBSCRIPTION_ACTIVE=1`.
- Al checkout l'ordine nasce `booked` (provider `door`): biglietti col QR emessi
  subito, posto e capienza presi come per gli altri, email con "Da pagare
  all'ingresso: X €", nessun PaymentIntent. Ordini misti online/ingresso rifiutati
  (`mixed_payment_modes`); al massimo `max_tickets_per_order` biglietti prenotati
  non pagati per account e evento (`too_many_bookings`). Il cliente può annullare
  la prenotazione finché nessuno è entrato.
- Scanner (anche offline): `pagamento_ingresso` e `da_pagare_cents`; la schermata
  verde mostra l'importo e resta finché la porta non preme Avanti. Statistiche:
  `door.booked_tickets`, `door.due_cents`, `door.collected_cents` (entrati = incassati).
- Senza abbonamento (`locked`) una fascia `door` si vende online
  (`booking.modalita_effettiva`) e il pannello mostra il banner con il link
  `BOOKING_SUBSCRIPTION_SUBSCRIBE_URL`; in `grace` un avviso ambra con la data.
- Allo scadere del grace ELEFIX chiama
  `POST /api/v1/payments/internal/booking-lock-enforce/` (`X-Elefix-Auth-Token` e
  `X-Elefix-Signature: sha256=<HMAC del body col token>`): tutte le fasce `door`
  tornano `online`; risposta `{"ok", "switched", "previous_mode", "current_mode",
  "categories"}`, idempotente. Le prenotazioni già fatte restano valide.

### Google Business Profile (§21)

- **Collegamento**: "Connetti con Google" apre
  `{ELEFIX_PUBLIC_BASE_URL}/api/v1/integrations/google-business/oauth/init/?instance_slug=…&return_to=<SITE_URL>/gestione/dashboard?section=servizi&google=collegato`.
  ELEFIX scambia il codice e chiama `POST /api/v1/integrations/google-business/oauth/complete/`
  (`X-Elefix-Auth-Token`): il `refresh_token` si salva cifrato (Fernet con chiave
  derivata da `SECRET_KEY`, `piattaforma/cifratura.py`). Se manca la sede, il pannello
  fa scegliere fra le schede dell'account.
- **Dati**: nome e descrizione (gruppo `profilo`), telefono e sito (gruppo
  `contatti`) in `SchedaGoogle`; un salvataggio nel pannello va subito a Google
  se la sede è `VERIFIED`, altrimenti resta in attesa e parte al pull dopo la
  verifica. Recensioni lette al pull (`RecensioneGoogle`), risposte e cancellazioni
  dal pannello verso Google.
- **Pull**: solo su richiesta di ELEFIX (`POST …/pull/`, cron ogni 6 ore, risposta
  sempre 200) o con "Aggiorna da Google" (uno ogni 10 minuti): quota Google condivisa.
  Conflitti per gruppo: se sono cambiati sia Google sia il pannello vince Google
  (l'API non dice quando è cambiato un campo) e i valori del pannello restano
  visibili come avviso.
- **Disattivazione**: `POST …/disconnect-notify/` cancella collegamento e token;
  scheda e recensioni lette restano consultabili.
- Senza add-on o con la sezione nascosta dal portale la scheda non compare.
- Chiamate a Google: `oauth2.googleapis.com/token`, `mybusinessaccountmanagement`,
  `mybusinessbusinessinformation`, `mybusinessverifications` (v1), recensioni su
  `mybusiness.googleapis.com/v4`.

## Variabili d'ambiente

### Iniettate da ELEFIX (contratto runtime, layer 1)

| Variabile | Uso in GetInvolved |
|---|---|
| `DJANGO_ENV=prod` | rende obbligatoria `SECRET_KEY` |
| `SECRET_KEY` | chiave Django |
| `DEBUG` | `0` in produzione (se manca: spento) |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT` | Postgres dedicato. Obbligatorie con `DJANGO_ENV=prod` (senza `DB_NAME` il container non parte); in sviluppo senza `DB_NAME` si usa SQLite |
| `CACHE_URL` | cache Redis di Django, condivisa dai worker gunicorn: ci contano i limiti di richieste di DRF (giochi). Obbligatoria con `DJANGO_ENV=prod` (senza, il container non parte) |
| `ALLOWED_HOSTS` | subdominio ELEFIX, dominio personalizzato, `localhost`, `127.0.0.1` |
| `CORS_ALLOWED_ORIGINS` | URL dell'istanza (stessa origine: CORS resta chiuso) |
| `SITE_URL`, `SITE_URL_MODE`, `SITE_URL_STATUS` | URL canonica, og:url, origini CSRF; https → `ASSUME_HTTPS` |
| `ELEFIX_BASE_URL` | chiamate server-to-server verso ELEFIX (mai dal browser) |
| `ELEFIX_PUBLIC_BASE_URL` | chiamate dal browser verso ELEFIX |
| `ELEFIX_INSTANCE_SLUG`, `ELEFIX_INSTANCE_AUTH_TOKEN` | identità e token (`X-Elefix-Auth-Token`) per broker e callback |
| `ELEFIX_INSTANCE_DISPLAY_NAME` | fallback di `SITE_NAME` |
| `ELEFIX_ENVIRONMENT` | `production` / `staging` (ambiente Sentry) |
| `WIDGET_SRC`, `WIDGET_ENDPOINT`, `WIDGET_TOKEN`, `WIDGET_PROJECT` | widget feedback nel pannello |
| `CONSENT_SRC` | banner dei cookie di ELEFIX sul sito pubblico (guida §38): GA4 parte solo col consenso, link «Preferenze cookie» nel piè di pagina |
| `ELEFIX_EMAIL_ENABLED`, `ELEFIX_EMAIL_FROM_DEFAULT`, `EMAIL_NOTIFICATIONS_*` | broker email |
| `STRIPE_PUBLISHABLE_KEY` | chiave pubblica Stripe (dichiarata in `elefix.yaml`, risolta da ELEFIX) |
| `APP_VERSION` | versione installata (health, Sentry) |
| `GOOGLE_MAPS_ENABLED`, `GOOGLE_MAPS_STATUS`, `GOOGLE_MAPS_AUTOCOMPLETE_URL`, `GOOGLE_MAPS_PLACE_URL` | add-on Google Maps: suggerimenti degli indirizzi (`GOOGLE_MAPS_TILES_URL` e `GOOGLE_MAPS_SUBSCRIBE_URL` non servono ancora) |
| `BOOKING_SUBSCRIPTION_ACTIVE`, `BOOKING_SUBSCRIPTION_STATUS`, `BOOKING_SUBSCRIPTION_GRACE_UNTIL`, `BOOKING_SUBSCRIPTION_SUBSCRIBE_URL` | Abbonamento Booking: fasce "paga all'ingresso", banner grace/locked con il link al portale |
| `INVOICING_ENABLED`, `WHATSAPP_*`, `ELEFIX_PUSH_*`, `SIGNATURE_*`, `OPEN_BANKING_ENABLED`, `ELEFIX_AI_*`, `GOOGLE_WALLET_STATUS`, `*_SUBSCRIBE_URL` | lette da `piattaforma/addons.py` per lo stato degli add-on nella pagina Servizi ELEFIX (le funzioni vere sono dei branch che le integrano) |
| `INVOICING_ENABLED`, `INVOICING_BASE_URL` | add-on Fatturazione elettronica SDI (§16) |
| `OPEN_BANKING_ENABLED`, `OPEN_BANKING_ENVIRONMENT` | add-on Open Banking (§28) |
| `SIGNATURE_ENABLED`, `SIGNATURE_STATUS`, `SIGNATURE_ENVIRONMENT`, `SIGNATURE_CREATE_URL`, `SIGNATURE_SUBSCRIBE_URL` | add-on Firma (§27) |
| `ELEFIX_AI_ENABLED`, `ELEFIX_AI_STATUS`, `ELEFIX_AI_SCONTRINO_URL`, `ELEFIX_AI_SUBSCRIBE_URL` | add-on AI (§30) |
| `WHATSAPP_ENABLED`, `WHATSAPP_STATUS`, `WHATSAPP_FROM_NUMBER`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_SIGNUP_URL`, `WHATSAPP_SUBSCRIBE_URL` | add-on WhatsApp ("Comunicazione e app") |
| `ELEFIX_PUSH_ENABLED`, `ELEFIX_PUSH_STATUS`, `ELEFIX_PUSH_REGISTER_URL`, `ELEFIX_PUSH_SEND_URL`, `ELEFIX_PUSH_SUBSCRIBE_URL`, `ANDROID_APP_ID`, `ANDROID_APP_APK_VERSION`, `ANDROID_APP_APK_URL` | add-on App Android; `ANDROID_APP_ID` è anche lo schema del rientro del login Google |
| `ELEFIX_DESKTOP_ENABLED`, `ELEFIX_DESKTOP_STATUS`, `ELEFIX_DESKTOP_SUBSCRIBE_URL`, `DESKTOP_APP_ID`, `DESKTOP_APP_VERSION`, `DESKTOP_APP_INSTALLER_URL` | add-on App per Windows |
| `SOCIAL_LOGIN_ENABLED`, `SOCIAL_LOGIN_PROVIDERS`, `SOCIAL_LOGIN_BASE_URL`, `SOCIAL_LOGIN_ACCOUNT_POLICY`, `SOCIAL_LOGIN_ALLOWED_DOMAINS`, `SOCIAL_LOGIN_DEFAULT_ROLE` | Accedi con Google |
| `GA4_*` | non lette: la dashboard passa da ELEFIX col token dell'istanza; gtag sul sito è da decidere ([`ELEFIX_AUDIT.md`](ELEFIX_AUDIT.md)) |

### Dichiarate in `elefix.yaml` (layer 2, valori per istanza in `extra_env`)

| Variabile | Default | Per busthorror.com |
|---|---|---|
| `SITE_NAME` | nome dell'istanza | `Bus Thorror` (da confermare) |
| `SITE_DESCRIPTION` | "Biglietti e informazioni del prossimo evento." | testo della festa |
| `SITE_OG_IMAGE` | nessuna | es. `/media/og/busthorror.jpg` caricata nel volume, 1200×630 |
| `WEB_CONCURRENCY` | `3` | alzare per il picco dell'early bird se la VM regge |
| `SCHEDULER_ENABLED` | `1` | |
| `LOG_LEVEL` | `INFO` | |
| `SENTRY_DSN` | vuota (spento) | facoltativo |
| `GOOGLE_BUSINESS_ENABLED`, `GOOGLE_BUSINESS_STATUS`, `GOOGLE_BUSINESS_OAUTH_CLIENT_ID`, `GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET` | vuote (add-on spento) | le valorizza ELEFIX solo con l'add-on Google Business Profile (guida §21.2): **non** metterle in `extra_env` |
| `WHATSAPP_TEMPLATE_ORDINE`, `WHATSAPP_TEMPLATE_PROMEMORIA`, `WHATSAPP_TEMPLATE_AVVISO`, `WHATSAPP_TEMPLATE_LINGUA` | `biglietti_confermati`, `promemoria_festa`, `avviso_evento`, `it` | i nomi approvati su Meta ("Modelli WhatsApp") |
| `COMUNICAZIONE_PROMEMORIA_ORA`, `COMUNICAZIONE_SCHEDULER_ENABLED` | `18:00`, `1` | |
| `BIGLIETTERIA_*`, `TITOLO_FISCALE_*`, `STAGING_EMAIL_ALLOWLIST`, `BACKEND_PUBLIC_URL`, `FRONTEND_URL` | vedi `elefix.yaml` e [`API_BIGLIETTERIA.md`](API_BIGLIETTERIA.md) §12 | `TITOLO_FISCALE_PROVIDER_API_KEY` solo in `extra_env` |
| `FATTURE_ALIQUOTA_IVA` | `22` | da confermare col commercialista (intrattenimenti) |
| `FATTURE_CEDENTE` | vuota (= `SITE_NAME`) | ragione sociale, P.IVA e sede dell'organizzazione, `\n` per andare a capo |

Un valore vuoto vale come "non impostata": ELEFIX inietta ogni variabile
dichiarata, anche senza valore, e il codice usa il suo default.

### Solo del prodotto (non serve impostarle su ELEFIX)

`ASSUME_HTTPS` (default: vero se `SITE_URL` è https), `CSRF_TRUSTED_ORIGINS`
(default: `SITE_URL` + `CORS_ALLOWED_ORIGINS` + `https://<host>` di
`ALLOWED_HOSTS`), `SECURE_HSTS_SECONDS` (default 3600), `SECURE_SSL_REDIRECT`
(default spento: il redirect lo fa Cloudflare), `GUNICORN_THREADS`,
`GUNICORN_TIMEOUT`, `EMAIL_BACKEND`, `EMAIL_HOST`…, `DEFAULT_FROM_EMAIL`,
`SENTRY_TRACES_SAMPLE_RATE`, `FRONTEND_DIST_DIR`, `MEDIA_ROOT`,
`SCHEDULER_IN_PROCESS`, `REAL_IP_HEADER`, `TRUSTED_PROXY_NETWORKS`,
`NUM_PROXIES` (vedi "IP del visitatore"), `AUTH_RATE_LOGIN_IP` (30/min),
`AUTH_RATE_LOGIN_TARGET` (10/min per email), `AUTH_RATE_REGISTER_IP`
(20/ora), `AUTH_RATE_REFRESH_IP` (120/min), `LUOGHI_RATE` (richieste di
indirizzi per utente dello staff, 120/min), `GOOGLE_FONTS_API_KEY` (facoltativa:
catalogo dei font della vetrina dalla Google Fonts Developer API invece che dai
metadati pubblici), `GOOGLE_FONTS_CACHE_SECONDS` (86400), `VETRINA_FONT_CATALOG_RATE`
(120/min) e `VETRINA_FONT_DOWNLOAD_RATE` (20/ora), vedi
[`VETRINA.md`](VETRINA.md). Elenco completo con commenti:
`.env.example`.

### Perché `ASSUME_HTTPS`

Su ELEFIX il TLS lo chiude Cloudflare; il Caddy delle istanze inoltra in http
e scrive `X-Forwarded-Proto: http`. Con solo `SECURE_PROXY_SSL_HEADER`, Django
crederebbe ogni richiesta in chiaro: link assoluti `http://` (contenuto misto),
niente HSTS. `backend.middleware.ForwardedProtoMiddleware` riscrive l'header a
`https` (il container è raggiungibile solo dal proxy). Per lo stesso motivo
`SECURE_SSL_REDIRECT` resta spento: dietro un proxy che dice "http" andrebbe in
loop, e il redirect a https lo fa già Cloudflare. `manage.py check --deploy`
segnala quindi W008 (redirect), W005/W021 (HSTS senza sottodomini né preload)
e W019 (`X_FRAME_OPTIONS = SAMEORIGIN`, serve all'anteprima evento nel
pannello): sono scelte volute.

### IP del visitatore

I limiti per IP (DRF, giochi) e i log devono vedere l'IP di chi naviga, non
quello del proxy. La catena su ELEFIX (codice ELEFIX: `infra/Caddyfile.prod`,
`infra/docker-compose.prod.yml`, `apps/instances/docker_runtime.py`
`_caddy_labels`, `apps/common/real_ip.py`):

    visitatore → Cloudflare (TLS) → cloudflared sull'host → Caddy (caddy-docker-proxy, 127.0.0.1:80) → container, gunicorn :8000

- Il blocco Caddy dell'istanza è generato dalle label del container: solo
  `reverse_proxy {{upstreams 8000}}`, niente `header_up` né `trusted_proxies`
  (lo snippet con `X-Real-IP` vale solo per il Django di ELEFIX).
- Quindi `REMOTE_ADDR` è l'IP di Caddy sulla rete Docker (172.x) e
  `X-Forwarded-For` ha **un solo** indirizzo, il gateway Docker visto da Caddy:
  uguale per tutti. `NUM_PROXIES=1` di DRF darebbe quello: un limite per IP
  diventerebbe un limite globale.
- L'IP vero è in `CF-Connecting-IP`: Cloudflare lo scrive sovrascrivendo quello
  del client, Caddy lo inoltra com'è, e Caddy è legato a 127.0.0.1 (solo
  cloudflared lo raggiunge). È lo schema della guida §24.9.

`backend.middleware.RealClientIpMiddleware`, primo di `MIDDLEWARE`, copia
`REAL_IP_HEADER` (default `CF-Connecting-IP`; `off` per spegnerlo) in
`REMOTE_ADDR` e `X-Forwarded-For` **solo** se la connessione arriva da
`TRUSTED_PROXY_NETWORKS` (default `127.0.0.0/8,::1/128,172.16.0.0/12`, come
ELEFIX) e il valore è un IP valido. `REST_FRAMEWORK["NUM_PROXIES"]` vale 0
(`NUM_PROXIES` da env): DRF usa `REMOTE_ADDR` e ignora un `X-Forwarded-For`
mandato dal client. Il log di accesso di gunicorn scrive per primo l'IP di
`REAL_IP_HEADER`, poi `via <IP del proxy>`.

Limiti noti: un altro container sulla stessa rete Docker potrebbe chiamare
l'istanza con un `CF-Connecting-IP` inventato (l'IP serve per limiti e log, mai
per i permessi). Se ELEFIX cambierà le label Caddy delle istanze (per esempio
aggiungendo `X-Real-IP`), basta `REAL_IP_HEADER=X-Real-IP` in `extra_env`.

## Biglietteria e giochi

- **Biglietteria** (`backend/biglietteria/`): ordini con posti prenotati,
  pagamento tramite il broker ELEFIX (sotto), biglietti con QR emessi solo
  sul webhook, PDF, email in coda (`OutboxEmail`, 25 al minuto), Google
  Wallet, titolo fiscale, scanner con modalità offline, rimborsi, statistiche.
  Permessi `tickets.scan`, `tickets.refund`, `tickets.sales_view`.
  Riferimento per il frontend: [`API_BIGLIETTERIA.md`](API_BIGLIETTERIA.md).
- **Scanner all'ingresso** (`/gestione/scanner/<id>`): elenco dei biglietti e
  coda degli ingressi in IndexedDB; un service worker registrato solo dalla
  pagina scanner, con scope `/gestione/scanner/`, tiene in cache l'index del
  pannello e gli asset con hash (mai `/api/`), così un telefono senza rete
  che ricarica riapre lo scanner. Versionato a ogni build: all'attivazione
  cancella le cache vecchie. Dopo un deploy il primo caricamento può
  mostrare ancora la versione precedente; il ricarico successivo prende la
  nuova. Se il rinnovo del token fallisce per la rete la sessione resta.
- **Programma PR** (`backend/pr/`, [`PROGRAMMA_PR.md`](PROGRAMMA_PR.md)):
  codici e link `?pr=`, sconti calcolati dal server, provvigioni, pannello
  con permesso `pr.manage`.
- **Giochi** (`backend/giochi/`): partite firmate, classifiche, obiettivo di
  comunità, SDK `/static/giochi/giochi-sdk.js`; i giochi si creano con
  `manage.py crea_giochi`. Limiti per utente e per IP nella cache Redis (vedi
  "IP del visitatore"). Riferimento: [`API_GIOCHI.md`](API_GIOCHI.md).

## Pagamenti: Stripe Connect tramite ELEFIX (per la biglietteria)

ELEFIX è la *platform* Stripe Connect; ogni istanza ha il suo account
collegato (uno per modalità `live`/`test`, scelta dal team ELEFIX). **Nel
container non arriva nessuna secret key né l'id dell'account**: solo
`STRIPE_PUBLISHABLE_KEY`. Ogni operazione passa dal broker ELEFIX,
server-to-server, con `X-Elefix-Auth-Token: ELEFIX_INSTANCE_AUTH_TOKEN`
(guida §8; codice ELEFIX `backend/apps/payments/views.py`). Base:
`{ELEFIX_BASE_URL}/api/v1/payments/instances/{ELEFIX_INSTANCE_SLUG}/`.

| Chiamata | A cosa serve |
|---|---|
| `GET connect/` | `{connected: false}` o lo stato dell'account (`charges_enabled`, `payouts_enabled`, `requirements`…) |
| `POST connect/` | crea l'account collegato (idempotente) |
| `POST connect/account-session/` | sessione per i Connect Embedded Components (onboarding/KYC dell'organizzatore nel pannello) |
| `POST intents/` | crea il PaymentIntent sull'account collegato |
| `GET intents/<pi>/` · `POST intents/<pi>/refund/` · `…/cancel/` · `…/capture/` | dettaglio, rimborso, annullo, cattura |
| `GET alerts/` | avvisi KYC, dispute, payout falliti (`?include_resolved=1`) |

`POST intents/` (body): `booking_id` (intero ≥ 1: usare l'id dell'ordine),
`booking_serial` (≤ 32 caratteri), `amount_cents`, `intent_type: "full"`,
`currency: "eur"`, `customer_email`, `customer_name`, `metadata` (stringhe),
opzionale `apply_stripe_fee_gross_up`, `capture_method`. La commissione della
platform la calcola ELEFIX. La chiave di idempotenza è
`inst:<id>:booking:<booking_id>:<intent_type>`: lo stesso ordine riottiene lo
stesso intent, quindi un nuovo tentativo di pagamento con importo diverso va
fatto con un nuovo ordine. Risposta: `client_secret`, `payment_intent_id`,
`connected_account_id`, `publishable_key`, importi e commissioni. `409` se
l'istanza non è collegata o l'account non può ancora incassare: trattarlo come
stato ("vendite online non ancora attive"), non come errore.

Nel browser: `loadStripe(publishable_key, { stripeAccount: connected_account_id })`
e Payment Element con il `client_secret`.

Esito del pagamento: ELEFIX riceve i webhook Stripe e li inoltra all'istanza:

    POST https://<subdominio istanza>/api/v1/payments/internal/payment-update/
    X-Elefix-Auth-Token: <token istanza>
    X-Elefix-Signature: sha256=<HMAC-SHA256 del body col token, hex>

Body JSON (chiavi ordinate): `kind` (`payment_succeeded`, `payment_failed`,
`payment_canceled`, `charge_refunded`, `dispute_funds_withdrawn`, …),
`payment_intent_id`, `external_booking_id` (= `booking_id`),
`external_booking_serial`, `amount_cents`, `refunded_amount_cents`, `status`,
`currency`, `ts`. Il percorso è fisso lato ELEFIX: la biglietteria deve
registrare quella rotta (sta sotto `/api/`, quindi non la copre il catch-all),
verificare token **e** firma con `hmac.compare_digest` (con un limite su
`Content-Length` prima di leggere il body), essere idempotente su
`(payment_intent_id, kind)` e rispondere 2xx solo a elaborazione riuscita
(ELEFIX ritenta su errore). Il biglietto si emette su `payment_succeeded`.

Da sapere:

- Il link "site-link" delle email Stripe (relay ELEFIX) porta a
  `/admin-panel/impostazioni/pagamenti` (percorso di Airlance, costante
  `_INSTANCE_PAYMENTS_PATH` in ELEFIX): GetInvolved lo reindirizza a
  `/gestione/dashboard?section=pagamenti`.
- Dopo un cambio `live`/`test` il team ELEFIX deve ricreare il container (la
  publishable key cambia) e l'organizzatore rifà l'onboarding di quella
  modalità.
- In sviluppo locale non c'è ELEFIX: il broker non è raggiungibile e le
  chiamate falliscono. Per provare davvero serve un'istanza locale ELEFIX
  (`.env.elefix`, guida §33), che però non riceve i webhook (il cloud non
  raggiunge il PC).

## Email tramite ELEFIX (per la biglietteria)

Con `ELEFIX_EMAIL_ENABLED=1` (e `ELEFIX_BASE_URL`, `ELEFIX_INSTANCE_SLUG`,
`ELEFIX_INSTANCE_AUTH_TOKEN` presenti) `EMAIL_BACKEND` diventa
`backend.elefix_email.ElefixEmailBackend`: ogni `send_mail` /
`EmailMultiAlternatives` di Django va a

    POST {ELEFIX_BASE_URL}/api/v1/mailer/instances/{slug}/send/

ELEFIX spedisce dal suo dominio verificato; l'app sceglie solo il nome del
mittente (display name di `from_email`, es. `Bus Thorror <noreply@…>`: conta
solo il nome) e il `reply_to`. Allegati (PDF del biglietto) come tuple Django
`(nome, bytes, mimetype)`: massimo 10 MB l'uno, 25 MB in tutto.

- Biglietti, conferme d'ordine, reset password = `category: account`
  (default): sempre consentite, gratuite. Il biglietto senza cui non si entra
  è un'email `account`.
- Promemoria e cortesie = `notification`: header
  `X-Elefix-Email-Category: notification` sull'`EmailMessage`. Servono l'add-on
  "Servizio email" (`EMAIL_NOTIFICATIONS_ENABLED=1`); senza, ELEFIX risponde 403
  `addon_required` (eccezione `ElefixEmailError` con `.code`): non è un errore,
  è il fallback (niente email, l'informazione resta nell'area utente).
- Limiti: 30/min e 1000/giorno per istanza (429 con `retry_after_seconds`):
  per l'invio massivo dei biglietti serve una coda con ritmo controllato.
- Mittente di default: `DEFAULT_FROM_EMAIL`, altrimenti
  `ELEFIX_EMAIL_FROM_DEFAULT`.
- Con `ELEFIX_ENVIRONMENT=staging` le email vanno mandate solo a indirizzi di
  prova (guida §36.4): la coda manda solo a `STAGING_EMAIL_ALLOWLIST` e
  `@example.test`, e così il filtro davanti a ogni altra email di Django.
- **Password dimenticata**: `POST /api/auth/password-reset/` mette in coda una
  riga `OutboxEmail` di tipo `password_reset` (solo se l'account esiste e
  è attivo; la risposta è sempre la stessa). Il link
  `{FRONTEND_URL}/reimposta-password?token=…` nasce all'invio, dura
  `PASSWORD_RESET_MINUTES` (60) e vale una volta; l'email va sempre come
  `category: account`, qualunque sia `BIGLIETTERIA_EMAIL_CATEGORY`. Cambiata la
  password, i JWT emessi prima non valgono più (`backend/auth_tokens.py`).
  Limiti: `AUTH_RATE_RESET_IP` (10/ora) e `AUTH_RATE_RESET_EMAIL` (3/ora).

## Staging: anonimizzazione dei dati

Se GetInvolved passa ai rami (guida §36) e dallo staging si chiede «Copia i
dati dalla produzione», ELEFIX esegue `python manage.py elefix_anonymize` nel
container dello staging dopo ripristino e migrate. Il comando
(`api/management/commands/elefix_anonymize.py`) riscrive utenti
(`utente-<id>@example.test`), organizzatori, titolari, email degli ordini, id
Stripe, dati di pagamento dei PR, nickname e IP dei giochi, e cancella coda
email, pass Wallet e sessioni, in una transazione. Fuori dallo staging rifiuta
di partire (`--force` solo su un DB di prova). Password: tutte uguali a
`STAGING_ANONYMIZE_PASSWORD` (segreta, `extra_env` dello staging) oppure
inutilizzabili. Un campo personale nuovo in un modello fa fallire
`backend/tests_elefix_servizi.py` finché non è aggiunto al comando.

## Indirizzi: add-on Google Maps

Il campo "Luogo" degli eventi nel pannello suggerisce gli indirizzi con Google Places, tramite l'add-on **Google Maps**
di ELEFIX (guida §25). La chiave Google sta in ELEFIX: GetInvolved non ne ha e
non chiama mai Google. Il browser non può avere il token dell'istanza, quindi
fa da tramite il backend (`backend/luoghi/`, contratto in `luoghi/elefix.py`):

| Nostra API (solo staff, login del pannello) | Chiama su ELEFIX (`X-Elefix-Auth-Token`) |
|---|---|
| `GET /api/luoghi/stato/` → `{attivo, stato}` | niente: legge `GOOGLE_MAPS_ENABLED` e gli URL |
| `GET /api/luoghi/suggerimenti/?q=&session=` → `{suggerimenti: [{place_id, description, main_text, secondary_text}], session}` | `GET {GOOGLE_MAPS_AUTOCOMPLETE_URL}?q=&session=&lang=it&region=it` |
| `GET /api/luoghi/dettaglio/?place_id=&session=` → `{formatted_address, route, street_number, postal_code, locality, province, region, country, country_code, lat, lng, place_id}` | `GET {GOOGLE_MAPS_PLACE_URL}?place_id=&session=&lang=it` |

- **Costi** (guida §25.6): il componente `shared/src/components/AddressAutocomplete.tsx`
  aspetta 300 ms dall'ultimo tasto e almeno 3 caratteri, usa lo stesso `session`
  (UUID) per tutta la digitazione e per il dettaglio, chiesto solo quando si sceglie
  un suggerimento, poi ne genera uno nuovo: Google fattura una sessione per indirizzo
  scelto. ELEFIX aggiunge cache e il filtro su "via", "viale"…
- **Errori**: timeout di 5 secondi verso ELEFIX. `403 addon_required` e
  `503 config_error` (ELEFIX senza chiave) → nostro `503 non_attivo`, e per 5 minuti
  non si richiama ELEFIX; `429 global_quota_exhausted` (tetto globale di ELEFIX) →
  `429 quota_esaurita`; rete, token, `502 places_error` → `502 non_disponibile`.
  Limite per utente: `LUOGHI_RATE` (default 120/min).
- **Senza add-on** (`GOOGLE_MAPS_ENABLED` diverso da `1`, URL o token mancanti): il
  campo resta un testo semplice con la nota "la ricerca degli indirizzi non è
  attiva"; l'evento si salva senza coordinate.
- Sotto i suggerimenti compare "Powered by Google" (regole di Google per i
  suggerimenti mostrati senza mappa).

**Da attivare su ELEFIX** per un'istanza:
1. Chiave Google Maps Platform con *Places API (New)* in **Impostazioni →
   Integrazioni → Google Maps** (o env `GOOGLE_MAPS_API_KEY` di ELEFIX), con "Test
   connessione".
2. Add-on `google_maps` all'istanza (fase 1 solo a mano dall'admin ELEFIX:
   assegnazione `manual_grant`). ELEFIX ricrea il container con le `GOOGLE_MAPS_*`.
3. Facoltativo: tetti giornaliero/mensile in **Gestione Add-On → Google Maps**.

Le env arrivano dal layer core: non vanno dichiarate in `elefix.yaml`.

## Add-on documenti: fatture, bonifici, liberatorie, spese

Quattro add-on a pagamento di ELEFIX (guida "Servizi e Add-on"), ognuno con il suo
percorso manuale quando non è attivo, come chiede la regola del fallback: la pagina
non sparisce, fa le stesse cose con più passi a mano. Le chiavi dei provider
(openapi.com, Enable Banking, Anthropic) restano su ELEFIX: il container ha solo flag e
URL dei broker (layer core, non vanno in `elefix.yaml`) e parla con
`X-Elefix-Auth-Token`. Le chiamate di ELEFIX all'istanza arrivano su percorsi fissi e si
verificano con token + `X-Elefix-Signature` (HMAC del corpo, `backend/addon_comuni.py`).
Documenti firmati e foto degli scontrini stanno nel **database** (`BinaryField`): mai
in `/media/`, che è pubblica, e così sono nel backup notturno di ELEFIX. Un add-on che
passa a `locked` blocca solo la creazione: fatture, PDF firmati e foto restano
leggibili. Permessi del pannello: solo Super Admin in partenza.

| Add-on (guida) | App, API | Con l'add-on | Senza (fallback) | Permesso |
|---|---|---|---|---|
| Fatturazione elettronica SDI `invoicing_sdi` (§16) | `backend/fatture/`, `/api/fatture/` | lo staff emette la fattura allo SDI dal pannello; esiti SDI su `/api/v1/invoicing/event/`; nota di credito TD04 dopo un rimborso | il cliente scarica il **documento di cortesia non fiscale** (PDF); lo staff emette col gestionale e "segna come emessa" (con il numero), idem per la nota di credito | `invoices.manage` |
| Open Banking `open_banking` (§28) | `backend/bonifici/`, `/api/bonifici/` | ELEFIX legge gli accrediti del conto collegato (8, 13, 18) e li manda a `/api/v1/banking/internal/transactions/`: causale e importo giusti = biglietti emessi | lo staff vede il bonifico in banca e "segna come pagato" | `payments.bank_transfers` |
| Firma elettronica SES `signature` (§27) | `backend/liberatorie/`, `/api/liberatorie/` | il titolare firma online con un codice OTP via email; PDF firmato su `/api/v1/core/signature/callback/` (o rilettura con "Ho firmato: aggiorna") | scarica il PDF, lo firma a mano, carica foto o scansione; lo staff approva o rifiuta | `releases.manage` |
| AI analisi documenti `ai` (§30) | `backend/spese/`, `/api/spese/` | dalla foto dello scontrino l'AI propone importo, esercente e data (modalità assistiva: il campo resta modificabile, la proposta resta accanto) | importo scritto a mano, stessa pagina | `expenses.manage` |

### Fatture

- **Richiesta**: al checkout ("Mi serve la fattura", campo `fattura` di
  `POST /api/biglietteria/checkout/`, controllato prima di riservare i posti) o dopo,
  dalla pagina d'ordine (`PUT /api/fatture/ordini/<id>/`). Azienda: ragione sociale,
  P.IVA (11 cifre), codice destinatario (7) o PEC; privato: nome e cognome, codice
  fiscale; indirizzo, CAP, comune, provincia. Si corregge finché non è emessa (o dopo
  uno scarto SDI).
- **Righe**: una per fascia e prezzo pagato (sconti PR già ripartiti), prezzi IVA
  inclusa con `FATTURE_ALIQUOTA_IVA` (default 22): l'imponibile si ricava. Solo i
  biglietti validi; i rimborsi dopo la fattura vanno in nota di credito (filtro "da
  stornare" nel pannello).
- **Broker** (`fatture/elefix.py`): `POST invoices/` (bozza, idempotente sull'ordine) →
  `invoices/<id>/submit/`; `invoices/<id>/pdf/` dà un URL di 5 minuti che il pannello e
  il sito aprono (`GET .../pdf/` risponde `{"url"}`); `invoices/<id>/credit-note/`. La
  guida dà questi endpoint come contratto target (fase 1B): se cambiano, cambia solo
  questo file.
- **Non è il titolo fiscale**: SIAE / registratore restano un'altra cosa
  (`biglietteria/fiscale.py`).

### Bonifici

- **Impostazioni** (pannello, sezione Bonifici): "Offri il bonifico al checkout",
  intestatario, IBAN, banca, giorni per pagare (1-14, default 3). Senza IBAN il
  bonifico non compare.
- **Ordine**: `metodo: "bonifico"` al checkout. L'ordine tiene i posti per i giorni
  scelti (stessa capienza e stesso limite di ordini aperti per account degli ordini
  con carta), `payment_provider = "bonifico"`, e la risposta ha IBAN, importo e
  causale `BIGLIETTI <codice ordine>`; la pagina d'ordine li mostra con "Copia". Alla
  scadenza i posti si liberano come per la carta.
- **Abbinamento**: si cerca il codice dell'ordine (8 caratteri) nella causale. Importo
  e valuta uguali al totale → `confirm_payment` della biglietteria, come la carta (lock
  sull'evento, idempotenza su `bonifico:<external_id>`). Importo diverso, più ordini,
  ordine già pagato: "da verificare" nel pannello, che lo abbina a mano o lo ignora.
  Arrivato dopo la scadenza: biglietti se ci sono ancora posti, altrimenti l'ordine va
  "da rimborsare".
- **Conto**: "Collega il conto" (banca → consenso in banca → ritorno su
  `/impostazioni/banca`, che porta alla sezione), "Leggi i movimenti ora", "Scollega";
  avviso 14 giorni prima che scada il consenso (90-180 giorni).
- **Rimborsi** di un ordine pagato con bonifico: la biglietteria registra il rimborso,
  il bonifico di ritorno lo fa l'organizzazione dalla sua banca.
- Arrivano tutti gli accrediti del conto, anche quelli che non c'entrano: si tengono
  importo, data, causale e ordinante (per l'idempotenza e il controllo), non il
  movimento grezzo.

### Liberatorie

- Per evento (pannello, sezione Liberatorie): liberatoria **foto e video** (anche per
  le foto del contest dei travestimenti) e **consenso del genitore** se l'evento ammette
  minorenni. I testi di partenza (`liberatorie/testi.py`) sono **segnaposto da far
  rivedere a un legale**, con i dati dell'organizzazione tra [quadre]; ogni firma
  conserva il testo esatto firmato.
- Sulla pagina d'ordine, per ogni biglietto: "Compila e firma" (nome, cognome, email;
  cellulare e codice fiscale facoltativi; per il minore nome e data di nascita).
- Con l'add-on: PDF con il riquadro "Firma" e la sua posizione mandata al provider
  (`signatures`, da verificare sul sandbox: la guida dice di calibrarla), OTP via email;
  il cellulare va solo in E.164 di un cellulare (`cellulare_e164`).
- Senza add-on, o se la firma online non parte: stesso PDF da scaricare, firmare e
  ricaricare (PDF, JPG o PNG, 10 MB), "in verifica" finché lo staff non approva.

### Spese dell'evento

- Pannello, sezione Spese: incassi netti della biglietteria (pagamenti meno rimborsi),
  totale spese, margine; spese per categoria; ogni spesa con la foto dello scontrino.
- Con l'add-on la foto si legge appena scelta (`POST /api/spese/analizza/`), il
  risultato precompila i campi con "controlla l'importo"; salvando si registra anche
  la proposta, legata con una firma alla stessa foto (`proposta`). Limite per utente
  `SPESE_AI_RATE_MINUTO` (3/min) e `SPESE_AI_RATE_GIORNO` (30/giorno), oltre ai tetti di
  ELEFIX. Ogni errore (422 illeggibile, 429, 502, 403) torna all'inserimento a mano.

### Da attivare su ELEFIX

1. **Fatture**: il proprietario attiva l'add-on e registra il cedente (P.IVA,
   regime) dal portale ELEFIX, `/client/invoicing/setup/<slug>`; poi
   `INVOICING_ENABLED=1`. Prima di emettere: aliquota e regime IVA degli ingressi
   (`FATTURE_ALIQUOTA_IVA`) col commercialista, `FATTURE_CEDENTE` per il documento di
   cortesia.
2. **Open Banking**: grant manuale del team (card «Assegnazione Add-on» → Open Banking),
   ambiente sandbox o live nella card «Open Banking» (ricrea il container), poi dal
   pannello "Collega il conto". Il redirect di Enable Banking è di ELEFIX.
3. **Firma**: add-on `signature` con le credenziali OpenAPI dell'ambiente su ELEFIX;
   provare una firma sul sandbox per controllare dove cade il segno.
4. **AI**: chiave Anthropic su ELEFIX (`PUT /api/v1/ai/admin/config/`) prima di attivare
   l'add-on `ai` (senza chiave `ELEFIX_AI_ENABLED` resta 0).

Dopo ogni attivazione ELEFIX ricrea il container con le env nuove: niente da fare nel
prodotto.

### Nexi XPay (guida §8.7)

Non è un add-on del listino ma un **fornitore di pagamento alternativo a Stripe**:
serve solo a chi ha già un terminale Nexi XPay (il team inserisce la chiave API del
cliente nella pagina istanza e accende «Usa Nexi»). Per usarlo servirebbero un
gateway `nexi` nella biglietteria (`GET .../nexi/`, sessione `payments/`, `finalize/`,
esito via lo stesso `payment-update` di Stripe con `provider: "nexi"`) e la pagina di
pagamento con gli iframe XPay Build. Non integrato: Stripe copre gli incassi con carta.
## Comunicazione e app: WhatsApp, App Android, App per Windows, Accedi con Google

Quattro servizi ELEFIX, ognuno col suo fallback (guida, "Regola di design: fallback
obbligatorio senza add-on"). Codice: `backend/comunicazione/` (WhatsApp, push, avvisi,
coda delle notifiche), `backend/accesso_social/` (login Google), `shared/src/elefixApp/`
(gusci nel web), `mobile/` e `desktop/` (gusci), `mobile-android.yml` e
`desktop-windows.yml` (build lanciate da ELEFIX, mai a mano; per ora in
`ci/github-workflows/`, vedi "Da attivare su ELEFIX"). Nel pannello: sezione
**Avvisi e app** (permesso `comms.manage`, solo Super Admin in partenza) con un riquadro
per add-on, stato letto dalle env dell'istanza.

### Cosa arriva a chi ha il biglietto

| Momento | Sul sito (sempre) | App Android (`android_app`) | WhatsApp (`whatsapp`) | Email |
|---|---|---|---|---|
| Ordine pagato | pagina dell'ordine, profilo | push "Biglietti confermati" → `/ordini/<id>` | modello `WHATSAPP_TEMPLATE_ORDINE` | email dei biglietti (`account`, sempre, come prima) |
| Giorno prima, dalle `COMUNICAZIONE_PROMEMORIA_ORA` (18:00) | conto alla rovescia | push "Domani: …" | modello `WHATSAPP_TEMPLATE_PROMEMORIA` | di cortesia (`notification`) solo se push e WhatsApp non sono arrivati e c'è il Servizio email |
| Avviso dello staff (cambio d'orario, d'ingresso, altro) | in cima alla pagina dell'evento e dell'ordine | push col titolo | modello `WHATSAPP_TEMPLATE_AVVISO` | come sopra |
| "Il cancello è aperto" | in cima alla pagina dell'evento, solo il giorno della festa | push a chi deve ancora entrare | — | — |

La coda è `comunicazione.Notifica` (una riga per persona e momento, chiave unica:
segnali e job possono ripetersi senza doppioni), processata dal job
`comunicazione_invia` ogni 30 s (`manage.py invia_notifiche` a mano). Ogni canale scrive
il suo esito (`inviata`, `non_attivo`, `nessun_consenso`, `nessun_dispositivo`,
`staging`, `modello_non_approvato`, …): un nuovo tentativo (1, 4, 16, 64, 256 minuti,
massimo 6) non rimanda ciò che è partito. Se ELEFIX non risponde ci si ferma per quel
giro (§26.4). Le email di cortesia stanno nel budget del broker insieme alla coda dei
biglietti (`BIGLIETTERIA_EMAIL_PER_MINUTE`/`_PER_DAY`). Sullo staging
(`ELEFIX_ENVIRONMENT=staging`) push e WhatsApp partono solo verso `@example.test` e
`STAGING_EMAIL_ALLOWLIST`. Il promemoria (job `comunicazione_promemoria`, ogni 15
minuti) parte appena si entra nella finestra "giorno prima all'ora scelta → inizio
della festa": con l'istanza addormentata recupera al risveglio (§35.2). I due job si
spengono con `COMUNICAZIONE_SCHEDULER_ENABLED=0`.

### WhatsApp Business (guida §18, add-on `whatsapp`)

- **Consenso**: sulla pagina dell'ordine e in Profilo → "Notifiche e app", numero
  (normalizzato in E.164, i cellulari italiani anche senza +39) e casella **vuota di
  default** col testo del consenso (versione in `ContattoWhatsApp.consenso_versione`).
  Si revoca dal profilo o rispondendo STOP. API: `GET/PUT/DELETE /api/comunicazione/whatsapp/`.
- **Invio**: relay `POST {ELEFIX_BASE_URL}/api/v1/billing/instances/<slug>/whatsapp/send/`,
  solo modelli approvati (messaggi proattivi), timeout 10 s, client in
  `comunicazione/whatsapp.py`. `403 no_addon / addon_locked / signup_pending` = stato di
  business: per 5 minuti non si richiama ELEFIX.
- **Collegare il numero** (`WHATSAPP_STATUS=pending_signup`): nel pannello "Connetti il tuo
  numero WhatsApp" chiama `signup-init` al clic (lo state vale 15 minuti) e manda il
  browser all'Embedded Signup di ELEFIX, che torna su
  `/gestione/dashboard?section=comunicazione&whatsapp_signup=ok`. Modalità `migration`
  (default): il numero lascia l'app WhatsApp Business del telefono.
- **In arrivo**: `POST /api/v1/chat/whatsapp/inbound/` (percorso fisso), token e firma
  HMAC come i pagamenti, prima il budget per IP sui fallimenti e il tetto di 64 KB (§24.9);
  dedup per `message.id`, STOP/BASTA/ANNULLA revocano il consenso. Echo e storico
  (solo modalità coesistenza) non servono e non ci sono.
- **Senza add-on**: il sito non mostra il consenso; conferme ed eventuali avvisi
  restano email e sito.

#### Modelli WhatsApp

Da registrare e far approvare su WhatsApp Manager di Meta (categoria "utilità", lingua
`it`), coi nomi delle env:

| Env (default) | Variabili, nell'ordine | Esempio di testo |
|---|---|---|
| `WHATSAPP_TEMPLATE_ORDINE` (`biglietti_confermati`) | evento, quanti biglietti, link dell'ordine | "{{1}}: {{2}} confermati. Li trovi qui: {{3}}" |
| `WHATSAPP_TEMPLATE_PROMEMORIA` (`promemoria_festa`) | evento, data, ora, luogo, link | "Domani è {{1}}: {{2}} alle {{3}}, {{4}}. I tuoi QR: {{5}}" |
| `WHATSAPP_TEMPLATE_AVVISO` (`avviso_evento`) | evento, titolo, testo, link | "{{1}} — {{2}}. {{3}} Dettagli: {{4}}" |

`WHATSAPP_TEMPLATE_LINGUA` (`it`) deve combaciare con la lingua registrata. Un modello non
approvato dà l'esito `modello_non_approvato` e non si ritenta.

### App Android (guida §26, add-on `android_app`, capability `push`)

- **Guscio** `mobile/` (Capacitor generico, copia di quello dei prodotti a catalogo):
  carica `SITE_URL`, User-Agent `ElefixApp/<versionCode>`, splash scuro nascosto dal
  sito, plugin locali (aggiornamento in-app, download, screenshot per il widget,
  fotocamera), `@capacitor/app` + intent-filter sullo schema `${applicationId}` per il
  rientro del login Google. Build: pulsante "Build APK" della pagina istanza di ELEFIX,
  che lancia `mobile-android.yml` e ricarica l'APK firmato; mai a mano.
- **Push**: il sito, dentro l'app, chiede il permesso dopo il login e manda il token
  FCM a `POST /api/push/devices/` (al logout `/api/push/devices/unregister/` prima di
  togliere i token); il backend lo inoltra a ELEFIX con l'indirizzo interno e ne tiene
  solo l'impronta (`DispositivoPush`). Tocco sulla notifica → `data.url`.
- **Gate** (`shared/src/elefixApp/GuscioGate.tsx`): dentro l'app chiede a
  `{ELEFIX_PUBLIC_BASE_URL}/api/v1/push/instances/<slug>/app-active/` (indirizzo
  pubblico, regola zero §26.0) all'avvio e ogni 30 minuti; cache di 30 minuti, blocca
  se l'add-on è revocato, al primo avvio senza rete dice quale indirizzo non risponde;
  il gate della versione propone l'APK nuovo solo con dati validi (fail-open sempre).
  Nel browser non fa niente. Lo scanner del pannello non si blocca per la rete.
- **PDF**: nell'app i PDF dei biglietti escono da un link firmato di 5 minuti
  (`POST /api/comunicazione/app/link-pdf/` → `GET /api/comunicazione/app/pdf/<token>/`,
  `attachment`), perché il sito usa i JWT e una navigazione non può mandarli (§26.14-bis).
- **Installazione**: Profilo → "Notifiche e app" e il riquadro del pannello incorporano
  l'embed di ELEFIX `/api/v1/push/embed/install-app/<slug>/`.
- **Senza add-on**: il sito dal telefono fa tutto; notifiche = email e avvisi sul sito.

### App per Windows (guida §31, add-on `desktop_app`, capability `desktop`)

- **Guscio** `desktop/` (Tauri generico), pensato per **cassa e scanner**: si apre su
  `/gestione/` (`START_PATH` dello script di prepare), User-Agent
  `ElefixDesktop/<versione>`, aggiornamento automatico all'avvio e ogni ora (solo con la
  chiave dell'updater), log su file se l'avvio fallisce, icona di default nel repo.
  Build: "Build installer" della pagina istanza di ELEFIX (`desktop-windows.yml`).
- Nel web: stesso gate (`/api/v1/desktop/instances/<slug>/app-active/`), salvataggio dei
  PDF e del CSV dei PR col ponte (`saveFile`), interruttore "Apri l'app all'accensione di
  questo PC" nel Profilo del pannello (stato riletto da Windows).
- **Senza add-on**: il pannello dal browser. Il login Google funziona anche qui (WebView2
  naviga Google e torna nella stessa finestra).

### Accedi con Google (guida §29, servizio gratuito, capability `social_login`)

- Pulsante in `/login` e `/register` del sito solo se `GET /api/v1/auth/social/config/`
  dice `enabled` (ELEFIX inietta `SOCIAL_LOGIN_ENABLED=1` solo se la versione in uso
  dichiara la capability e il team ha configurato il client Google). La password resta.
- Giro: link a `${SOCIAL_LOGIN_BASE_URL}google/init/?audience=instance&slug=…&next=…` →
  Google → `GET /api/v1/auth/social/complete/?a=<asserzione>` (HMAC con
  `ELEFIX_INSTANCE_AUTH_TOKEN`, 5 minuti, slug ed `email_verified` controllati) →
  `/accesso-google#codice=<monouso, 120 s>` → `POST /api/v1/auth/social/exchange/` →
  JWT. Il codice sta nel fragment: non arriva ai server né ai log.
- **Policy** `jit` (manifest `social_login_policy: jit`, registrazione aperta): chi non ha
  un account lo riceve col ruolo Base; `SOCIAL_LOGIN_ALLOWED_DOMAINS` filtra i domini;
  `SOCIAL_LOGIN_DEFAULT_ROLE` vale solo se è un ruolo da cliente (mai il pannello per
  errore). Un override `match` dal pannello ELEFIX accetta solo account esistenti.
- **Account esistenti** (stessa email, verificata da Google): si entra e si collega
  l'identità Google (`IdentitaSocial`, dal secondo accesso conta il `sub`). Se nessuno
  aveva mai dimostrato di leggere quella casella (nessun link monouso usato), la
  password dell'account viene annullata (e con lei i token emessi), il consenso WhatsApp
  revocato e i telefoni scollegati: chi l'aveva registrato con l'email di un altro non
  entra più (§24.9). La pagina lo dice; la password si rifà con "Password dimenticata?".
- **Dentro l'app Android** (§29.12): il giro passa da Chrome; il sito mette
  `elefix_app=<S256(verifier)>` nel `next`, il completamento rimanda a
  `<ANDROID_APP_ID>://auth/social?code=…` e l'app apre
  `GET /api/v1/auth/social/app/?code=&v=<verifier>`, che verifica e riparte dal codice
  del browser nella WebView. Senza `ANDROID_APP_ID`: `app_handoff_unavailable`.
- Staff compreso: il login è uno solo e dopo l'accesso lo staff va al pannello.

### Da attivare su ELEFIX

0. **Nel repo, una volta** (App Android e app per Windows): i due workflow stanno in
   `ci/github-workflows/` perché il branch è stato pubblicato con un token senza lo
   scope `workflow`. In un solo commit: `git mv ci/github-workflows/*.yml .github/workflows/`
   e `- push`, `- desktop` sotto `capabilities` in `elefix.yaml`; push con un token che
   può scrivere i workflow (`gh auth refresh -h github.com -s workflow`). Prima di questo
   ELEFIX rifiuta la grant di `android_app`/`desktop_app` (capability assente): è voluto,
   un "Build APK" senza workflow finirebbe in un 502 senza spiegazioni (§26.8).
1. **Google**: Integrazioni → Login Google (client OAuth del team), poi aggiornare
   l'istanza alla versione con `social_login` (un recreate non basta, §29.11).
2. **WhatsApp**: add-on `whatsapp` dal portale cliente; poi "Connetti il tuo numero" nel
   pannello; far approvare i tre modelli su Meta.
3. **App Android**: grant manuale `android_app` (fase 1), poi "Build APK"; esportare
   subito il `.jks` di backup.
4. **App per Windows**: grant manuale `desktop_app`, fissare `DESKTOP_APP_ID` prima della
   prima build, poi "Build installer"; certificato e chiave updater sono del team.
5. **Servizio email** (facoltativo): serve solo per le email di cortesia di fallback.

## Pubblicare una nuova versione a catalogo

Una tantum (team ELEFIX): `/catalog/new` con slug `getinvolved`, repo
`Xp67/GetInvolved`, PAT GitHub fine-grained (Contents e Metadata in sola
lettura), `registry_image` = `registry.local/getinvolved`.

Per ogni versione:

```sh
# 1. CHANGELOG.md: nuova sezione "## [vX.Y.Z] - AAAA-MM-GG" con "### Riepilogo"
# 2. verifiche
cd backend && .venv/Scripts/python manage.py test && .venv/Scripts/python manage.py makemigrations --check --dry-run && cd ..
node backend/giochi/tests/js/sdk.test.mjs
cd admin && npm run build && cd ../client && npm run build && cd ..
# 3. tag semver e push
git tag vX.Y.Z
git push --follow-tags
```

Poi su ELEFIX: pagina del prodotto → **Sync ora** (oppure il sync notturno)
→ nuova `ProductVersion`. Le istanze non si aggiornano da sole: dalla pagina
dell'istanza → **Aggiorna** alla versione nuova. ELEFIX costruisce l'immagine
(se non c'è nel registry), lancia il migrate in un container usa e getta con
l'immagine nuova, poi ricrea il container dell'app.

Prima di un aggiornamento durante la prevendita: è un riavvio di pochi
secondi, ma va fatto fuori dai picchi (apertura early bird) e mai la sera
della festa.

## Collegare busthorror.com

Lato codice non c'è niente da fare. Dal portale ELEFIX, pagina dell'istanza →
dominio:

1. Modalità **BYO** (il dominio è già dell'utente): ELEFIX mostra il CNAME da
   creare sul DNS di `busthorror.com` e lo verifica. Per `www` un secondo
   record (o un redirect sul DNS/Cloudflare verso l'apex).
2. Quando la verifica passa (`ACTIVE`), ELEFIX aggiunge il dominio al tunnel
   Cloudflare e ricrea il container: `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` e
   `SITE_URL=https://busthorror.com` arrivano da soli; origini CSRF, canonical
   e og:url seguono.
3. Widget feedback: aggiungere `https://busthorror.com` agli
   `allowed_origins` del progetto ELEFIX (ELEFIX aggiunge da solo solo il
   subdominio).
4. Stripe: l'URL del webhook è di ELEFIX, non cambia col dominio.
5. Controllo: `curl -s https://busthorror.com/api/health` e un'anteprima di
   condivisione (es. debugger di Facebook/LinkedIn) su `/` e su un evento.

Finché il dominio è `pending`, `SITE_URL` resta il subdominio ELEFIX.

## La prima volta (istanza nuova)

1. Prodotto a catalogo e almeno una versione (sopra).
2. ELEFIX → Istanze → Nuova: prodotto `getinvolved`, progetto ELEFIX
   collegato (serve al widget), slug (es. `busthorror`).
3. `extra_env` dell'istanza: `SITE_NAME`, `SITE_DESCRIPTION`,
   `SITE_OG_IMAGE`, eventuale `SENTRY_DSN`; poi **Ricrea container**.
4. Attesa del provisioning: build, DB, Redis, app, healthcheck, migrate.
5. **Primo amministratore: lo fa ELEFIX col magic-link** (guida §10).
   Finito il provisioning, ELEFIX genera un token ed esegue nel container

   ```sh
   python manage.py issue_magic_link --email <owner_email> --token <token> --days 7
   ```

   Il comando crea l'account del proprietario (o ritrova quello con la stessa
   email) col ruolo **Super Admin** (più `is_staff`/`is_superuser`, per
   `/admin/`), senza password; salva lo sha256 del token con la scadenza e
   chiude i link precedenti per la stessa email. Stampa una riga, senza token:

   ```
   issue_magic_link ok: email=owner@example.com account=creato scade=2027-01-03T12:00:00Z
   ```

   ELEFIX guarda solo il codice d'uscita (diverso da 0 = errore, con l'output
   nell'onboarding dell'istanza) e manda al proprietario l'email con
   `https://<dominio>/setup-account?token=<token>`. Lì il proprietario sceglie
   la password (stessi controlli di `AUTH_PASSWORD_VALIDATORS`), entra subito e
   arriva su `/gestione/`; l'istanza chiama
   `POST {ELEFIX_BASE_URL}/api/v1/instances/onboarding-callback/`. Se la
   chiamata si perde, ELEFIX ogni 10 minuti chiede
   `GET /api/v1/users/onboarding/status/?email=` (vero quando il proprietario ha
   una password ed è Super Admin). Link scaduto o perso: **Reinvia** l'invito
   dal portale ELEFIX (un nuovo link chiude il precedente); se il proprietario
   ha già una password, usa "Password dimenticata?" su `/login`.
   Senza ELEFIX (sviluppo, istanza esterna) il primo admin resta a mano:
   ```sh
   docker exec -it inst_<slug>_app python manage.py createsuperuser
   ```
6. **Ruolo Base**: chi si registra sul sito riceve il ruolo `Base`, che di
   default ha `events.create` (GetInvolved nasce multi-organizzatore). Su
   busthorror.com un cliente qualsiasi potrebbe creare e pubblicare eventi
   e incassarli sul conto Stripe dell'istanza. Prima di aprire le vendite:
   pannello → Ruoli → `Base` → togliere `events.create`, `events.edit_own`,
   `events.delete_own` (TODO nel codice: un'impostazione per istanza).
7. Dominio (sopra), poi immagine social in `/media/` se serve.
8. Pagamenti: onboarding Stripe dell'organizzatore dal pannello (sezione
   Pagamenti, permesso `payments.manage`) e scelta `live`/`test` del team ELEFIX.
9. Verifiche: `/api/health` 200, home e una pagina evento ricaricate a mano,
   `/gestione/dashboard` ricaricata, pulsante del widget visibile nel
   pannello e assente sul sito, un'email di prova.

## Comandi utili sull'istanza

```sh
docker logs -f inst_<slug>_app                                    # log app + scheduler
docker exec inst_<slug>_app curl -s localhost:8000/api/health     # healthcheck
docker exec inst_<slug>_app python manage.py showmigrations       # stato migrazioni
docker exec inst_<slug>_app python manage.py run_scheduler --once # un giro dei job
docker exec inst_<slug>_app env | grep -E 'WIDGET_|SITE_URL|ELEFIX_EMAIL'   # env attuali
```

Backup: lo fa ELEFIX (`pg_dump` notturno, ripristino dal portale team). **Il
volume media non è nel backup ELEFIX**: locandine e loghi vanno salvati a parte
(TODO: copia periodica di `inst_<slug>_media`).

## Noti, da valutare

Problemi minori trovati nella revisione di sicurezza e correttezza, lasciati
così di proposito (nessuno blocca la vendita):

- **Rimborso parziale dalla dashboard Stripe:** `refunds.apply_gateway_refund`
  aggiorna gli importi ma non sa quali biglietti sono rimborsati, quindi non
  annulla biglietti né storna le provvigioni PR. Un rimborso totale le storna.
  I rimborsi vanno fatti dal pannello (Ordini e rimborsi), che sa quali
  biglietti annullare.
- **Regola dello sconto PR letta all'emissione:** il totale dell'ordine è
  fissato al checkout, ma la ripartizione dello sconto sui singoli biglietti
  (`pr.discount_categories`) usa la regola com'è quando arriva il pagamento.
  Se l'organizzatore cambia le fasce scontate nei 30 minuti di mezzo cambiano
  solo i prezzi per biglietto (e quindi i rimborsi parziali per biglietto),
  non quanto si è pagato.
- **Nessuna Content-Security-Policy:** le due SPA, il widget ELEFIX e
  Stripe.js andrebbero elencati in una CSP; oggi ci sono solo `nosniff`,
  `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN` e HSTS.
- **Id dell'organizzatore nell'API pubblica:** `GET /api/vetrina/` (l'evento in
  vetrina) espone `organizer` (id numerico) e `organizer_name`. Nessun altro
  dato personale, ma l'id non serve al sito.

## File e codice legacy

Restano nel repo ma ELEFIX non li usa: `docker-compose.yml` (vecchio
self-hosting con `api.`/`admin.` su sottodomini separati: non funziona più col
pannello su `/gestione/`), `backend/Dockerfile`, `admin/Dockerfile`,
`client/Dockerfile`, `backend/Procfile`, `backend/app.yaml` (App Engine, punta a
un modulo che non esiste). Il vecchio `api/services/google_wallet.py` (Google
Secret Manager) è stato tolto: Google Wallet passa dall'add-on ELEFIX.
