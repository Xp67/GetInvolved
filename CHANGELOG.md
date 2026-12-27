# Changelog

Formato letto da ELEFIX al sync di ogni tag: una sezione `## [vX.Y.Z]` per
versione, con `### Riepilogo` per le note mostrate nel catalogo.

## [v0.4.0] - 2026-12-27

### Riepilogo
Tutti gli add-on qui sotto restano **spenti finché non li attivi sul portale
ELEFIX**: senza, sito e pannello funzionano come nella v0.3.2.
- **Servizi ELEFIX** nel pannello (solo Super Admin in partenza): ogni add-on
  con lo stato (attivo, non attivo, non disponibile), cosa sblocca, cosa
  succede senza e il link per attivarlo; i servizi gratuiti; i punteggi
  PageSpeed della home da telefono e da computer.
- **Abbonamento Booking** (add-on): una fascia di biglietti si può "prenotare
  ora e pagare all'ingresso"; allo scanner compare l'importo da incassare. Se
  l'abbonamento scade le fasce tornano a pagamento online da sole.
- **Google Business Profile** (add-on): scheda Google dell'organizzatore e
  risposte alle recensioni dal pannello. Dal portale ELEFIX si può anche
  nascondere il pulsante "Aggiungi a Google Wallet".
- **Fatture** (add-on Fatturazione elettronica): chi compra chiede la fattura
  al checkout o dalla pagina dell'ordine; lo staff la emette allo SDI dalla
  sezione Fatture. Senza add-on: documento di cortesia in PDF e fattura dal
  proprio gestionale.
- **Bonifico** al checkout, se acceso dalla sezione Bonifici: i posti restano
  tenuti qualche giorno e la pagina dell'ordine mostra IBAN e causale. Con
  l'add-on Open Banking il bonifico si riconosce da solo; senza, lo staff lo
  segna come pagato.
- **Liberatorie** foto/video e consenso dei genitori per evento (testi da far
  rivedere a un legale): firma online con l'add-on Firma, altrimenti PDF da
  firmare e ricaricare.
- **Spese dell'evento** con la foto dello scontrino, totale e margine: con
  l'add-on AI l'importo si legge dalla foto, senza si scrive a mano.
- **Accedi con Google** in accesso e registrazione (servizio gratuito di
  ELEFIX, va acceso sul portale): la password resta. Se un account con quella
  email non era mai stato verificato, la sua vecchia password smette di valere.
- **WhatsApp** (add-on): conferma dei biglietti, promemoria del giorno prima e
  avvisi a chi dà il consenso. **Avvisi** nel pannello (sezione "Avvisi e
  app"): cambio d'orario, d'ingresso, «il cancello è aperto», sempre visibili
  in cima al sito.
- **App Android** (notifiche) e **app per Windows** (cassa e scanner) pronte
  come add-on: per accenderle serve ancora un ultimo passo nel repo
  (workflow e capability, vedi docs/ELEFIX.md).
- Il **database si aggiorna** da solo all'avvio: nuove tabelle per gli add-on,
  nessun dato esistente cambia.

### Added
- App `piattaforma` (servizi ELEFIX): `piattaforma/addons.py` con
  `addon_attivo`, `sezione_visibile`, `mostra_sezione`, `stato`, `panoramica`
  (listing §19, ui-flags §20, cache 60 s, fail-open); API
  `GET /api/elefix/servizi/` e `GET /api/elefix/pagespeed/` (permesso
  `services.view`), `GET /api/elefix/addons/` (pubblica, solo attivo/visibile).
- Google Business Profile (§21): `POST /api/v1/integrations/google-business/`
  `oauth/complete/`, `pull/`, `disconnect-notify/` (`X-Elefix-Auth-Token`);
  API del pannello `/api/elefix/google-business/…` (permesso
  `services.google_business`); modelli `GoogleBusinessConnection` (refresh
  token cifrato con Fernet), `SchedaGoogle`, `RecensioneGoogle` (migrazione
  `piattaforma/0001_google_business`); dipendenza `cryptography`.
- Abbonamento Booking (§17): `TicketCategory.payment_mode` (`online`/`door`,
  migrazione `api/0024_ticketcategory_payment_mode`), ordini `booked` con
  provider `door` (migrazione `biglietteria/0003_prenotazione_paga_ingresso`),
  `pagamento_ingresso` e `da_pagare_cents` nello scanner, `door` nelle
  statistiche, `POST /api/v1/payments/internal/booking-lock-enforce/` (token e
  HMAC), `GET /api/biglietteria/organizer/booking/`.
- Helper condiviso `shared/src/elefixAddons.ts` + `useAddonFlags.ts`, con
  `useAddons()` in `admin/src/elefix/addons.ts` e `client/src/elefix/addons.ts`.
- Pannello: `admin/src/elefix/` (ServiziSection, PageSpeedCard,
  GoogleBusinessCard, BookingModeCard); `elefix.yaml` dichiara le
  `GOOGLE_BUSINESS_*` (guida §21.2).
- App `fatture`, `bonifici`, `liberatorie`, `spese` (migrazioni `0001_initial`),
  API `/api/fatture/`, `/api/bonifici/`, `/api/liberatorie/`, `/api/spese/` e i
  percorsi fissi del contratto ELEFIX `/api/v1/invoicing/event/`,
  `/api/v1/banking/internal/transactions/`, `/api/v1/core/signature/callback/`
  (token + HMAC), ritorno dalla banca su `/impostazioni/banca` (guida §16, §27,
  §28, §30).
- Checkout: `metodo: "bonifico"` e `fattura` (`docs/API_BIGLIETTERIA.md` §4);
  `Order.PROVIDER_BONIFICO` (migrazione `biglietteria/0004_pagamento_con_bonifico`,
  dopo la 0003 del Booking: le scelte di `payment_provider` comprendono `door` e
  `bonifico`), `payment_provider` nell'ordine del cliente,
  `bonifico_available`/`bonifico_days` in `config/`.
- Permessi `invoices.manage`, `payments.bank_transfers`, `releases.manage`,
  `expenses.manage` (solo Super Admin); sezioni del pannello in `admin/src/documenti/`.
- `elefix.yaml`: capability `invoicing`, env `FATTURE_ALIQUOTA_IVA`,
  `FATTURE_CEDENTE`; lette le env del layer core `INVOICING_*`, `OPEN_BANKING_*`,
  `SIGNATURE_*`, `ELEFIX_AI_*`.
- `elefix_anonymize` tratta dati di fatturazione, bonifici ricevuti, liberatorie e
  foto degli scontrini.
- App `comunicazione`: consenso WhatsApp (`/api/comunicazione/whatsapp/`),
  avvisi (`/api/comunicazione/avvisi/`, gestione in `/api/comunicazione/gestione/`),
  coda `Notifica` push → WhatsApp → email di cortesia con esito per canale, job
  `comunicazione_invia` (30 s) e `comunicazione_promemoria` (15 min),
  `manage.py invia_notifiche`, proxy `POST /api/push/devices/` e `unregister/`,
  webhook firmato `POST /api/v1/chat/whatsapp/inbound/`, config dei gusci
  `GET /api/comunicazione/app/`, PDF nelle app da link firmato di 5 minuti.
  Permesso `comms.manage`. Migrazione `comunicazione/0001_initial`.
- App `accesso_social`: `GET /api/v1/auth/social/config/`, `complete/`, `app/`
  (rientro nell'app Android, §29.12) e `POST exchange/` (codice monouso → JWT),
  modello `IdentitaSocial`. Migrazione `accesso_social/0001_initial`.
- Gusci `mobile/` e `desktop/` con i workflow `mobile-android.yml` e
  `desktop-windows.yml` (in `ci/github-workflows/` finché non si dichiarano
  `push`/`desktop`, vedi `ci/github-workflows/README.md`); `shared/src/elefixApp/`
  (gate `app-active`, push, splash, ponti, avvio automatico); pagina
  `/accesso-google`; sezione del pannello `admin/src/comunicazione/`.
- `elefix.yaml`: capability `social_login`, `social_login_policy: jit`, env
  `WHATSAPP_TEMPLATE_*` e `COMUNICAZIONE_*`. `push` e `desktop` si aggiungono
  quando i workflow entrano in `.github/workflows/`.
- `desktop_app` (App per Windows, §31) nel `CATALOGO` di `piattaforma/addons.py`
  e in `ADDON_SLUGS`.

### Changed
- `WalletButton` del sito rispetta le ui-flags di ELEFIX (`google_wallet`); la
  sezione Servizi ELEFIX è nella barra del pannello (`servizi`, permessi
  `services.view` e `services.google_business`).
- Fatture, bonifici, liberatorie, spese, WhatsApp, push, app per Windows e
  Servizio email leggono l'entitlement con `piattaforma.addons.addon_attivo()`
  invece delle env a mano: `*_ENABLED=1` con `*_STATUS=locked` vale "spento".
  Il consenso WhatsApp del sito rispetta anche le ui-flags (`useAddons()`). Testi
  `sblocca`/`fallback`/`dove` degli add-on documenti e comunicazione nel `CATALOGO`.
- `backend/backend/tests_elefix.py`: i test dello scheduler controllano i job
  della biglietteria senza escludere quelli delle altre app.
- `tests_elefix_requisiti.py`: una capability `push`/`desktop`/`social_login`
  senza il suo guscio o codice fa fallire i test (prima erano vietate).

### Fixed
- Checkout: un ordine di sole fasce "paga all'ingresso" non diventa un ordine
  con bonifico anche se il bonifico è acceso; il sito non lo propone per quelle
  fasce.

### Security
- Accedi con Google: un account esistente con la stessa email ma mai verificata
  perde la password (`set_unusable_password`, i JWT già emessi decadono), il
  consenso WhatsApp e i telefoni collegati, così chi l'aveva creato con l'email
  di un altro non ci entra.
  Il ruolo dei nuovi account (`SOCIAL_LOGIN_DEFAULT_ROLE`) si applica solo se è
  un ruolo da cliente, mai Super Admin o ruoli con permessi dello staff.
- Restano invariate le regole della v0.3.2: `/api/user/profile/` non accetta
  `role_ids`, `password`, `email`; `/api/users/<id>/` scrive solo `role_ids`.

## [v0.3.2] - 2026-12-27

### Riepilogo
- **Sicurezza**: dal proprio profilo non ci si può più dare ruoli dello staff,
  né cambiare email o password; dalla gestione utenti si cambiano solo i ruoli
  (prima chi poteva assegnare ruoli poteva cambiare anche email e password di
  chiunque, Super Admin compreso).
- Sul sito compare il **banner dei cookie** di ELEFIX, coi colori e il font
  dell'evento: Google Analytics parte solo se il visitatore accetta. Nel piè di
  pagina il link «Preferenze cookie» per cambiare idea.
- Nell'allestimento della vetrina si carica il **logo dell'evento**: compare
  in cima alla home, sopra la riga con la data. Il logo dell'organizzatore
  resta sui biglietti e non va più sulla home.
- "Collega Stripe" non dà più «Il servizio pagamenti non risponde» quando
  Stripe è lento; se l'errore capita lo stesso, la pagina mostra subito
  "Completa il collegamento" con l'account già creato.
- Se ELEFIX fa incassare il sito sul proprio account Stripe, la pagina Pagamenti
  lo dice e non chiede più di collegare un account.

### Security
- `/api/user/profile/` usa `ProfiloSerializer`: `role_ids` e `password` non
  esistono, `email` è in sola lettura. Prima un utente qualsiasi poteva
  assegnarsi ogni ruolo tranne Super Admin.
- `/api/users/<id>/` (permesso `users.assign_roles`) usa `RuoliUtenteSerializer`:
  scrive solo `role_ids`. Prima accettava anche email e password di qualunque
  utente.

### Added
- Banner dei cookie ELEFIX (guida ELEFIX §38) sul sito pubblico:
  `CONSENT_SRC` in settings, `consent_tag()` in `backend/spa.py` (script e
  variabili `--elefix-consent-*` legate al tema `--v-*`), link «Preferenze
  cookie» in `SiteFooter`. Il pannello non lo monta. Nessun `gtag` diretto.
- `vetrina.EventTheme.logo` (migrazione `vetrina/0004_logo_evento`),
  scrivibile da `PATCH /api/vetrina/eventi/<id>/tema/` con `remove_logo`.
- Campo "Logo dell'evento" in `admin/src/vetrina/ThemeEditor.tsx`.
- `platform_account` nello stato dei pagamenti (`is_platform` di ELEFIX, guida §8.1.2):
  il pannello mostra "Pagamenti attivi sull'account Stripe di ELEFIX" senza
  componenti di onboarding o gestione.

### Changed
- `theme.logo` del sito pubblico viene dal tema, non più da
  `Event.organizer_logo`; `.gi-apertura__logo` più grande (fino a 128px).

### Fixed
- `biglietteria/connect.py`: attesa delle chiamate a ELEFIX da 10 a 30 secondi.
- `PaymentsSection.tsx`: dopo un errore di "Collega Stripe" lo stato si ricarica.

## [v0.3.1] - 2026-12-27

### Riepilogo
- La home si apre molto più in fretta col telefono: i colori dell'evento ci
  sono da subito, titolo, data e conto alla rovescia compaiono senza
  "Caricamento…" e il font dell'evento arriva insieme alla pagina.
- Nell'allestimento dell'evento il font dei titoli e quello del testo si
  possono scegliere anche da **Google Fonts** (ricerca per nome, categorie,
  anteprima col titolo dell'evento) o **da un indirizzo** (un CSS o un file di
  font). Il sito li scarica una volta e li serve da sé: chi visita la pagina non
  contatta Google.
- Nel pannello la sezione **Statistiche** (permesso "Statistiche: visite del
  sito", solo Super Admin in partenza): visitatori, visite e pagine viste
  degli ultimi 7 o 30 giorni, andamento giorno per giorno, pagine più viste
  e da dove arrivano i visitatori, dai dati di Google Analytics che ELEFIX
  raccoglie per il sito. Finché i visitatori non accettano i cookie dal
  banner del consenso (in arrivo) o se Google Analytics non è attivo, la
  sezione lo spiega invece di mostrare numeri vuoti.
- Accanto, i numeri della festa che non chiedono cookie: biglietti venduti,
  incasso, ingressi, partite e giocatori per gioco dell'evento corrente
  (per chi vede vendite e giochi).

### Added
- Permesso `site.stats_view` (categoria Sito), dato al Super Admin dal seed
  di `vetrina` dopo ogni `migrate`.
- `admin/src/statistiche/`: `dati.ts` (risposta di `/api/elefix/analytics/`
  → vista: stati, periodo, giorni senza visite a zero, quote) e
  `StatisticheSection.tsx`; voce `statistiche` in `DashboardConfig` e
  `permissionsConfig`.
- Test: `admin/tests/unit/statistiche.test.ts`,
  `admin/tests/e2e/statistiche.spec.js`, permessi in
  `backend/backend/tests_elefix_servizi.py`.

### Changed
- `GET /api/elefix/analytics/` chiede `site.stats_view` oltre a essere
  staff (prima bastava essere staff).
- `client_spa` (`backend/spa.py`) mette in `<head>` di ogni pagina del sito,
  con `backend/vetrina/head.py`: la risposta pubblica di `GET /api/vetrina/`
  in `<script type="application/json" id="vetrina-iniziale">` (stessa cache e
  invalidazione, escape di `json_script`), le variabili `--v-*` del tema su
  `:root` più lo sfondo su `html` (`<style id="vetrina-tema">`), il preload dei
  `.woff2` latin dei due font del tema e le loro regole `@font-face` in linea.
  Niente di tutto questo con `?anteprima=<id>`; un errore non ferma la pagina.
- Build del sito: il plugin `client/vetrinaFontMap.js` scrive
  `dist/.vite/vetrina-font.json` (famiglia, `@font-face` con gli URL con hash e
  `.woff2` da precaricare per ogni chiave di font, letti dai caricatori di
  `client/src/vetrina/fonts.ts`). Senza la mappa niente font in `<head>`.
- Sito: `SiteEventProvider` parte dai dati della pagina
  (`client/src/vetrina/iniziale.ts`), applica il tema sulla radice prima del
  primo render, rifà la richiesta in background e cambia la pagina solo se i
  dati sono diversi; poi toglie lo stile del server.
- Sito: solo la pagina Evento nel bundle principale (682 → 399 kB, gzip 220 →
  134 kB); accesso, profilo, Biglietti, Chi siamo, ordine, onboarding e
  `ProtectedRoute` (Material UI, Stripe, QR) si caricano con `React.lazy`.
- `backend/wsgi.py` importa le URL all'avvio del worker di gunicorn, non alla
  prima richiesta di un visitatore.
- Font della vetrina da Google Fonts o da un indirizzo: modello
  `vetrina.FontCaricato` (migrazione `vetrina` 0003) e campi
  `heading_font_custom` / `body_font_custom` di `EventTheme`, che vincono sulle
  chiavi in bundle. Il server scarica i file in `media/vetrina/font/<hash>/`
  (Google: latin e latin-ext; titoli un peso, testo 400 e 700 o l'intervallo
  variabile) e il tema pubblico porta `theme.fonts.heading` / `body` con i
  descrittori sui media, usati da `head.py` (preload e `@font-face`) e dal sito
  (`shared/src/vetrina/fontDescriptor.ts`). Con un font scaricato per il testo
  `--v-body-numeric` è `normal`. Chiave della cache pubblica `vetrina:pubblica:v3`.
- Nuove API (`site.showcase_manage`): `GET/POST /api/vetrina/font/google/`
  (catalogo in cache 24 ore dalla Developer API con `GOOGLE_FONTS_API_KEY`,
  facoltativa, o dai metadati pubblici di fonts.google.com; scaricamento di una
  famiglia) e `POST /api/vetrina/font/indirizzo/`. Limiti per utente
  `VETRINA_FONT_CATALOG_RATE` (120/min) e `VETRINA_FONT_DOWNLOAD_RATE` (20/ora).
- Download sicuri (`vetrina/rete.py`): solo https sulla 443, IP pubblici dopo il
  DNS e a ogni redirect (al massimo 3) con connessione all'IP controllato,
  timeout, 2 MB per file e 6 MB per font, primi byte di woff2/woff/ttf/otf; del
  CSS solo `@font-face` campo per campo, mai salvato né servito così com'è.
- Pannello: selettore del font con le schede "Consigliati", "Google Fonts" e "Da
  indirizzo" (`admin/src/vetrina/FontSourcePicker.tsx`, logica in
  `fontPicker.ts`); anteprime del catalogo da fonts.googleapis.com solo nel
  pannello. Tipi MIME dei font registrati per i media.
- Test: `vetrina/tests_font.py` (catalogo con rete finta, CSS di Google, download,
  blocchi SSRF, limiti, byte sbagliati, permessi, limite di richieste, `<head>`
  coi file nei media), fixture `shared/fixtures/vetrina-tema-font.json` controllata
  da backend e Vitest, unit `vetrinaFontPicker.test.ts`, e2e del pannello
  (`vetrina-font-google.spec.js`) e del sito (`font.spec.ts`).
- Test: `vetrina/tests_head.py` (escape, nessun evento, bozza, invalidazione
  della cache, anteprima, mappa dei font assente o rotta), Vitest
  `vetrina/iniziale.test.ts` (dati della pagina, variabili uguali al server su
  `shared/fixtures/vetrina-tema.json`, mappa dei font), e2e della home coi dati
  nella pagina e dell'anteprima.

## [v0.3.0] - 2026-12-27

### Riepilogo
- I giochi sono dell'evento: ogni festa ha i suoi giochi, la sua classifica
  generale, quella fra amici e il suo cesto della comunità, che partono da
  zero. Quelli degli eventi passati restano com'erano.
- Nel pannello, in Gestione evento, la sezione **Giochi** (permesso "Giochi
  e obiettivi di comunità dell'evento", solo Super Admin in partenza): si
  aggiungono i giochi del sito all'evento, si accendono e si spengono, e si
  creano gli obiettivi di comunità con i loro traguardi.
- Sul sito la pagina Giochi e le classifiche sono quelle dell'evento in
  vetrina e lo dicono; senza evento in vetrina la pagina dice che i giochi
  tornano con la prossima festa.
- Le email del sito arrivano col nome del sito come mittente, non più con
  «ELEFIX».
- Un sito nuovo si consegna senza terminale: ELEFIX manda al proprietario il
  link per scegliere la password (`/setup-account`), che lo porta dritto nel
  pannello come Super Admin.
- "Password dimenticata?" nella pagina di accesso: arriva un link valido
  un'ora e una volta sola per sceglierne una nuova; la risposta è la stessa
  che l'email abbia un account o no, e le sessioni aperte altrove si chiudono.

### Changed
- `giochi.Gioco` e `giochi.ObiettivoComunita` hanno l'evento (`evento`, FK
  `api.Event`); lo slug è unico dentro l'evento (vincolo
  `giochi_slug_unico_per_evento`), non più in tutto il sito. Partite,
  punteggi e versamenti seguono il gioco. Un obiettivo senza gioco conta
  tutti i giochi del suo evento (più i versamenti senza gioco del periodo).
- Migrazioni giochi 0002-0004: i giochi e gli obiettivi che esistono vanno
  all'evento in vetrina; se non c'è, all'evento più recente (data della
  festa, poi ultimo creato); senza eventi restano senza evento e non si
  vedono sul sito.
- `GET /api/giochi/`, `/obiettivi/`, `/<slug>/classifica/` e
  `POST /<slug>/partite/` lavorano nell'evento in vetrina: senza evento lista
  vuota, oppure `404 nessun_evento`; un gioco che l'evento non ha dà
  `404 gioco_inesistente`. Lo staff può leggere un altro evento con
  `?evento=<id>`. La classifica ha il campo `evento` (`id`, `titolo`, `data`).
- `manage.py crea_giochi` crea i giochi nell'evento in vetrina o in quello di
  `--evento <id>`; errore chiaro se non c'è un evento.

### Added
- `GET /api/giochi/evento/`: l'evento di giochi e classifiche
  (`{"evento": null}` se non c'è).
- API del pannello `/api/giochi/gestione/` (permesso `games.manage`,
  categoria "Giochi"): catalogo dei giochi del sito, giochi dell'evento con
  partite e giocatori, aggiunta dal catalogo, acceso/spento, obiettivi di
  comunità con traguardi (crea, modifica, elimina).
- Pannello: sezione "Giochi" della gestione evento
  (`admin/src/giochi/`).
- Istanza locale ELEFIX (guida ELEFIX §33.5): `docker-compose.dev.yml` e
  `backend/Dockerfile.dev`, con `.env.elefix` facoltativo; il sito sulla porta
  `PORT` fa da ingresso unico (`DEV_PROXY_BACKEND`/`DEV_PROXY_PANEL` in
  `client/vite.config.js`, `VITE_HMR_CLIENT_PORT` e `VITE_USE_POLLING` nei
  due `vite.config.js`). Istruzioni nel README.
- Pannello: identità dell'utente al widget ELEFIX dopo il profilo
  (`admin/src/elefixWidget.ts`, guida §6.2): posizione del pulsante per
  persona e autore della segnalazione.
- `backend/backend/tests_elefix_requisiti.py`: i requisiti ELEFIX dei
  prodotti come test (manifest, CHANGELOG con la regex di ELEFIX, Dockerfile,
  entrypoint, compose di sviluppo, settings di produzione). Checklist in
  `docs/ELEFIX_AUDIT.md`, "Requisiti dei prodotti ELEFIX".
- Riga nei log anche col widget montato (`Widget ELEFIX attivo nel
  pannello`, con `WIDGET_PROJECT`).
- Onboarding magic-link ELEFIX (guida §10): `manage.py issue_magic_link
  --email --token --days` (hook `issue_magic_link` in `elefix.yaml`, prima
  vuoto), pagina `/setup-account`, `POST /api/auth/setup-account/`, callback
  `onboarding-callback` verso ELEFIX e `GET /api/v1/users/onboarding/status/`
  per la riconciliazione.
- Password dimenticata: pagine `/password-dimenticata` e
  `/reimposta-password`, `POST /api/auth/password-reset/` e
  `/api/auth/password-reset/confirm/`, `POST /api/auth/account-link/` per
  verificare un link. Email `account` dalla coda (`OutboxEmail` tipo
  `password_reset`, migrazione biglietteria 0002).
- Modello `api.AccountToken` (migrazione api 0023): link monouso di primo
  accesso e reset, solo sha256 nel DB, scadenza, una volta sola.
  `elefix_anonymize` li cancella.
- Limiti `AUTH_RATE_RESET_IP`, `AUTH_RATE_RESET_EMAIL`,
  `AUTH_RATE_ACCOUNT_TOKEN_IP`, `AUTH_RATE_ACCOUNT_TOKEN_TARGET`; durata del
  link di reset `PASSWORD_RESET_MINUTES` (60).

### Fixed
- Con `DJANGO_ENV=prod` senza `DB_NAME` il container non parte più: prima
  ripiegava su SQLite nel layer effimero (dati persi al primo recreate).
- `DEFAULT_FROM_EMAIL` ricavato da `ELEFIX_EMAIL_FROM_DEFAULT` tiene
  l'indirizzo e prende come nome `SITE_NAME` (guida §22.9): il broker
  riceveva `from_name: "ELEFIX"`.

### Security
- I JWT portano l'impronta della password (`CHECK_REVOKE_TOKEN`) e il rinnovo
  la controlla (`backend/auth_tokens.py`): dopo un reset o il primo accesso i
  token emessi prima non valgono più. I refresh senza impronta (emessi prima
  di questa versione) restano validi fino alla scadenza, così l'aggiornamento
  non fa uscire nessuno. Un refresh di un utente cancellato dà 401 invece di 500.

## [v0.2.0] - 2026-12-27

### Riepilogo
- Nel pannello gli indirizzi si cercano con Google Maps (add-on di ELEFIX):
  si scrive la via, si sceglie il suggerimento e il luogo arriva completo di
  coordinate. Senza l'add-on il campo resta di testo libero.
- Tolte le parti del vecchio GetInvolved multi-evento: l'onboarding e i "Dati
  organizzatore" per chi creava eventi, città e generi musicali nel profilo,
  le sezioni Dev Tools e le vecchie API di acquisto, convalida e Wallet. I
  biglietti, lo scanner e le affiliazioni restano come sono.
- Sullo staging nessuna email arriva a persone vere, e i dati copiati dalla
  produzione vengono anonimizzati.
- Pagina "Chi siamo": la storia del gruppo, con gli eventi fatti e le
  trasformazioni del brand su una linea del tempo. Si scrive dal pannello
  (sezione "Chi siamo"): apertura, tappe con anno o data, immagini, tappe
  nascoste finché non sono pronte (`docs/CHI_SIAMO.md`).
- Allestimento dell'evento: oltre ai colori si scelgono il font dei titoli
  (15, fra horror, gotico, condensati, retrò, eleganti e scritti a mano) e il
  font del testo (6 leggibili), da campioni scritti nel font stesso. Il sito
  carica solo i due font usati, senza servizi esterni.
- Anteprime del pannello (vetrina, evento, Chi siamo) in una finestra popup
  nella misura scelta (Telefono, Tablet, Desktop), che si ricarica da sola
  quando si salva.

### Removed
- Onboarding organizzatori: `PATCH /api/user/admin-onboarding/`, pagina
  `/onboarding` del pannello, sezione profilo "Dati organizzatore", modello
  `OrganizerProfile` e campo `organizer_profile` del profilo (migrazione api
  0020, la tabella viene eliminata).
- Profilo: campi `location` e `music_preferences` dell'utente (migrazione api
  0020), tolti anche da `/api/user/onboarding/` e `/api/user/profile/`.
- Dev Tools: sezioni "Dev: Onboarding" nel profilo di pannello e sito e
  permesso `developer.view` con la categoria "Sviluppo" (migrazione dati api
  0021, toglie il permesso anche dai ruoli esistenti).
- Vecchia biglietteria: `POST /api/tickets/purchase/`, `POST
  /api/tickets/validate/`, `GET /api/tickets/event/<id>/`, `GET
  /api/tickets/<id>/download/google/`; al loro posto checkout, scanner, ordini
  dell'evento e Wallet di `/api/biglietteria/`.
- Elenco pubblico eventi: `GET /api/event/public/` e `/api/event/public/<id>/`.
  Il pannello (guscio e selettore evento della biglietteria) prende l'evento
  corrente da `GET /api/vetrina/`.
- `backend/api/serializer.py`, vecchia copia dei serializer non più importata.

### Changed
- Autocomplete degli indirizzi: via l'OpenStreetMap Nominatim chiamato dal
  browser, al suo posto l'add-on Google Maps di ELEFIX tramite il backend
  (`/api/luoghi/stato/`, `/api/luoghi/suggerimenti/`, `/api/luoghi/dettaglio/`,
  app `luoghi`). Un solo componente in `shared/`, con session token per
  contenere i costi e "Powered by Google" sotto i suggerimenti.
- Giochi: sul sito solo la classifica di sempre. Via la scelta "Di sempre /
  Questa settimana"; al suo posto le schede **Generale** e **Amici** (da
  sloggato la seconda invita ad accedere). `periodo=settimana` resta nelle API
  per compatibilità.
- `GET /api/giochi/<slug>/classifica/`: nuovi parametri `offset` e
  `ambito=generale|amici` (amici: tu e i tuoi amici, posizioni contate fra
  voi, serve l'accesso); la risposta ha anche `ambito`, `offset`, `n`, `altri`.

### Added
- Amici (app `backend/amici/`, `docs/AMICI.md`): richieste di amicizia
  reciproche (accetta, rifiuta, annulla, togli dagli amici), una richiesta
  reciproca in attesa diventa amicizia, limiti anti-spam (richieste al giorno,
  in attesa, amici massimi, pausa dopo un rifiuto), ricerca per nickname
  (esatto o prefisso da 3 caratteri, mai l'elenco), link d'invito personale
  `/amici/invito/<codice>` che fa diventare amici con un clic, rigenerabile.
  Si vedono solo nickname e avatar.
- Profilo del sito: sezione **Amici** (richieste ricevute e inviate, amici,
  ricerca, link d'invito con "Copia il link" e condivisione nativa); si apre
  anche con `/profile?sezione=amici`. Senza nickname chiede prima quello.
- Pagina `/amici/invito/:codice` (`client/src/amici/InvitoPage.tsx`) e
  classifica completa `/giochi/:slug/classifica`
  (`client/src/giochi/ClassificaPage.tsx`): 50 posizioni per pagina con
  "Carica altri", la propria posizione evidenziata e "Vai alla mia posizione".
  Le righe di rotta per `App.tsx` sono in testa ai due file.
- Audit delle funzioni di GetInvolved rispetto ai servizi ELEFIX
  (`docs/ELEFIX_AUDIT.md`).
- Hook ELEFIX `anonymize`: `manage.py elefix_anonymize` per la copia dei dati
  sullo staging (guida §36.5), con `STAGING_ANONYMIZE_PASSWORD` facoltativa.
- `GET /api/elefix/analytics/` (solo staff): dashboard GA4 dell'istanza letta
  da ELEFIX (guida §7.5), sempre 200 con `available`.
- Test: il widget ELEFIX non compare nei sorgenti del sito pubblico.
- Vetrina: `EventTheme.body_font` (font del testo, default `archivo`;
  migrazione vetrina 0002) e lista dei font dei titoli allargata da 5 a 15
  chiavi; i valori esistenti restano validi. `GET /api/vetrina/` e il tema
  restituiscono `body_font`, le impostazioni anche `body_fonts`. Il sito mette
  `--v-body-font` (e `--v-body-numeric`) accanto a `--v-heading-font` e carica
  con un import dinamico solo i due font del tema (`client/src/vetrina/fonts.ts`);
  Roboto non è più nel bundle iniziale. Catalogo comune in
  `shared/src/vetrina/fonts.ts`, allineato al server da un test.
- Editor dell'allestimento: campioni "Halloween 2027" / "La notte più paurosa
  è già qui." per scegliere i due font, anteprima dell'editor che li usa subito.
- Pannello: `admin/src/utils/anteprimaPopup.ts` + `AnteprimaButtons`, anteprima
  in popup centrato sulla finestra del pannello (Telefono 390×844, Tablet
  820×1180, Desktop 1280×800, ridotte su schermi piccoli), finestra riusata,
  avviso con link se il popup è bloccato, ricarica al salvataggio di
  allestimento, apertura e tappe di Chi siamo (riferimento alla finestra o
  `BroadcastChannel` sulla stessa origine).

### Fixed
- Sito: il `body` del `CssBaseline` di MUI non copre più font e numeri del sito
  (`html body` in `sito.css`).
- Staging: anche le email fuori dalla coda dei biglietti (per esempio quelle
  dell'admin Django) vanno solo a `STAGING_EMAIL_ALLOWLIST` e `@example.test`
  (guida §36.4).

## [v0.1.0] - 2026-12-26

### Riepilogo
- Prima versione di GetInvolved come prodotto a catalogo ELEFIX.
- Sito, pannello organizzatori (`/gestione/`) e API sullo stesso dominio.
- Un sito vende i biglietti di un solo evento: gli eventi li crea solo
  l'admin, chi si registra può comprare ma non creare eventi.
- Biglietti in vendita sul sito: scegli la fascia, paghi con carta e ricevi
  i biglietti con QR per email, in PDF e su Google Wallet.
- Fasce di prezzo in sequenza (early bird, prevendite), posti tenuti per
  30 minuti durante il pagamento, capienza dell'evento sempre rispettata.
- Scanner all'ingresso dal telefono: legge i QR anche senza rete e si
  riapre offline; i biglietti già entrati o rimborsati si vedono subito.
- Nel pannello: ordini e rimborsi, vendite, collegamento dei pagamenti.
- Programma PR: ogni PR ha il suo codice e link, sconto per chi compra,
  provvigioni, classifica e richiesta di pagamento.
- Giochi sul sito con classifiche e obiettivo di comunità; le partite di
  Zucco vengono ricontrollate dal server.
- Anteprime corrette quando si condivide la home o un evento sui social.
- La home del sito è la pagina dell'evento in vetrina, con i suoi colori e le
  sue immagini; l'admin prepara il look del prossimo evento, lo guarda in
  anteprima e sceglie quando metterlo in vetrina.

### Added
- `elefix.yaml`, `Dockerfile` unico e `docker-entrypoint.sh`: build Vite di
  `client` e `admin`, gunicorn + WhiteNoise, healthcheck `/api/health`,
  volume media su `/app/backend/media`, migrate one-shot compatibile.
- Impostazioni di produzione dal contratto runtime ELEFIX (`DEBUG` spento di
  default, host e origini CSRF dall'env, cookie `Secure`, CORS chiuso, Redis,
  log su stdout, Sentry facoltativo).
- `backend/spa.py`: fallback delle due SPA, meta Open Graph/Twitter per home,
  pagina evento e `/giochi/`, widget feedback ELEFIX nel pannello.
- Backend email `backend.elefix_email.ElefixEmailBackend` verso il broker ELEFIX.
- `manage.py run_scheduler`: job pianificati in un processo dedicato.
- Biglietteria (`backend/biglietteria/`, `docs/API_BIGLIETTERIA.md`): ordini
  con prenotazione dei posti, fasce in sequenza, capienza legale, pagamento
  con il broker Stripe Connect di ELEFIX (Stripe diretto in locale), biglietti
  emessi solo sull'esito firmato, PDF, coda email entro i limiti del broker,
  Google Wallet tramite l'add-on, titolo fiscale, rimborsi, pagamenti doppi o
  tardivi da rimborsare, statistiche, permessi `tickets.scan`,
  `tickets.refund`, `tickets.sales_view`, `payments.manage`.
- Sito: acquisto nella pagina evento, pagina dell'ordine `/ordini/<id>` con
  Payment Element, conto alla rovescia sull'orologio del server, "In vendita
  dal …" per le fasce non ancora aperte, i miei biglietti.
- Pannello: scanner a schermo intero `/gestione/scanner/<id>` con elenco e
  coda in IndexedDB e service worker per riaprirlo senza rete; sezioni
  Ordini e rimborsi, Vendite, Pagamenti (onboarding Stripe Connect); campi
  di capienza, limite per ordine e fasce negli editor.
- Programma PR (`backend/pr/`, `docs/PROGRAMMA_PR.md`): codici e link `?pr=`,
  sconto calcolato dal server, provvigioni stornate sui rimborsi, classifica
  per nickname, richiesta di pagamento, pannello `pr.manage` con export CSV.
- Giochi (`backend/giochi/`, `docs/API_GIOCHI.md`): partite firmate,
  classifiche, obiettivo di comunità, SDK `/static/giochi/giochi-sdk.js`,
  rigioco delle partite di Zucco con Node nel container.
- Vetrina (`backend/vetrina/`, `docs/VETRINA.md`): allestimento per evento
  (`EventTheme`: colori validati, font dei titoli da lista chiusa, sfondo,
  immagine social), evento in vetrina (`SiteSettings`, solo eventi
  pubblicati), `GET /api/vetrina/` con cache breve e `?anteprima=<id>` per
  gli admin, permesso `site.showcase_manage`, sezione "Vetrina del sito" nel
  pannello, meta Open Graph della home dall'evento in vetrina.
- Redirect `/admin-panel/impostazioni/pagamenti` → pagina Pagamenti del pannello.

### Changed
- La home non elenca più gli eventi pubblici (`EventCard` rimosso): mostra
  l'evento in vetrina o "prossimo evento in arrivo". Testo dell'onboarding e
  `SITE_DESCRIPTION` di default adattati al sito di un solo evento.
- Il pannello organizzatori si apre su `/gestione/` (base di Vite e del router).
- I job pianificati non partono più dentro i processi web.
- Date degli eventi e "oggi" dei job in ora italiana (`TIME_ZONE = Europe/Rome`).
- Se il rinnovo del token fallisce per la rete, la sessione resta aperta.

### Security
- IP vero del visitatore da `CF-Connecting-IP` solo dal proxy ELEFIX, per
  limiti e log; Redis obbligatorio in produzione per i limiti condivisi.
- Limiti di frequenza su login (per IP e per email), registrazione e rinnovo
  del token.
- Un pagamento confermato per meno del totale non emette biglietti.
- Al massimo 2 ordini non pagati per account ed evento (posti non bloccabili).
- Export CSV dei pagamenti PR protetto dalle formule; classifica PR solo per
  eventi pubblici.
