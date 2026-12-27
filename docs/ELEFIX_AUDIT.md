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
| Job pianificati | — (Standby §35 avverte solo che non girano a istanza ferma) | in casa | `run_scheduler`, job tolleranti al ritardo |
| Anteprime social, SEO, robots | — | in casa | `backend/spa.py`. Lo staging ha già `noindex` da Caddy (§36.4) |
| IP del visitatore | Pattern §24.9 | integrato | `RealClientIpMiddleware` con `CF-Connecting-IP` |
| Analytics: numeri nel pannello | Dashboard GA4 §7.5 | **integrato ora (backend)** | `GET /api/elefix/analytics/` (solo staff) fa da tramite a `self/dashboard/`; risposte sempre 200 con `available`. Manca la scheda nel pannello (sotto) |
| Analytics: raccolta dati sul sito | GA4 gtag.js §7.2 | **da decidere** | ELEFIX inietta `GA4_MEASUREMENT_ID`, ma gtag mette cookie: in Italia serve prima il consenso (Garante). Vedi sotto |
| Login / registrazione / JWT | Login social Google §29 | **da decidere** | vedi sotto |
| Primo amministratore | Onboarding magic-link §10 | **integrato ora** (branch `v3/magic-link`) | hook `issue_magic_link` (`api/management/commands/issue_magic_link.py`): proprietario Super Admin, link monouso hashato; pagina `/setup-account` → login → `/gestione/`; `onboarding-callback` e `GET /api/v1/users/onboarding/status/`. Vedi sotto |
| Reset password | Email `account` §22 | **integrato ora** (branch `v3/magic-link`) | "Password dimenticata?" in `/login`, stessa risposta con o senza account, email `account` dalla coda `OutboxEmail`, link monouso di 60 minuti su `/reimposta-password`, JWT precedenti invalidati, limiti per IP e per email. Vedi sotto |
| Ruoli e permessi | Pattern §24 | in casa | GetInvolved ha già il suo registro (`AppPermission`, `Role`), simile al pattern; §24 è un modello di codice, non un servizio |
| Notifiche push | App Android §26 (add-on) | **da decidere** | non esiste un'app; il sito resta l'esperienza completa |
| Promemoria via WhatsApp | WhatsApp §18 (add-on) | non usato | nessuna funzione oggi la richiede |
| Prestazioni del sito | PageSpeed §23 | non usato | facoltativo: si potrebbe mostrare nel pannello accanto agli analytics |
| Visibilità delle sezioni per add-on | ui-flags §20, listing §19 | non usato | oggi ogni sezione legge le proprie env (`GOOGLE_MAPS_ENABLED`…); basta così |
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
   `GET /api/elefix/analytics/`, solo staff, cache 5 minuti delle risposte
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

### Login con Google (broker SSO §29)

- **Cosa servirebbe**: capability `social_login` e `social_login_policy: jit`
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

### Notifiche push (App Android §26)

- Solo se si vuole un'app: guscio `mobile/` e workflow, add-on a pagamento.
  Oggi biglietti ed email bastano.

## Da fare altrove (file di altri agenti)

- **Pannello**: una scheda "Visite al sito" che chiama `GET /api/elefix/analytics/`
  e mostra un segnaposto se `available` è falso (con `reason`
  `ga4_setup_pending` → "in preparazione"). Ha senso solo dopo la decisione
  su GA4 nel sito.
- **Widget nel pannello**: dopo il `GET` del profilo, dire al widget chi è
  l'utente (memoria della posizione per persona, §6.2):
  `window.ELEFIX_CONFIG = {...(window.ELEFIX_CONFIG ?? {}), user}; window.ELEFIX?.identify?.(user)`
  con `user = { id: String(me.id), email: me.email, name: me.first_name }`.
  Nel codice dell'`admin/` dove si carica il profilo.
- **Sito pubblico**: nessuna riga da aggiungere per il widget (non va montato,
  vedi tabella).
