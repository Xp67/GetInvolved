# Amici

App Django `backend/amici/`, sezione **Amici** del profilo del sito e pagina `/amici/invito/<codice>`.
Serve a sfidare gli amici nelle classifiche dei giochi (`docs/API_GIOCHI.md`, `ambito=amici`).

- **Richieste reciproche**, come in un social: A chiede, B accetta o rifiuta. L'amicizia vale nei due versi.
- **Link d'invito personale**: chi lo apre da loggato diventa amico di chi l'ha mandato con un clic.
- **Ricerca per nickname del giocatore** (quello delle classifiche, `giochi.ProfiloGiocatore`), mai per email o nome.
- **Privacy**: degli altri si vedono solo **nickname e avatar** (o l'iniziale). Niente email, nome, username, id utente.
- Per usare gli amici serve un **nickname** (`PUT /api/giochi/profilo/`): chi non ce l'ha non è cercabile e non ha un link d'invito.

## Modelli

| Modello | Cosa contiene |
|---|---|
| `RichiestaAmicizia` | `da`, `a`, `stato`, `via` (`ricerca` o `invito`), `creata_il`, `risposta_il`, `chiusa_il` |
| `CodiceInvito` | il codice del link d'invito di un utente (10 caratteri senza 0/o/1/l/i, circa 50 bit), creato alla prima lettura |

Stati della richiesta:

| `stato` | |
|---|---|
| `in_attesa` | mandata, senza risposta |
| `accettata` | **amici**: l'amicizia è la richiesta accettata, in qualunque verso |
| `rifiutata` | rifiutata da chi l'ha ricevuta |
| `annullata` | ritirata da chi l'aveva mandata |
| `rimossa` | amicizia tolta da uno dei due |

Le righe non si cancellano: servono per i limiti anti-spam (le richieste annullate contano) e per gli organizzatori (admin Django, sezione «Amici»).

Vincoli:

- niente richieste a se stessi (anche come vincolo del database);
- **una sola richiesta aperta** (`in_attesa` o `accettata`) per coppia, in qualunque verso: vincolo del database su `(da, a)` più il controllo del verso opposto, con le righe dei due utenti bloccate (`select_for_update`) durante l'operazione;
- se B manda una richiesta ad A mentre quella di A verso B è in attesa, **diventa accettazione** (nessuna seconda riga);
- dopo un rifiuto chi aveva chiesto non può richiedere alla stessa persona per `GIORNI_DOPO_RIFIUTO` giorni; chi ha rifiutato può invece chiedere lui quando vuole.

## Endpoint

Prefisso `/api/amici/`. JSON. Tutti vogliono l'accesso (JWT di `/api/token/`), tranne la lettura di un invito. Errori nella forma `{"codice": "...", "errore": "messaggio in italiano"}`.

Una **persona** è sempre `{"nickname": "Lanterna Viola", "avatar": "https://…/media/avatars/x.png"}` (`avatar` `null` se non c'è la foto: il sito mostra l'iniziale).

### `GET /api/amici/`

Tutto quello che serve alla sezione del profilo.

```json
{"nickname": "Zucchino",
 "invito": {"codice": "ugtg9netdy"},
 "amici":    [{"id": 12, "nickname": "Lanterna Viola", "avatar": null, "dal": "2027-10-02T18:00:00Z"}],
 "ricevute": [{"id": 15, "nickname": "Pipistrello", "avatar": null, "creata_il": "2027-10-03T09:12:00Z"}],
 "inviate":  [{"id": 16, "nickname": "Ragno Nero", "avatar": null, "creata_il": "2027-10-03T09:13:00Z"}]}
```

- `id` è l'id della **richiesta** (per `amici`, quella accettata che fa l'amicizia), non dell'utente.
- Senza nickname: `nickname` e `invito` sono `null` (le liste vuote): il sito chiede prima di sceglierlo.
- `amici` in ordine alfabetico di nickname.

### `POST /api/amici/richieste/` — manda una richiesta

Corpo: `{"nickname": "Zucchino"}` (senza distinguere maiuscole e accenti).

| Risposta | Quando |
|---|---|
| `201 {"esito": "inviata", "richiesta": 16, "persona": {…}}` | richiesta mandata |
| `200 {"esito": "accettata", …}` | l'altro ti aveva già chiesto: ora siete amici |
| `400 nickname` | nickname vuoto |
| `400 a_te_stesso` | il tuo nickname |
| `404 non_trovato` | nessun giocatore con quel nickname (o escluso dalle classifiche) |
| `409 nickname_mancante` | non hai ancora un nickname |
| `409 gia_inviata`, `gia_amici` | doppione |
| `409 non_ora` | ti ha rifiutato meno di `GIORNI_DOPO_RIFIUTO` giorni fa |
| `409 troppi_amici` | uno dei due ha già `AMICI_MAX` amici |
| `429 troppe_richieste` | oltre `RICHIESTE_MAX_GIORNO` richieste nelle ultime 24 ore |
| `429 troppe_in_attesa` | oltre `RICHIESTE_IN_ATTESA_MAX` richieste in attesa |

### Risposte e rimozioni

Rispondono con il riepilogo aggiornato (come `GET /api/amici/`). Se la richiesta non c'è, non è in attesa o non spetta a te: `404 non_trovata` (stessa risposta, per non dire se esiste).

| Endpoint | Chi | Effetto |
|---|---|---|
| `POST /api/amici/richieste/<id>/accetta/` | chi l'ha ricevuta | `accettata`: amici (serve il nickname; `409 troppi_amici` oltre il limite) |
| `POST /api/amici/richieste/<id>/rifiuta/` | chi l'ha ricevuta | `rifiutata`; sparisce dalle liste di entrambi |
| `DELETE /api/amici/richieste/<id>/` | chi l'ha mandata | `annullata` (si può richiedere dopo, contando nei limiti) |
| `DELETE /api/amici/amicizie/<id>/` | uno dei due amici | `rimossa`: non siete più amici, si può richiedere |

### `GET /api/amici/cerca/?q=zuc`

Giocatori per nickname, normalizzato come i nickname (minuscole, senza accenti):

- da 3 caratteri (`RICERCA_MIN_PREFISSO`): nickname che **cominciano** con il testo;
- sotto i 3 caratteri: solo il nickname **esatto**;
- mai ricerca nel mezzo, mai l'elenco completo: al massimo `RICERCA_MAX` risultati, prima il nickname esatto;
- esclusi: te stesso, chi non ha nickname, chi ha `escluso_classifiche`.

```json
[{"nickname": "Zucchino", "avatar": null, "relazione": "nessuna"}]
```

`relazione`: `nessuna`, `amico`, `inviata` (gliel'hai mandata tu), `ricevuta` (te l'ha mandata lui: "Aggiungi" la accetta). Limite `cerca_utente` per utente (`429`).

### Link d'invito

Sul sito: `https://<dominio>/amici/invito/<codice>`.

**`GET /api/amici/invito/<codice>/`** — pubblico (limite `invito_ip` per IP). Con un JWT valido dice anche la relazione:

```json
{"persona": {"nickname": "Lanterna Viola", "avatar": null}, "relazione": "nessuna", "nickname_mio": true}
```

`relazione` e `nickname_mio` sono `null` senza accesso; `relazione` vale `tu` sul proprio link. `404 invito_non_valido` se il codice non esiste, è stato rigenerato o il proprietario è escluso dalle classifiche.

**`POST /api/amici/invito/<codice>/`** — con accesso: diventa amico del proprietario **subito**. Condividere il link è il consenso di chi l'ha creato, chi lo apre conferma con il clic. Una richiesta in attesa fra i due (in qualunque verso) diventa accettata.

| Risposta | |
|---|---|
| `200 {"esito": "amici", "persona": {…}}` | appena diventati amici |
| `200 {"esito": "gia_amici", …}` | lo eravate già |
| `400 a_te_stesso` | è il tuo link |
| `401` | senza accesso: il sito manda a `/login?redirect=/amici/invito/<codice>` (o alla registrazione, che passa dall'onboarding e torna lì) |
| `404 invito_non_valido` | come sopra |
| `409 nickname_mancante` | prima scegli il nickname (la pagina lo chiede) |
| `409 troppi_amici`, `429 troppe_richieste` | stessi limiti delle richieste |

**`POST /api/amici/invito/rigenera/`** → `{"codice": "nuovo…"}`: il link vecchio smette di funzionare (serve il nickname).

### Classifica degli amici

`GET /api/giochi/<slug>/classifica/?ambito=amici` (vedi `docs/API_GIOCHI.md`): l'utente più i suoi amici (solo richieste `accettata`), con le posizioni contate fra loro. Le richieste in attesa non contano.

## Limiti e configurazione

In `settings.py` un dizionario `AMICI` (facoltativo) sovrascrive i valori di `amici/conf.py`:

| Chiave | Predefinito | |
|---|---|---|
| `RICHIESTE_MAX_GIORNO` | 30 | Richieste mandate in 24 ore (anche quelle poi annullate) più gli amici aggiunti con un link d'invito |
| `RICHIESTE_IN_ATTESA_MAX` | 50 | Richieste in attesa aperte insieme |
| `AMICI_MAX` | 500 | Amici per utente |
| `GIORNI_DOPO_RIFIUTO` | 30 | Pausa prima di poter richiedere a chi ti ha rifiutato |
| `RICERCA_MAX` | 10 | Risultati di una ricerca |
| `RICERCA_MIN_PREFISSO` | 3 | Caratteri minimi per la ricerca per prefisso |
| `LIMITI.cerca_utente` | `30/min` | Ricerche per utente |
| `LIMITI.invito_ip` | `30/min` | Letture e usi dei link d'invito per IP |
| `LIMITI.scrittura_utente` | `60/min` | Richieste, risposte e rimozioni per utente |

I limiti `LIMITI` usano la cache di Django (Redis in produzione), quelli di richieste e amici sono contati sul database.

## Sito

- **Profilo, sezione Amici** (`client/src/pages/sections/Amici.tsx`, vista senza stato `client/src/amici/AmiciView.tsx`): richieste ricevute (Accetta / Rifiuta), ricerca per nickname con "Aggiungi", il link d'invito con "Copia il link" e, dove il browser lo sa fare (di solito il telefono), "Condividi il link" (`navigator.share`), "Crea un link nuovo"; l'elenco degli amici con "Togli dagli amici" (conferma nella riga) e le richieste inviate con "Annulla". Sul telefono prima le richieste da gestire, poi come aggiungere, poi gli amici; da 1200px due colonne. Si apre direttamente con `/profile?sezione=amici`. Senza nickname la sezione chiede di sceglierlo (stessa API del profilo giocatore).
- **Pagina d'invito** `/amici/invito/:codice` (`client/src/amici/InvitoPage.tsx`, pubblica): chi ti invita (avatar e nickname); da sloggato "Accedi" / "Crea un account" con ritorno alla pagina; da loggato "Aggiungi <nickname> agli amici", poi i link ai giochi e agli amici; senza nickname prima il modulo per sceglierlo.
- **Giochi**: scheda **Amici** nelle classifiche di `/giochi` e nella classifica completa `/giochi/:slug/classifica`.

Righe di rotta per `client/src/App.tsx` (in testa ai due file):

```tsx
const ClassificaPage = lazy(() => import('./giochi/ClassificaPage'));
const InvitoPage = lazy(() => import('./amici/InvitoPage'));

<Route path="/giochi/:slug/classifica" element={<Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}><ClassificaPage /></Suspense>} />
<Route path="/amici/invito/:codice" element={<Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}><InvitoPage /></Suspense>} />
```

## Test

```sh
cd backend && python manage.py test amici giochi
cd client && npx vitest run src/amici src/giochi
```

## Cosa manca

- Notifiche (email o nel sito) per una richiesta ricevuta: oggi si vedono aprendo il profilo.
- Bloccare un utente (oltre a rifiutarlo): per ora c'è la pausa dopo il rifiuto e l'esclusione dall'admin.
- `offset` e `ambito` nell'SDK JavaScript dei giochi (`giochi-sdk.js`).
