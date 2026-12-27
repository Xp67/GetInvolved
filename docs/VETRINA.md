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
2. In **Vetrina del sito** → **Allestimento**: colori, font dei titoli, immagine
   di sfondo, immagine per i social. Il pannello avvisa se un abbinamento di
   colori è poco leggibile (contrasto WCAG sotto 4,5:1).
3. **Anteprima**: apre `/?anteprima=<id>` sul sito, con il tema e i testi di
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
  | `heading_font` | lista chiusa: `sistema`, `roboto`, `serif`, `oswald`, `creepster` |
  | `background_image` | dietro tutta la pagina (`media/vetrina/sfondi/`) |
  | `og_image` | anteprime social, 1200×630 consigliato (`media/vetrina/social/`) |

  Restano su `Event` e il tema li riusa: `background_color` (sfondo pagina),
  `hero_image`, `poster_image`, `organizer_logo`.
- **`vetrina.SiteSettings`**: una sola riga (pk=1, `SiteSettings.load()`) con
  `showcase_event`, `updated_at`, `updated_by`.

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
    "heading_font": "creepster",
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
30), svuotata a ogni salvataggio di evento, fasce, allestimento o impostazioni;
`Cache-Control: public, max-age=15`.

`?anteprima=<id>`: lo stesso per un evento qualsiasi (anche in bozza),
`"preview": true`, `Cache-Control: private, no-store`. Anonimo 401, senza
permesso 403, id inesistente 404, id non numerico 400.

### `GET/PUT /api/vetrina/impostazioni/` (`site.showcase_manage`)

`GET` → `showcase_event` (id o null), `showcase_event_details`, `updated_at`,
`updated_by_name`, `events` (tutti gli eventi con `is_showcase`,
`can_showcase`, `theme_updated_at`), `fonts` (valori e nomi della lista chiusa).

`PUT {"showcase_event": <id>|null}` → cambia l'evento in vetrina. Solo eventi
`PUBLISHED` (altrimenti 400 su `showcase_event`). La conferma è nel pannello.

### `GET/PATCH /api/vetrina/eventi/<id>/tema/` (`site.showcase_manage`)

JSON o multipart (per le immagini). Campi: i colori sopra più
`background_color` (scritto su `Event`), `heading_font`, `background_image`,
`og_image`; `remove_background_image` / `remove_og_image` a `true` per
toglierle. `hero_image`, `poster_image`, `logo` in sola lettura.

## Sito pubblico

- `Home.tsx` chiama `/api/vetrina/` (passando `?anteprima=` se c'è) e disegna
  `ShowcaseView` (CSS puro in `vetrina.css`, niente Material UI). Il tema
  diventa variabili CSS `--v-*` sul contenitore (`themeToCssVars` in
  `client/src/vetrina/theme.ts`); colori non validi tornano ai predefiniti.
- Il blocco d'acquisto (`TicketPurchase`, Material UI) sta in un riquadro con i
  colori del sito, sempre leggibile qualunque sia il tema; dopo il login si
  torna alla home.
- I font dei titoli sono in bundle (`@fontsource/creepster`, `@fontsource/oswald`)
  e si caricano solo se il tema li usa: nessuna richiesta a servizi esterni.
- I link dei PR `/?pr=CODICE` funzionano sulla home come prima.
- `/event/<id>` resta per i link diretti (email, ordini), ma non è più il
  percorso principale.

## Anteprime social

`backend/spa.py` → `page_meta()` per `/`: titolo `<evento> · SITE_NAME`,
description con data, luogo e testo dell'evento, immagine `og_image` del tema,
poi hero, poi locandina, poi `SITE_OG_IMAGE`. Senza evento in vetrina i default.
`/?anteprima=…` ha `noindex` e i meta di default (nessuna fuga di eventi non
annunciati). Anche `/event/<id>` usa `og_image` se c'è.

## Cosa resta

- Un'anteprima dentro il pannello (iframe) invece della scheda nuova.
- Testi e sezioni in più nella pagina (programma della serata, FAQ, mappa).
- Più font o colori (per esempio un secondo colore dei riquadri): si allunga la
  lista chiusa in `EventTheme.FONT_CHOICES` e `HEADING_FONTS` nel sito.
