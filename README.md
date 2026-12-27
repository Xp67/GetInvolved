# GetInvolved

Sito dell'evento con biglietteria e pannello per gli organizzatori. Prodotto a
catalogo **ELEFIX**: ogni sito (per primo `busthorror.com`) è un'istanza
ELEFIX. Come gira in produzione, variabili e servizi ELEFIX: [`docs/ELEFIX.md`](docs/ELEFIX.md).

## Un solo evento per sito

GetInvolved era nata come vetrina dove chiunque poteva creare e pubblicare
eventi. Da dicembre 2026 è un'altra cosa: ogni istanza vende i biglietti di **un
solo evento** (il primo è la festa di Halloween del 31 ottobre 2027 su
`busthorror.com`) e ha parti che esistono solo lì: giochi con classifiche,
programma PR, pagine e grafica dell'evento.

- **Eventi:** li creano, modificano ed eliminano solo gli admin. Chi si registra
  riceve il ruolo `Base`, che non ha più `events.create`, `events.edit_own` e
  `events.delete_own` (migrazione `api` 0018, test in `backend/api/tests.py`).
- **Vetrina:** la home (`/`) è la pagina dell'evento in vetrina, con il suo
  allestimento (colori, font dei titoli, sfondo, immagine social). Nel pannello,
  sezione "Vetrina del sito" (permesso `site.showcase_manage`, solo Super Admin):
  si prepara l'allestimento del prossimo evento, lo si guarda in anteprima
  (`/?anteprima=<id>`) e lo si mette in vetrina con una conferma. Solo eventi
  pubblicati. Senza evento: pagina "prossimo evento in arrivo". Anteprime social
  della home dall'evento in vetrina. Dettagli e API: [`docs/VETRINA.md`](docs/VETRINA.md).
  L'allestimento è un modello one-to-one (`vetrina.EventTheme`) e non campi su
  `Event`: `Event` è già il modello più collegato del progetto, il tema serve
  solo al sito pubblico e ha un permesso suo.
- **Statistiche:** nel pannello, sezione "Statistiche" (permesso
  `site.stats_view`, solo Super Admin): visite del sito dalla dashboard GA4 che
  ELEFIX aggrega per l'istanza (`GET /api/elefix/analytics/`, 7 o 30 giorni,
  pagine più viste, provenienza) e i numeri della festa senza cookie (biglietti,
  giocatori). I numeri GA4 arrivano solo dopo il banner del consenso: vedi
  [`docs/ELEFIX_AUDIT.md`](docs/ELEFIX_AUDIT.md).
- **Servizi ELEFIX:** nel pannello, sezione "Servizi ELEFIX" (permessi
  `services.view` e `services.google_business`, solo Super Admin): stato di
  tutti gli add-on ELEFIX con il fallback e il link al portale, PageSpeed della
  home, scheda Google Business Profile (con l'add-on). Fasce "prenota ora, paga
  all'ingresso" con l'Abbonamento Booking. Helper condiviso per sapere se un
  add-on è attivo o nascosto: [`docs/ELEFIX.md`](docs/ELEFIX.md), "Servizi e add-on".
- **Tolto il vecchio GetInvolved multi-evento:** niente onboarding né "Dati
  organizzatore" per chi crea eventi, niente città e generi musicali nel
  profilo, niente sezioni Dev Tools (permesso `developer.view`), niente vecchie
  API di acquisto diretto, convalida e Wallet (`/api/tickets/purchase/`,
  `/api/tickets/validate/`, `/api/tickets/event/<id>/`,
  `/api/tickets/<id>/download/google/`) né elenco pubblico degli eventi
  (`/api/event/public/`): il pannello prende l'evento corrente da
  `/api/vetrina/`. Restano gli eventi nel pannello (`/api/event/`, staff),
  `/api/tickets/my/` e il PDF del singolo biglietto
  (`/api/tickets/<id>/download/pdf/`), usati da "I miei biglietti".
- **Resti ancora da convertire:** il pannello eventi resta pensato per più
  eventi.

| Cartella | Cosa | In produzione |
|---|---|---|
| `backend/` | Django + DRF (app `api`, ruoli e permessi in `api/permission_registry.py`) | `/api/`, `/admin/`, `/media/` |
| `backend/biglietteria/` | biglietteria: ordini, pagamento (broker Stripe Connect ELEFIX), QR, PDF, email, Wallet, scanner, rimborsi. API: [`docs/API_BIGLIETTERIA.md`](docs/API_BIGLIETTERIA.md) | `/api/biglietteria/` |
| `backend/giochi/` | giochi del sito: partite, classifiche, obiettivo di comunità, SDK JS. API: [`docs/API_GIOCHI.md`](docs/API_GIOCHI.md) | `/api/giochi/`, `/static/giochi/giochi-sdk.js` |
| `backend/pr/` | programma PR: codici e link dei PR, sconti e provvigioni per evento, classifica, pagamenti ai PR. Regole e API: [`docs/PROGRAMMA_PR.md`](docs/PROGRAMMA_PR.md) | `/api/pr/`, `/api/biglietteria/pr-codes/validate/` |
| `backend/vetrina/` | vetrina: evento mostrato in home e allestimento di ogni evento. API: [`docs/VETRINA.md`](docs/VETRINA.md) | `/api/vetrina/` |
| `backend/fatture/`, `bonifici/`, `liberatorie/`, `spese/` | add-on ELEFIX "documenti": fatture SDI, pagamento con bonifico (Open Banking), liberatorie firmate (Firma SES), spese dell'evento con lo scontrino letto dall'AI; ognuno funziona anche senza l'add-on. Vedi [`docs/ELEFIX.md`](docs/ELEFIX.md), "Add-on documenti" | `/api/fatture/`, `/api/bonifici/`, `/api/liberatorie/`, `/api/spese/` |
| `backend/comunicazione/`, `backend/accesso_social/` | avvisi, WhatsApp, push dell'app Android, accedi con Google (add-on e servizi ELEFIX, [`docs/ELEFIX.md`](docs/ELEFIX.md) "Comunicazione e app") | `/api/comunicazione/`, `/api/push/`, `/api/v1/auth/social/` |
| `client/` | sito pubblico, React + Vite + TS; la home è l'evento in vetrina | `/` |
| `admin/` | pannello organizzatore, React + Vite + MUI + TS; scanner all'ingresso con service worker offline | `/gestione/`, `/gestione/scanner/<id>` |
| `shared/` | codice comune ai due frontend (`@shared/...`) | |
| `mobile/`, `desktop/` | gusci ELEFIX: app Android (Capacitor) e app per Windows (Tauri), costruiti da ELEFIX coi workflow `mobile-android.yml` e `desktop-windows.yml` (oggi in `ci/github-workflows/`, da spostare in `.github/workflows/`: [`ci/github-workflows/README.md`](ci/github-workflows/README.md)) | APK e installer |

Comandi da Git Bash su Windows (`.venv/Scripts/python`); su Linux/macOS
`.venv/bin/python`.

```
-- First time
cp .env.example .env                                  # DEBUG=1, SQLite: va bene così in locale
cd backend && py -3.12 -m venv .venv && .venv/Scripts/pip install -r requirements.txt
cd backend && .venv/Scripts/python manage.py migrate
cd admin && npm ci
cd client && npm ci

-- Run
cd backend && .venv/Scripts/python manage.py runserver        # API su http://localhost:8000
cd backend && .venv/Scripts/python manage.py run_scheduler    # job pianificati (facoltativo, altro terminale)
cd client && npm run dev                                      # sito su http://localhost:3001
cd admin && npm run dev                                       # pannello su http://localhost:3000/gestione/

-- Test
cd backend && .venv/Scripts/python manage.py test                                    # tutti i test (api, backend, biglietteria, giochi, pr, vetrina)
cd backend && BIGLIETTERIA_CONCURRENCY_TESTS=1 .venv/Scripts/python manage.py test biglietteria   # più i test di concorrenza
cd backend && .venv/Scripts/python manage.py makemigrations --check --dry-run
node backend/giochi/tests/js/sdk.test.mjs                                            # SDK dei giochi
node backend/giochi/verificatori/zucco/aggiorna.mjs --controlla                      # copia delle regole di Zucco integra
cd client && npm test && npm run test:e2e                                            # Vitest + Playwright (Edge di sistema, API simulate)
cd admin && npm run test:unit && npm run build && npx playwright test                # scanner, service worker, sessione offline
cd admin && npm run build && npx tsc --noEmit -p .
cd client && npm run build && npx tsc --noEmit -p .

-- Come in produzione, in locale (un solo server, build vere)
cd admin && npm run build && cd ../client && npm run build && cd ..
rm -rf backend/frontend_dist && cp -r client/dist backend/frontend_dist && cp -r admin/dist backend/frontend_dist/gestione
cd backend && .venv/Scripts/python manage.py collectstatic --noinput             # /static/ (admin Django, SDK giochi)
cd backend && DEBUG=0 SITE_URL=http://localhost:8000 .venv/Scripts/python manage.py runserver --noreload
# http://localhost:8000/  http://localhost:8000/gestione/  http://localhost:8000/api/health
# http://localhost:8000/api/giochi/  http://localhost:8000/static/giochi/giochi-sdk.js

-- Database
cd backend && .venv/Scripts/python manage.py makemigrations
cd backend && .venv/Scripts/python manage.py migrate
# Migrazioni solo con makemigrations, mai scritte a mano.
# Mai modificare una migrazione già applicata in produzione: aggiungerne una nuova.

-- Deploy: istanza ELEFIX (https://busthorror.com)
# Setup una tantum, dominio e prima istanza: docs/ELEFIX.md
# CHANGELOG.md: nuova sezione "## [vX.Y.Z] - AAAA-MM-GG" con "### Riepilogo"
git tag vX.Y.Z
git push --follow-tags
# ELEFIX → prodotto getinvolved → "Sync ora" → istanza → "Aggiorna" a vX.Y.Z
-- Log e stato (sul server ELEFIX)
docker logs -f inst_<slug>_app
docker exec inst_<slug>_app curl -s localhost:8000/api/health
-- Back
# ELEFIX fa un dump del DB prima di ogni aggiornamento e, se fallisce, torna da solo
# all'immagine e al DB precedenti. A mano: rollback dell'aggiornamento dal portale ELEFIX,
# oppure un nuovo tag con la correzione.

-- Admin
cd backend && .venv/Scripts/python manage.py createsuperuser                  # locale
# Istanza ELEFIX: il primo admin arriva col magic-link di ELEFIX (/setup-account, docs/ELEFIX.md).
# Per reinviarlo: "Reinvia" dal portale ELEFIX; a mano, in emergenza:
docker exec -it inst_<slug>_app python manage.py createsuperuser
# Pannello organizzatore: /gestione/login   Admin Django: /admin/

-- Backup
# Database: pg_dump notturno di ELEFIX, ripristino dal portale team ELEFIX.
# Upload (/media): NON sono nel backup ELEFIX, salvarli a parte (docs/ELEFIX.md).
```

In sviluppo i due server Vite chiamano le API su `http://localhost:8000`
(`VITE_API_URL` per cambiarlo). In produzione è tutto sulla stessa origine e
le chiamate sono relative: gli URL di base stanno in `shared/src/env.ts`
(`@shared/env`).

Biglietteria in locale: con `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET` di test
nel `.env` paga con Stripe diretto, su ELEFIX passa dal broker (vedi
`docs/API_BIGLIETTERIA.md`, "Configurazione"). I giochi sono dell'evento e si
aggiungono dal pannello (Gestione evento, sezione Giochi) o con
`manage.py crea_giochi [--evento <id>]` (vedi `docs/API_GIOCHI.md`).

### Istanza locale ELEFIX (`.env.elefix`)

Per provare in locale le funzioni che passano da ELEFIX (email, widget,
pagamenti, Google Maps, Wallet) con il token di un'istanza vera (guida ELEFIX
§33): nel pannello ELEFIX si crea un'istanza **locale** del prodotto
`getinvolved`, poi ELEFIX Desktop ("Esegui in locale", cartella di questo
repo) scrive `.env.elefix` nella radice e lancia `docker-compose.dev.yml`.
A mano, con `.env.elefix` scaricato dalla pagina dell'istanza:

```
docker compose -p elefix-<slug> -f docker-compose.dev.yml --env-file .env.elefix up -d --build
# sito http://localhost:<PORT>/   pannello http://localhost:<PORT>/gestione/   API anche su :<BACKEND_PORT>
docker compose -p elefix-<slug> -f docker-compose.dev.yml exec backend python manage.py createsuperuser
docker compose -p elefix-<slug> -f docker-compose.dev.yml down                # i dati restano nel volume
```

`.env.elefix` contiene il token dell'istanza ed è nel `.gitignore`. Il compose
ha un Postgres suo (niente dati condivisi con ELEFIX), Django con ricarica a
caldo, il processo dei job, e i due server Vite: il sito sulla porta `PORT`
fa da ingresso unico come in produzione (`/api`, `/media`, `/admin` a Django,
`/gestione/` al server del pannello; `DEV_PROXY_*` in `client/vite.config.js`).

Il vecchio self-hosting con `docker-compose.yml` e sottodomini `api.`/`admin.`
non è più supportato: vedi "File e codice legacy" in `docs/ELEFIX.md`.
