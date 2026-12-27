# Vetrina del sito

La home del sito pubblico (`/`) è la pagina **dell'evento in vetrina**, allestita
con i colori e le immagini di quell'evento. Un evento alla volta: l'admin sceglie
quale. Senza evento in vetrina la home mostra una pagina neutra "Il prossimo
evento è in arrivo".

Codice: app Django `backend/vetrina/`, sito `client/src/vetrina/` +
`client/src/pages/Home.tsx`, pannello `admin/src/vetrina/` (sezione "Vetrina
del sito").

## Come si usa (pannello `/gestione/`)

1. Crea l'evento dalla sezione **Eventi** (hero, locandina e logo si caricano lì).
2. In **Vetrina del sito** → **Allestimento**: colori, font dei titoli e del
   testo (si scelgono da campioni scritti nel font stesso), immagine di sfondo,
   immagine per i social. Il pannello avvisa se un abbinamento di
   colori è poco leggibile (contrasto WCAG sotto 4,5:1).
3. **Anteprima** → Telefono, Tablet o Desktop: apre `/?anteprima=<id>` in una
   finestra popup (vedi "Anteprima in popup"), con il tema e i testi di
   quell'evento anche se è in bozza. Il pubblico continua a vedere l'evento in
   vetrina.
4. Quando l'evento è **pubblicato**: **Metti in vetrina** → conferma. La home
   cambia subito (al massimo 30 secondi di cache).

Dopo la festa il job degli eventi lo porta a `CONCLUDED`: la home lo mostra
ancora, con le vendite chiuse e "La festa è finita", finché non si mette in
vetrina il prossimo. Se l'evento in vetrina torna in bozza, viene annullato
(`TO_BE_REFUNDED`) o archiviato, la home mostra la pagina neutra.

## Permesso

`site.showcase_manage` (categoria **Sito**): scegliere l'evento in vetrina,
modificare l'allestimento, vedere le anteprime. Ce l'ha il Super Admin; il ruolo
`Base` no. Sui database esistenti lo crea il `post_migrate` di `vetrina`
(`vetrina/apps.py`), sui nuovi la migrazione RBAC di `api` (legge
`PERMISSION_SEED`). Si può dare ad altri ruoli dal pannello Ruoli e Permessi.

## Modello dei dati

- **`vetrina.EventTheme`**, one-to-one con `api.Event` (`event.theme`), creato al
  primo salvataggio dell'allestimento. Senza riga si usa il tema predefinito.

  | Campo | Note |
  |---|---|
  | `primary_color` | pulsanti, bordo dei biglietti (`#RRGGBB`) |
  | `accent_color` | data, dettagli |
  | `text_color` | testo |
  | `surface_color` | riquadri |
  | `heading_font` | font dei titoli, lista chiusa (sotto), default `sistema` |
  | `body_font` | font del testo, lista chiusa (sotto), default `archivo` |
  | `background_image` | dietro tutta la pagina (`media/vetrina/sfondi/`) |
  | `og_image` | anteprime social, 1200×630 consigliato (`media/vetrina/social/`) |

  Restano su `Event` e il tema li riusa: `background_color` (sfondo pagina),
  `hero_image`, `poster_image`, `organizer_logo`.
- **`vetrina.SiteSettings`**: una sola riga (pk=1, `SiteSettings.load()`) con
  `showcase_event`, `updated_at`, `updated_by`.

### Font

Liste chiuse in `EventTheme.HEADING_FONT_CHOICES` e `BODY_FONT_CHOICES`
(valori fuori lista: 400). Tutti in bundle da `@fontsource` /
`@fontsource-variable`, con le accentate dell'italiano nel sottoinsieme latin
(verificato sui file). Licenze: SIL OFL 1.1, tranne Permanent Marker e Special
Elite (Apache 2.0).

| Titoli | Carattere |
|---|---|
| `sistema`, `roboto`, `serif` | i tre di prima (sistema, Roboto, Georgia) |
| `creepster`, `nosifer`, `butcherman`, `metal-mania` | horror |
| `unifraktur` (UnifrakturMaguntia) | gotico, blackletter leggibile |
| `bebas-neue`, `oswald`, `anton` | condensati |
| `abril-fatface` | retrò |
| `playfair` (Playfair Display) | elegante |
| `permanent-marker` | scritto a mano |
| `special-elite` | macchina da scrivere |

Testo: `archivo` (il font del sito, predefinito), `inter`, `work-sans`,
`ibm-plex-sans`, `merriweather-sans`, `lora` (serif). Tutti variabili.

Un font nuovo va aggiunto in quattro posti: le liste del modello (con una
migrazione), `shared/src/vetrina/fonts.ts` (famiglia CSS; un test del backend
controlla che le chiavi coincidano), i caricatori del sito
(`client/src/vetrina/fonts.ts`, un test controlla che ci siano tutti) e del
pannello (`admin/src/vetrina/fontLoader.ts`).

I colori si validano sul server (`#RRGGBB`, salvati in maiuscolo), anche
`Event.background_color` dall'editor dell'evento (migrazione `api` 0019, solo
validatore).

**Perché un modello one-to-one e non campi su `Event`:** `Event` è già il nodo
più collegato del progetto (serializer, biglietteria, PR, scanner, wallet).
L'allestimento è una cosa sola del sito pubblico: tenerlo a parte non allarga
`EventSerializer` e il pannello eventi, si può svuotare o rifare senza toccare
l'evento, e ha permessi suoi (`site.showcase_manage` invece di `events.edit_*`).
I campi grafici che `Event` aveva già restano dove sono, così la pagina
`/event/<id>` e l'editor dell'evento non cambiano.

## API

### `GET /api/vetrina/` (pubblica)

```json
{
  "event": { "...": "l'evento come GET /api/event/<id>/ (EventSerializer)" },
  "theme": {
    "background_color": "#0B0B0B", "surface_color": "#1A1A1A", "text_color": "#F5F5F5",
    "primary_color": "#FF6600", "on_primary_color": "#000000",
    "accent_color": "#7A00CC", "on_accent_color": "#FFFFFF",
    "heading_font": "creepster", "body_font": "lora",
    "background_image": "/media/vetrina/sfondi/nebbia.jpg", "hero_image": null,
    "poster_image": null, "logo": null, "og_image": "/media/vetrina/social/og.jpg",
    "updated_at": "2026-12-27T03:00:00+00:00"
  },
  "preview": false
}
```

Senza evento in vetrina (o non più visibile): `{"event": null, "theme": null,
"preview": false}`. URL delle immagini relativi (valgono per tutti i domini
dell'istanza). Risposta in cache di Django per `VETRINA_CACHE_SECONDS` (default
30), svuotata a ogni salvataggio di evento, fasce, programma, allestimento o impostazioni;
`Cache-Control: public, max-age=15`.

`?anteprima=<id>`: lo stesso per un evento qualsiasi (anche in bozza),
`"preview": true`, `Cache-Control: private, no-store`. Anonimo 401, senza
permesso 403, id inesistente 404, id non numerico 400.

### `GET/PUT /api/vetrina/impostazioni/` (`site.showcase_manage`)

`GET` → `showcase_event` (id o null), `showcase_event_details`, `updated_at`,
`updated_by_name`, `events` (tutti gli eventi con `is_showcase`,
`can_showcase`, `theme_updated_at`), `fonts` e `body_fonts` (valori e nomi
delle liste chiuse dei titoli e del testo).

`PUT {"showcase_event": <id>|null}` → cambia l'evento in vetrina. Solo eventi
`PUBLISHED` (altrimenti 400 su `showcase_event`). La conferma è nel pannello.

### `GET/PATCH /api/vetrina/eventi/<id>/tema/` (`site.showcase_manage`)

JSON o multipart (per le immagini). Campi: i colori sopra più
`background_color` (scritto su `Event`), `heading_font`, `body_font`, `background_image`,
`og_image`; `remove_background_image` / `remove_og_image` a `true` per
toglierle. `hero_image`, `poster_image`, `logo` in sola lettura.

### Programma della serata: `PUT /api/event/<id>/program/`

Gli orari della notte ("La notte, ora per ora" sulla pagina Evento). Modello
`api.EventProgramItem` collegato a `Event` (`related_name="program_items"`,
cancellato con l'evento): `time` (ora), `title` (max 120, obbligatorio), `text`
(facoltativo, max 500), `order`; ordinamento `order`, poi `id`. Un modello e non
un JSONField: id stabili, validazione dei campi di Django, ordinamento e
cascata gratis, niente schema JSON da controllare a mano.

Lettura: campo `program` (sola lettura) dell'evento in `EventSerializer`,
quindi anche in `GET /api/vetrina/` (con e senza `?anteprima=`) e in
`GET /api/event/<id>/`:

```json
"program": [
  {"id": 7, "time": "22:00", "title": "Si aprono i cancelli", "text": "Ingresso con il QR.", "order": 0},
  {"id": 8, "time": "23:00", "title": "Primo set", "text": "", "order": 1}
]
```

`time` è sempre `HH:MM` (24 ore, senza secondi); lista vuota se non c'è
programma: il sito mostra allora solo la descrizione.

Scrittura: `PUT /api/event/<id>/program/` con `{"program": [{"time": "22:00",
"title": "...", "text": "..."}, ...]}` riscrive l'intera lista in una
transazione, nell'ordine inviato (`order` = posizione; `id` e `order` in
ingresso sono ignorati). `time` accetta `HH:MM` o `HH:MM:SS`; al massimo 30
righe; `{"program": []}` svuota. Errori 400 per riga
(`{"program": [{}, {"title": ["..."]}]}`). Stessi permessi della modifica
dell'evento (`events.edit_own` sul proprio, `events.edit_all`, Super Admin;
altrimenti 404/403); evento concluso o archiviato: 400. Solo `PUT` (`GET` 405).
Svuota la cache della vetrina.

Pannello: editor dell'evento, sezione "Programma della serata"
(`admin/src/pages/sections/ProgramSection.tsx`, logica in
`admin/src/eventi/program.ts`): righe ora / titolo / testo, aggiungi, sposta su
e giù, elimina, "Salva il programma" (attivo solo con modifiche).

## Sito pubblico

- `Home.tsx` chiama `/api/vetrina/` (passando `?anteprima=` se c'è) e disegna
  `ShowcaseView` (CSS puro in `vetrina.css`, niente Material UI). Il tema
  diventa variabili CSS `--v-*` sul contenitore (`themeToCssVars` in
  `client/src/vetrina/theme.ts`); colori non validi tornano ai predefiniti.
- Il blocco d'acquisto (`TicketPurchase`, Material UI) sta in un riquadro con i
  colori del sito, sempre leggibile qualunque sia il tema; dopo il login si
  torna alla home.
- Font: `--v-heading-font` per i titoli, `--v-body-font` per il testo di tutte
  le pagine pubbliche (Evento, Biglietti, Giochi, Chi siamo, account; ripiego
  `--font-sans`), anche nei componenti MUI del biglietto (`EventMuiTheme`).
  `loadThemeFonts` (`client/src/vetrina/fonts.ts`) importa dinamicamente solo i
  due font del tema, sottoinsieme latin (i variabili hanno `unicode-range`: il
  browser scarica solo il latin); Archivo c'è già, `sistema` e `serif` sono del
  sistema. Nessuna richiesta a servizi esterni. `font-synthesis-weight: none`:
  i font display con un solo peso non diventano grassetto finto.
  `--v-body-numeric`: numeri tabellari solo con Archivo (negli altri font la
  variante tabellare allarga anche gli spazi). Il pannello resta in Archivo:
  carica tutti i font solo quando si apre l'editor, per i campioni.
- I link dei PR `/?pr=CODICE` funzionano sulla home come prima.
- `/event/<id>` resta per i link diretti (email, ordini), ma non è più il
  percorso principale.

### Primo disegno veloce (v0.3.1)

Senza aiuto i colori, i testi e i font dell'evento arrivavano dopo una catena:
JavaScript → render → `/api/vetrina/` → tema → CSS del font → `.woff2`. Ora
`client_spa` (`backend/spa.py`) mette in `<head>` di ogni pagina del sito, con
`backend/vetrina/head.py`:

- `<script type="application/json" id="vetrina-iniziale">`: la risposta pubblica
  di `/api/vetrina/` (`public_payload`, stessa cache e stessa invalidazione),
  scritta con `json_script` (`<`, `>` e `&` in `\u00XX`). Il sito la legge al
  primo render (`client/src/vetrina/iniziale.ts`, `SiteEventProvider`): niente
  "Caricamento…"; la richiesta parte lo stesso in background e cambia la pagina
  solo se i dati sono diversi (un suo errore non toglie la pagina).
- `<style id="vetrina-tema">`: le variabili `--v-*` su `:root` (gli stessi valori
  di `themeToCssVars`; li controllano Vitest e il backend su
  `shared/fixtures/vetrina-tema.json`) e lo sfondo dell'evento su `html`, così
  prima del JavaScript la pagina non è bianca. Quando il sito ha i dati applica
  il tema da sé e toglie questo blocco.
- I font del tema: `<link rel="preload" as="font">` dei `.woff2` latin e le
  regole `@font-face` in linea, da un descrittore per titoli e testo
  (`{family, name, files: [{url, weight, style, format, unicode_range, preload}],
  css, preload}`, vedi `head.py`): se il tema porta `fonts.heading`/`fonts.body`
  vince quello (font ospitati nei media), altrimenti la chiave in bundle.
  Gli URL con hash dei font in bundle li scrive la build del sito in
  `dist/.vite/vetrina-font.json` (plugin `client/vetrinaFontMap.js`, che legge i
  caricatori di `fonts.ts`); senza la mappa (sviluppo, test) niente font in
  `<head>` e il sito li carica come prima.
- Con `?anteprima=<id>` non si mette niente: l'anteprima la chiede il sito con
  le credenziali dell'admin. Il pannello non cambia.

Nel bundle principale c'è solo la pagina Evento: le altre pagine (accesso,
profilo, Biglietti, Chi siamo, ordine, giochi) si caricano quando servono.

## Anteprima in popup (pannello)

`admin/src/utils/anteprimaPopup.ts` + `admin/src/components/AnteprimaButtons.tsx`,
usati da tutte le anteprime del pannello: vetrina e allestimento
(`/?anteprima=<id>`), pagina dell'evento (`/event/<id>?preview=true`), Chi siamo
(`/chi-siamo`).

- **Misure**: Telefono 390×844, Tablet 820×1180, Desktop 1280×800 (gruppo di
  tre pulsanti, o menu "Anteprima" nelle righe delle tabelle). L'ultima scelta
  resta in `localStorage` (`gi-anteprima-misura`) per "Salva e guarda l'anteprima".
- **Popup, non scheda**: `window.open(url, 'gi-anteprima', 'popup=yes,width,height,left,top')`,
  centrato sulla finestra del pannello (`screenX/screenY/outerWidth/outerHeight`)
  e tenuto dentro lo schermo; se lo schermo è più piccolo la misura si riduce.
- **Una sola finestra**: nome fisso; se è già aperta si ridimensiona
  (`resizeTo/moveTo`, se il browser lo permette), cambia pagina e torna in
  primo piano.
- **Popup bloccato** (`window.open` restituisce `null` o lancia): avviso in basso
  con il link "Aprila in una scheda".
- **Ricarica automatica**: al salvataggio dell'allestimento, dell'apertura o di
  una tappa di Chi siamo (anche nascondi/elimina) il pannello chiama
  `reloadPreview()`: con il riferimento alla finestra la ricarica; se l'ha perso
  (pannello ricaricato, altra scheda) manda `{type: 'ricarica'}` sul
  `BroadcastChannel('gi-anteprima')`. Il sito ascolta solo nella finestra che si
  chiama `gi-anteprima` (`client/src/vetrina/anteprimaReload.ts`) e lì legge
  `/api/chi-siamo/` senza cache del browser. In sviluppo (porte diverse) si
  ripiega su `location.href`.
- **Sessione**: in produzione sito e pannello sono sulla stessa origine, quindi
  il popup usa lo stesso token (`localStorage`, `shared/src/authTokens.ts`) e
  `?anteprima=` funziona senza un nuovo accesso.

## Anteprime social

`backend/spa.py` → `page_meta()` per `/`: titolo `<evento> · SITE_NAME`,
description con data, luogo e testo dell'evento, immagine `og_image` del tema,
poi hero, poi locandina, poi `SITE_OG_IMAGE`. Senza evento in vetrina i default.
`/?anteprima=…` ha `noindex` e i meta di default (nessuna fuga di eventi non
annunciati). Anche `/event/<id>` usa `og_image` se c'è.

## Cosa resta

- Testi e sezioni in più nella pagina (programma della serata, FAQ, mappa).
- Più colori (per esempio un secondo colore dei riquadri). Per i font vedi
  "Font" sopra.
