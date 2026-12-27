# Audit: funzioni di GetInvolved e servizi ELEFIX

Funzione per funzione: cosa fa GetInvolved in casa, quale servizio ELEFIX la
copre (guida prodotti ELEFIX `docs/PRODUCT_INTEGRATION_GUIDE.md`, "§N") e
cosa si è deciso. Stato al 27 dicembre 2026, branch `v2/elefix-servizi`.

Legenda: **integrato** = usa già il servizio ELEFIX · **integrato ora** = fatto
in questo giro · **da decidere** = c'è il servizio ELEFIX ma cambia
l'esperienza o serve UI: lo sceglie l'utente · **in casa** = ELEFIX non ha un
equivalente, o c'è un motivo per tenerlo nostro.

## Tabella

| Funzione di GetInvolved | Servizio ELEFIX | Stato | Note |
|---|---|---|---|
| Container, Postgres, Redis, volume media, migrate, aggiornamenti | Provisioning e lifecycle §1-§5, §14 | integrato | `Dockerfile`, `elefix.yaml`, hook `migrate` |
| Dominio `busthorror.com`, URL canonica | Custom domain §9 (`SITE_URL*`) | integrato | |
| Upload (locandine, avatar, loghi) | Volume media §3.2 | integrato | `media_path` = `MEDIA_ROOT`. ELEFIX non offre uno storage a oggetti: niente da sostituire |
| Backup del database | Backup automatici §12 | integrato | nessun backup fatto in casa |
| Log | Logging ed eventi §13 | integrato | stdout → `docker logs`, portale |
| Errori dell'applicazione (Sentry) | — | in casa | ELEFIX raccoglie log ed eventi del ciclo di vita, non le eccezioni. Sentry resta facoltativo (`SENTRY_DSN`) |
| Widget di segnalazione | Widget feedback §6 (**obbligatorio**) | integrato | Solo nel pannello `/gestione/`, come chiede la guida (§6.2 "Dove montarlo — e dove no", checklist §15): il sito pubblico è fatto di pagine d'acquisto per persone che non sono utenti del prodotto, e il modal catturerebbe URL, console e screenshot dell'ordine. Riga di log se non montato (§6.5). **Ora** un test vieta i marcatori del widget in `client/` |
| Email (biglietti, conferme) | Broker email §22 (`account`) | integrato | `backend/elefix_email.py`; coda `OutboxEmail` entro 30/min e 1000/giorno |
| Email di cortesia | Servizio email §22.6 (`notification`, add-on) | integrato | `403 addon_required` = niente email, l'informazione resta nell'area utente |
| Email sullo staging | Staging §36.4 (obbligo del prodotto) | **integrato ora** | prima filtrava solo la coda dei biglietti; ora ogni email di Django passa da `backend/staging_email.py` con `ELEFIX_ENVIRONMENT=staging` |
| Copia dei dati sullo staging | Hook `anonymize` §36.5 | **integrato ora** | `manage.py elefix_anonymize` + `hooks.anonymize`. Senza hook ELEFIX non copia; con un errore svuota lo staging. Serve solo se GetInvolved passa ai rami (§36): con le versioni a tag non c'è staging e l'hook resta inerte |
| Pagamenti dei biglietti | Stripe Connect §8 | integrato | `biglietteria/payments.py`, `connect.py`, webhook `payment-update` |
| Avvisi Stripe (KYC, dispute, payout) | §8.6.1 pull | integrato | `GET /api/biglietteria/organizer/payments/alerts/`. Il push §8.6.2 (`internal/stripe-alerts/`) **non** c'è: il pull all'apertura della pagina basta (la guida lo dà come recupero standard) |
| Google Wallet | Add-on §37 | integrato | `biglietteria/wallet.py` |
| Indirizzi | Add-on Google Maps §25 | integrato | `backend/luoghi/`. Mappa interattiva (tile) non usata |
| PDF del biglietto, QR | — | in casa | ELEFIX non genera PDF (la Firma §27 è un'altra cosa) |
| Titolo fiscale (SIAE / registratore) | Fatturazione SDI §16 | in casa | lo SDI emette fatture, non titoli d'accesso: non è un equivalente |
| Fattura per l'ordine (aziende, P.IVA) | Fatturazione SDI §16 (add-on `invoicing_sdi`) | **integrato ora** (branch `v3/addon-documenti`) | `backend/fatture/`: richiesta al checkout o dalla pagina d'ordine, emissione e nota di credito dal pannello, esiti su `/api/v1/invoicing/event/`. Fallback: documento di cortesia non fiscale + "segna come emessa". Contratto ELEFIX ancora "target" (fase 1B): tutto in `fatture/elefix.py` |
| Pagamento con bonifico (PR, gruppi) | Open Banking §28 (add-on `open_banking`, grant manuale) | **integrato ora** (branch `v3/addon-documenti`) | `backend/bonifici/`: metodo `bonifico` al checkout con causale e scadenza in giorni, accrediti su `/api/v1/banking/internal/transactions/` (token + HMAC, idempotenti) abbinati per causale e importo, conto collegato dal pannello. Fallback: "segna come pagato" |
| Liberatorie (foto/video, minori) | Firma elettronica SES §27 (add-on `signature`) | **integrato ora** (branch `v3/addon-documenti`) | `backend/liberatorie/`: per biglietto, firma OTP con callback `/api/v1/core/signature/callback/` e pull. Fallback: PDF → firma a mano → copia caricata e verificata dallo staff. Testi segnaposto per il legale |
| Spese dell'evento | AI analisi documenti §30 (add-on `ai`) | **integrato ora** (branch `v3/addon-documenti`) | `backend/spese/`: la foto dello scontrino precompila l'importo (modalità assistiva), lo staff conferma; spese accanto agli incassi. Fallback: importo a mano |
| Pagamenti con Nexi XPay | §8.7 | non usato | alternativa a Stripe per chi ha un terminale Nexi, non un add-on del listino: servirebbero un gateway e la pagina XPay Build (docs/ELEFIX.md, "Nexi XPay") |
| Job pianificati | — (Standby §35 avverte solo che non girano a istanza ferma) | in casa | `run_scheduler`, job tolleranti al ritardo |
| Anteprime social, SEO, robots | — | in casa | `backend/spa.py`. Lo staging ha già `noindex` da Caddy (§36.4) |
| IP del visitatore | Pattern §24.9 | integrato | `RealClientIpMiddleware` con `CF-Connecting-IP` |
| Analytics: numeri nel pannello | Dashboard GA4 §7.5 | **integrato ora** (branch `v3/statistiche`) | `GET /api/elefix/analytics/` (staff col permesso `site.stats_view`) fa da tramite a `self/dashboard/`; risposte sempre 200 con `available`. Sezione **Statistiche** del pannello (`admin/src/statistiche/`): 7 o 30 giorni, pagine, provenienza; i numeri arrivano solo col consenso ai cookie (vedi sotto) |
| Analytics: raccolta dati sul sito | GA4 gtag.js §7.2 | **da decidere** | ELEFIX inietta `GA4_MEASUREMENT_ID`, ma gtag mette cookie: in Italia serve prima il consenso (Garante). Vedi sotto |
| Login / registrazione / JWT | Login social Google §29 | **integrato ora** (branch `v3/addon-comunicazione`) | `backend/accesso_social/`, pulsante in `/login` e `/register`, handoff JWT a codice monouso, rientro nell'app §29.12, account mai verificati protetti. Vedi sotto |
| Primo amministratore | Onboarding magic-link §10 | **integrato ora** (branch `v3/magic-link`) | hook `issue_magic_link` (`api/management/commands/issue_magic_link.py`): proprietario Super Admin, link monouso hashato; pagina `/setup-account` → login → `/gestione/`; `onboarding-callback` e `GET /api/v1/users/onboarding/status/`. Vedi sotto |
| Reset password | Email `account` §22 | **integrato ora** (branch `v3/magic-link`) | "Password dimenticata?" in `/login`, stessa risposta con o senza account, email `account` dalla coda `OutboxEmail`, link monouso di 60 minuti su `/reimposta-password`, JWT precedenti invalidati, limiti per IP e per email. Vedi sotto |
| Ruoli e permessi | Pattern §24 | in casa | GetInvolved ha già il suo registro (`AppPermission`, `Role`), simile al pattern; §24 è un modello di codice, non un servizio |
| Notifiche push, app Android | App Android §26 (add-on `android_app`) | **integrato ora** (branch `v3/addon-comunicazione`) | guscio `mobile/`, push da `backend/comunicazione/` (ordine, promemoria, avvisi, cancello aperto), gate `app-active`. Senza: sito dal telefono, email e avvisi sul sito |
| App per la cassa e lo scanner | App Desktop Windows §31 (add-on `desktop_app`) | **integrato ora** (branch `v3/addon-comunicazione`) | guscio `desktop/` sul pannello, gate, salva-con-nome, avvio automatico. Senza: pannello dal browser |
| Conferme, promemoria e avvisi via WhatsApp | WhatsApp §18 (add-on `whatsapp`) | **integrato ora** (branch `v3/addon-comunicazione`) | consenso esplicito, modelli Meta, Embedded Signup dal pannello, webhook firmato, STOP. Senza: email dei biglietti e avvisi sul sito |
| Avvisi a chi ha il biglietto | — (canale di ripiego degli add-on) | **integrato ora** | `comunicazione.Avviso`: sempre sul sito, poi app/WhatsApp/email di cortesia se ci sono |
| Prestazioni del sito | PageSpeed §23 | **integrato ora** (branch `v3/addon-piattaforma`) | scheda nella pagina Servizi ELEFIX, `GET /api/elefix/pagespeed/` (tramite a `pagespeed/self/`, cache 10 minuti, sempre 200) |
| Visibilità delle sezioni per add-on | ui-flags §20, listing §19 | **integrato ora** (branch `v3/addon-piattaforma`) | `piattaforma/addons.py` + `shared/src/elefixAddons.ts`: stato di tutti gli add-on nella pagina Servizi ELEFIX, ui-flags con cache 60 s e fail-open; il pulsante Wallet del sito le rispetta. Gli altri branch degli add-on ci passano dopo l'unione (docs/ELEFIX.md, "Add-on: helper condiviso") |
| Prenotazione senza pagamento online | Abbonamento Booking §17 (add-on) | **integrato ora** (branch `v3/addon-piattaforma`) | fasce "prenota ora, paga all'ingresso", scanner con l'importo, `booking-lock-enforce` §17.3. Senza abbonamento: solo online |
| Scheda Google e recensioni | Google Business Profile §21 (add-on) | **integrato ora** (branch `v3/addon-piattaforma`) | OAuth bridge, refresh_token cifrato, nome/descrizione/contatti sincronizzati, risposte alle recensioni. Senza add-on: sezione nascosta |
| Animazioni | anime.js §32 (raccomandato) | non toccato | riguarda la UI rifatta da un altro agente |

## Integrato in questo giro

1. **Email sullo staging** (`backend/staging_email.py`, `settings.py`):
   con `ELEFIX_ENVIRONMENT=staging` il backend email vero (broker, SMTP o
   console) resta in `STAGING_EMAIL_INNER_BACKEND` e davanti c'è un filtro:
   passano solo `STAGING_EMAIL_ALLOWLIST` e `@example.test`, cc e bcc tolti,
   un'email senza destinatari rimasti non parte (riga nel log). In produzione
   e in locale non cambia niente.
2. **Hook `anonymize`** (`api/management/commands/elefix_anonymize.py`):
   utenti (`utente-<id>@example.test`, nome, telefono, bio, avatar, luogo,
   password), organizzatori (ragione sociale, indirizzo, P.IVA, codice
   fiscale), titolari dei biglietti, email degli ordini, id Stripe dei
   pagamenti e dei rimborsi, dati di pagamento dei PR (nome, CF, indirizzo,
   IBAN), nickname e IP dei giochi; cancellati coda email, pass Wallet (gli id
   sono pass Google veri) e sessioni. Una transazione; rifiuta di partire
   fuori dallo staging (`--force` per un DB di prova). Con
   `STAGING_ANONYMIZE_PASSWORD` (segreta, `extra_env`) tutti gli utenti hanno
   quella password e il team entra con `utente-<id>@example.test`; senza, le
   password sono inutilizzabili. Un test fallisce se un modello guadagna un
   campo email/IP/dato personale non trattato dal comando.
3. **Dashboard analytics** (`backend/elefix_analytics.py`):
   `GET /api/elefix/analytics/`, staff col permesso `site.stats_view` (Super
   Admin di base), cache 5 minuti delle risposte
   buone, timeout 5+10 s; senza ELEFIX `{"available": false, "reason":
   "elefix_not_configured"}`.
4. **Widget**: test strutturale (§6.2) che nessun file di `client/` contenga
   `data-elefix-token`, `WIDGET_TOKEN`, `WIDGET_SRC`, `ELEFIX_CONFIG`.

## Da decidere

### Analytics sul sito (GA4)

- **Cosa servirebbe**: `spa.py` inietta gtag con `GA4_MEASUREMENT_ID` solo
  dopo il consenso; un banner cookie nel sito (accetta / rifiuta, con la
  stessa evidenza); Consent Mode v2 con tutto `denied` di default; link
  all'informativa. In più eventi server-side di acquisto (Measurement
  Protocol §7.3, `GA4_API_SECRET`) dal webhook di pagamento.
- **Pro**: property già pronta per ogni istanza, numeri nel pannello senza
  chiavi Google (l'endpoint c'è già), sullo staging ELEFIX spegne GA4 da sé.
- **Contro**: un banner su ogni prima visita, proprio sulle pagine d'acquisto;
  informativa privacy da aggiornare; chi rifiuta non si conta.
- **Alternativa senza banner**: solo eventi server-side senza identificativi
  persistenti (vendite per fascia, conversioni), che però GA4 tratta male;
  oppure restare alle statistiche della biglietteria che ci sono già.

### Login con Google (broker SSO §29) — fatto (branch `v3/addon-comunicazione`)

Fatto come descritto qui sotto, con: codice monouso nel fragment di
`/accesso-google` (120 s, sha256 in cache), collegamento per email verificata da
Google e, per gli account che non avevano mai dimostrato l'email (nessun link
monouso usato), password annullata + consenso WhatsApp revocato + telefoni
scollegati (§24.9). Il pannello non ha un login suo: il pulsante è solo nel sito.
Dettagli in `docs/ELEFIX.md`, "Comunicazione e app".

- **Cosa serviva**: capability `social_login` e `social_login_policy: jit`
  in `elefix.yaml` (registrazione aperta); `GET /api/v1/auth/social/config/`;
  `GET /api/v1/auth/social/complete/` che verifica l'asserzione HMAC con
  `ELEFIX_INSTANCE_AUTH_TOKEN`, crea o trova l'utente (ruolo `Base`) e,
  siccome GetInvolved usa JWT e non sessioni, passa i token al sito (per
  esempio un codice monouso nel redirect scambiato con `POST` dalla pagina
  di login); pulsante "Accedi con Google" in `/login` e `/register` del sito
  e in `/gestione/login`.
- **Pro**: gratuito, nessuna credenziale Google nel container, una sola
  redirect URI anche con domini personalizzati; meno attrito all'acquisto.
- **Contro**: tocca login e registrazione (pagine di un altro agente);
  l'handoff JWT va progettato con cura; gli account Google senza password
  vanno gestiti nel profilo; il consenso a regolamento PR/privacy alla
  registrazione va chiesto lo stesso.
- Non sostituisce la password: si aggiunge.

### Primo amministratore con magic-link (§10) — fatto

- `issue_magic_link --email --token --days` crea o ritrova il proprietario
  (ruolo Super Admin, `is_staff`, `is_superuser`), salva lo sha256 del token
  (modello `api.AccountToken`, uso `setup`) con la scadenza e chiude i link
  precedenti; stesso token rilanciato = idempotente. Esce con una riga
  `issue_magic_link ok: email=… account=creato|esistente scade=…Z`, senza token;
  ELEFIX legge solo il codice d'uscita.
- La pagina è `/setup-account` del **sito** (il percorso lo fissa ELEFIX in
  `_magic_link_url`), non `/gestione/setup-account`: un solo accesso
  (docs/DESIGN.md). Dopo la password il proprietario entra e va al pannello.
- Callback `POST /api/v1/instances/onboarding-callback/` best effort (timeout
  3+5 s); la riconciliazione §10.4 copre i callback persi.

### Reset password — fatto

- Stesso meccanismo del magic-link (`api.AccountToken`, uso `reset`), non
  `default_token_generator`: link monouso davvero (consumo con UPDATE
  condizionato), scadenza propria (`PASSWORD_RESET_MINUTES`), un link nuovo
  chiude i precedenti.
- L'email passa dalla coda `OutboxEmail` (tipo `password_reset`): ritmo entro
  i limiti del broker, ritentativi, filtro dello staging, e la risposta non
  cambia di tempo che l'account esista o no. Il token nasce all'invio: nel DB
  c'è solo l'hash.
- Sessioni: `SIMPLE_JWT["CHECK_REVOKE_TOKEN"]` + refresh che controlla
  l'impronta (`backend/auth_tokens.py`) invece della lista nera di simplejwt
  (che qui non è installata). I refresh emessi prima di questa versione,
  senza impronta, valgono fino alla scadenza (7 giorni).
- Pannello: nessuna pagina propria, il login è uno solo (quello del sito).

### Notifiche push (App Android §26) — fatto (branch `v3/addon-comunicazione`)

- Guscio `mobile/` e workflow, add-on a pagamento: push per ordine, promemoria,
  avvisi e «il cancello è aperto»; insieme l'app per Windows (§31) e WhatsApp
  (§18). Dettagli e fallback in `docs/ELEFIX.md`, "Comunicazione e app".

## Da fare altrove (file di altri agenti)

- ~~**Pannello**: una scheda "Visite al sito"~~ fatta: sezione **Statistiche**
  (`admin/src/statistiche/`). ELEFIX dà pagine e provenienza solo sugli
  ultimi 7 giorni, l'andamento sugli ultimi 30 e niente dispositivi: niente
  90 giorni finché `self/dashboard/` non accetta un periodo.
- **Widget nel pannello**: dopo il `GET` del profilo, dire al widget chi è
  l'utente (memoria della posizione per persona, §6.2):
  `window.ELEFIX_CONFIG = {...(window.ELEFIX_CONFIG ?? {}), user}; window.ELEFIX?.identify?.(user)`
  con `user = { id: String(me.id), email: me.email, name: me.first_name }`.
  Nel codice dell'`admin/` dove si carica il profilo.
- **Sito pubblico**: nessuna riga da aggiungere per il widget (non va montato,
  vedi tabella).

## Requisiti dei prodotti ELEFIX

Stato al 27 dicembre 2026, branch `v3/requisiti-elefix`. Ogni requisito che
ELEFIX pone ai prodotti a catalogo (guida `PRODUCT_INTEGRATION_GUIDE.md`,
checklist §15, `RUNTIME_CONTRACT.md`), con la prova nel codice. ELEFIX non ha
un validatore del manifest: ne fa le veci
`backend/backend/tests_elefix_requisiti.py`, che legge `elefix.yaml`,
`CHANGELOG.md`, `Dockerfile` ed entrypoint con le stesse regole di ELEFIX.
Onboarding magic-link (§10, hook `issue_magic_link`, `/setup-account`) e reset
password li segue un altro branch (`v3/magic-link`): qui non sono valutati.

Legenda: **ok** · **fatto ora** (mancava o era parziale, implementato in
questo giro) · **piattaforma** (va fatto in ELEFIX, non nel prodotto).

### Obbligatori

- [x] **ok** Manifest `elefix.yaml` alla radice, `apiVersion: elefix.v1`,
  `kind: Product`, slug, immagine senza tag (§2) — `elefix.yaml:3-19`.
- [x] **ok** Porta `services.app.port: 8000` = `EXPOSE 8000` = gunicorn
  (`elefix.yaml:24`, `Dockerfile:75,81`, `docker-entrypoint.sh:18`).
- [x] **ok** Volume media `media_path: /app/backend/media` = `MEDIA_ROOT`
  (§3.2) — `elefix.yaml:27`, `Dockerfile:74`, `settings.py` (`MEDIA_ROOT`).
- [x] **ok** `HEALTHCHECK` nel Dockerfile (§3) — `Dockerfile:83`;
  `/api/health` risponde 200 con DB raggiungibile (e in produzione build
  presenti), 503 altrimenti — `backend/spa.py:45`. Non controlla le
  migrazioni apposta: ELEFIX lancia `migrate` *dopo* l'healthcheck (§3.1).
- [x] **ok** `WORKDIR` finale = cartella di `manage.py` (§3.1) — `Dockerfile:70`.
- [x] **ok** Entrypoint con `dos2unix` e `exec "$@"` con argomenti, nessun
  `migrate` all'avvio (§3.1) — `Dockerfile:59`, `docker-entrypoint.sh:14-16`.
- [x] **ok** Dockerfile ordinato per la cache (§3.3): `# syntax` 1.6, cache
  mount di npm e pip, `APP_VERSION` in fondo, `COPY --chown` — `Dockerfile:1,20-21,62,86`.
- [x] **ok** Hook `migrate` esplicito, `anonymize` per lo staging (§3.1,
  §36.5) — `elefix.yaml:43,51`; comando `api/management/commands/elefix_anonymize.py`.
- [x] **ok** Migrazioni committate (§5) — `makemigrations --check` pulito.
- [x] **ok** `.gitignore` con `.env.elefix` e senza cartelle-app escluse per
  nome nudo (§15 Repo, §33.3) — `.gitignore` (`.env.elefix`; `env/` non è
  un'app).
- [x] **ok** `CHANGELOG.md` con `## [vX.Y.Z] - data` e `### Riepilogo` per
  ogni tag (§14.5) — controllato da `ChangelogTests` con la regex di ELEFIX.
- [x] **ok** Settings dal contratto: `SECRET_KEY` (obbligatoria in prod),
  `DEBUG`, `ALLOWED_HOSTS`, `CACHE_URL` (obbligatoria in prod),
  `CORS_ALLOWED_ORIGINS`, `SITE_URL*`, `ELEFIX_*`, `WIDGET_*` (§4, §9) —
  `settings.py:229-391`.
- [x] **fatto ora** `DB_*` obbligatorie in produzione: senza `DB_NAME` il
  container ripiegava in silenzio su SQLite dentro il layer effimero (dati
  persi al primo recreate). Ora non parte — `settings.py:316-321`, test
  `ProductionSettingsTests`.
- [x] **ok** Cookie e proxy: `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`,
  `SECURE_PROXY_SSL_HEADER`, `SESSION_COOKIE_DOMAIN=None` per più domini
  (§9, §24.9) — `settings.py:273,303-305`. Intestazioni: HSTS, referrer
  policy, `X-Frame-Options: SAMEORIGIN`, `nosniff` (default Django).
- [x] **ok** Niente credenziali nel codice (§15) — l'unica chiave scritta è
  quella di sviluppo Django, rifiutata con `DJANGO_ENV=prod`.
- [x] **ok** Widget feedback (§6, obbligatorio): `elefix_widget.enabled: true`
  (`elefix.yaml:207`), script con `data-elefix-token` solo se c'è
  `WIDGET_TOKEN` (`backend/spa.py:251`), montato una volta nel layout del
  pannello (`admin_spa`) e mai nel sito pubblico (test `WidgetPlacementTests`).
- [x] **fatto ora** Riga nei log anche col widget montato (§6.5): prima solo
  il ramo "non montato" lasciava traccia; ora una riga per processo in
  entrambi i casi, con `WIDGET_PROJECT` — `backend/spa.py`, `WidgetLogTests`.
- [ ] **da coordinare** Widget fuori dalle pagine con token monouso (§6.2,
  checklist §15): oggi il pannello non ne ha. Le pagine `/setup-account` e
  reset password del branch `v3/magic-link`, se staranno sotto `/gestione/`,
  devono essere escluse in `admin_spa`/`widget_tag`.
- [x] **ok** Reverse proxy interno: un solo processo Django serve sito,
  pannello e `/api` sulla stessa origine (§15 Networking) — `backend/urls.py:84-91`.
- [x] **ok** Email via broker solo con `ELEFIX_EMAIL_ENABLED=1`, `account`
  gratuite, `notification` con l'add-on e `402/403` come stati (§22.8) —
  `settings.py:401-410`, `backend/elefix_email.py`, `biglietteria/outbox.py`.
- [x] **fatto ora** Mittente col brand del sito (§22.9): `DEFAULT_FROM_EMAIL`
  era `ELEFIX_EMAIL_FROM_DEFAULT` così com'è, cioè "ELEFIX <no-reply@…>", e
  il broker riceveva `from_name: "ELEFIX"` per le email di Django fuori dalla
  coda dei biglietti. Ora si tiene l'indirizzo e il nome è `SITE_NAME` (→
  `ELEFIX_INSTANCE_DISPLAY_NAME` → "GetInvolved") — `settings.py:411-424`.
- [x] **ok** Staging: email solo a indirizzi di prova con
  `ELEFIX_ENVIRONMENT=staging` (§36.4) — `backend/staging_email.py`.
- [x] **ok** Fallback senza add-on documentato e implementato (Servizi e
  Add-on, §15 Documentazione): Google Maps, Wallet, Servizio email —
  `docs/ELEFIX.md`, "Servizi ELEFIX usati".
- [x] **ok** Standby (§35): SIGTERM pulito di gunicorn e scheduler
  (`docker-entrypoint.sh:48-68`, `run_scheduler.py:52`), riconnessione al DB
  (`CONN_HEALTH_CHECKS`, `connect_timeout`, `settings.py:322-325`), Redis solo
  cache, job tolleranti al ritardo dichiarati in `docs/ELEFIX.md`.
- [x] **ok** Log su stdout (§13) — `settings.py` (`LOGGING`), access log di gunicorn.
- [x] **ok** Env extra del manifest documentate (§15 Documentazione) —
  `docs/ELEFIX.md`, `docs/API_BIGLIETTERIA.md`, `.env.example`; ora lo
  controlla un test.
- [x] **fatto ora** README con l'istanza locale e `.env.elefix` (§15
  Documentazione, §33): mancava. Sezione "Istanza locale ELEFIX" nel README.
- [x] **fatto ora** Compose di sviluppo `docker-compose.dev.yml` (§33.5):
  pubblica solo `${PORT}` e `${BACKEND_PORT}`, `.env.elefix` con
  `required: false`, bind mount con ricarica a caldo e polling, `node_modules`
  in volumi, Postgres proprio, `backend/Dockerfile.dev`. Il sito fa da
  ingresso unico come in produzione (`DEV_PROXY_*` in `client/vite.config.js`,
  `VITE_HMR_CLIENT_PORT` in `admin/vite.config.js`). Docker era spento: provati
  `docker compose config` e, senza container, i tre server con il proxy
  (sito, `/api`, `/gestione/`, ricarica a caldo del pannello attraverso il
  proxy) in Edge headless.
- [x] **fatto ora** `CLAUDE.md` con le regole del changelog di ELEFIX (§15
  Documentazione): mancavano.

### Facoltativi

- [x] **fatto ora** Identità dell'utente al widget nel pannello (§6.2):
  posizione del pulsante per persona (postazione condivisa all'ingresso) e
  autore della segnalazione — `admin/src/elefixWidget.ts`, chiamato da
  `usePanelSession.ts` dopo il profilo; test `tests/unit/elefixWidget.test.ts`.
- [x] **ok** Dashboard GA4 dell'istanza (§7.5) — `GET /api/elefix/analytics/`.
- [x] **ok** Stripe Connect, alert in pull (§8, §8.6.1), Google Maps (§25),
  Google Wallet (§37): integrati (tabella sopra).
- [ ] **da decidere** Raccolta GA4 sul sito (§7.2-7.3), con consenso cookie:
  vedi "Analytics sul sito" sopra.
- [x] **fatto ora** Login con Google (§29), anche dentro l'app Android (§29.12) — `backend/accesso_social/`.
- [x] **fatto ora** PageSpeed nel pannello (§23): pagina Servizi ELEFIX
  (branch `v3/addon-piattaforma`).
- [x] **fatto ora** ui-flags e listing add-on (§19, §20), con la pagina
  Servizi ELEFIX e l'helper condiviso (branch `v3/addon-piattaforma`).
- [x] **fatto ora** Abbonamento Booking (§17) e Google Business Profile
  (§21), con fallback (branch `v3/addon-piattaforma`).
- [x] **fatto ora** (branch `v3/addon-documenti`) SDI (§16), Open Banking (§28),
  Firma (§27), AI (§30), ognuno col fallback senza add-on e la capability
  `invoicing` nel manifest: docs/ELEFIX.md, "Add-on documenti".
- [x] **fatto ora** App Android (§26), App desktop (§31), WhatsApp (§18):
  gusci `mobile/` e `desktop/`, `social_login` dichiarata; `push`/`desktop` si
  dichiarano quando i workflow passano da `ci/github-workflows/` a
  `.github/workflows/` (token senza scope `workflow`); fallback per ognuno (`docs/ELEFIX.md`,
  "Comunicazione e app"). Va provato su un telefono e un PC veri (checklist §15).

### Servizi gratuiti: copertura (branch `v3/addon-piattaforma`)

Tabella "Servizi inclusi" della guida, la stessa che mostra la pagina Servizi
ELEFIX (`piattaforma/views.py`, `SERVIZI_INCLUSI`): provisioning, widget,
Stripe Connect, dominio, magic-link, backup, log, email `account`, listing e
ui-flags, PageSpeed **usati**; token/piani **non serve** (il metering è di
ELEFIX). Buchi rimasti:

- **GA4 sul sito** (§7.2): la dashboard è nel pannello (Statistiche), la
  raccolta con gtag aspetta la decisione sul consenso ai cookie.
- **Login con Google** (§29): fatto (`backend/accesso_social/`); la pagina
  lo segna "in uso" da sola quando ELEFIX inietta `SOCIAL_LOGIN_ENABLED=1`.
- **Stripe alert in push** (§8.6.2): non implementato di proposito (basta il
  pull, vedi tabella).
- [ ] **non toccato** anime.js (§32): raccomandazione, non requisito.

### Da fare sulla piattaforma (ELEFIX)

- `Project.allowed_origins` del progetto collegato all'istanza deve
  contenere anche `https://busthorror.com` (§6.4): ELEFIX aggiunge da solo
  solo l'URL del primo provisioning; senza, il widget risponde `403` dal
  dominio personalizzato.
- Per usare l'istanza locale (§33) va creata in ELEFIX un'istanza "Locale —
  Docker sul mio PC" del prodotto: `docker-compose.dev.yml` arriva al
  catalogo col prossimo tag.
- `WIDGET_TOKEN` vuoto = istanza senza progetto collegato (§6.5): collegare
  il progetto e poi "Ricrea container".
