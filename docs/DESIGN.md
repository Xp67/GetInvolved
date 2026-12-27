# Design di GetInvolved

Un sito vende i biglietti di **un solo evento alla volta**. Ci sono tre ambienti,
ognuno con il suo carattere, che condividono il font e le regole di layout.

| Ambiente | Dove | Carattere |
|---|---|---|
| **Sito della serata** | `client/` su `/` | Prende colori, font dei titoli e font del testo dall'allestimento dell'evento in vetrina (`--v-*`, vedi `client/src/vetrina/theme.ts`). Struttura fissa, pelle che cambia. |
| **Pannello** | `admin/` su `/gestione/` | Il "dietro le quinte": chiaro, freddo, denso, calmo. Non cambia con l'evento. |
| **Scanner** | `/gestione/scanner/:id` | Al buio, all'ingresso, con una mano: schermo scuro, esiti a tutto schermo. |

## Un solo accesso

Chi visita il sito vede per prima cosa **la vetrina dell'evento impostato**. C'è un
solo login, quello del sito (`/login`):

- **Cliente** (solo i permessi del ruolo Base): dopo l'accesso va al suo profilo
  (`/profile`) con biglietti, ordini, dati, area PR se è PR, giochi.
- **Admin o addetto ai lavori** (`is_staff_member: true` nella risposta di
  `/api/user/profile/`: Super Admin o almeno un permesso oltre a quelli da cliente):
  dopo l'accesso va al pannello staff (`/gestione/`); dal sito ha sempre la voce
  "Pannello staff".
- Il pannello non ha login, registrazione o landing propri: senza sessione rimanda a
  `/login?next=/gestione/`; un cliente che apre `/gestione/` vede "Questa area è per
  lo staff" con il pulsante per il suo profilo. Il token è lo stesso per le due app
  (stessa origine, `shared/src/authTokens.ts`).

## Token

Tutti in [`shared/src/design/tokens.css`](../shared/src/design/tokens.css), importato
da entrambi i frontend. Il tema MUI del pannello è in
[`shared/src/design/panelTheme.ts`](../shared/src/design/panelTheme.ts).

- **Font:** Archivo (variabile, con l'asse della larghezza) per tutto il testo, numeri
  tabellari nei dati. Sul sito titoli e testo usano `--v-heading-font` e `--v-body-font` dell'evento (Archivo se non scelto); in
  pannello e scanner Archivo largo (`font-stretch: 112%`) e pesante.
- **Scala tipografica** (rapporto 1,25): 12 · 14 · 16 · 20 · 25 · 31 · 39 · 49 px, più il
  titolo dell'evento fluido `clamp(44px, 11vw, 132px)`.
- **Raggi con gerarchia:** 4px campi e pulsanti, 10px pannelli, 999px solo per gli stati.
  Niente raggio unico ovunque.
- **Spazi:** multipli di 4 (`--s-1` … `--s-10`).

## Il segno del sito: il biglietto

L'unico elemento decorativo del sito della serata è **il biglietto**: un pannello con
una linea perforata e due tacche semicircolari ai lati (classe `.gi-stub`, in
`tokens.css`). Compare dove c'è davvero un biglietto: pannello d'acquisto, ordine
confermato, i miei biglietti. Nient'altro ha decorazioni: niente gradienti, ombre
grigie uguali su ogni card, eyebrow in maiuscolo, puntini fra i metadati, frecce nei
pulsanti.

## Layout responsive

Breakpoint: **telefono** < 768px, **tablet** 768–1199px, **desktop** ≥ 1200px.
Si scrive mobile-first.

- **Sito, pagina dell'evento:** telefono = colonna unica, copertina a tutta pagina con
  il titolo enorme, barra d'acquisto fissa in basso (prezzo + "Compra il biglietto").
  Tablet = copertina, poi due colonne (info | biglietto). Desktop = colonna dei
  contenuti (max 68ch) a sinistra, pannello biglietto **sticky** di 380px a destra.
- **Pannello:** desktop = barra laterale di 240px; tablet = rail di 72px con icone e
  tooltip; telefono = barra in basso con 4 voci + "Altro". Le tabelle sul telefono
  diventano liste di schede (una riga = una scheda), mai scroll orizzontale per i dati
  principali.
- **Scanner:** sempre a tutto schermo, controlli in basso a portata di pollice,
  bersagli di almeno 56px.

## Regole di qualità

- Contrasto testo 4,5:1 (anche coi colori dell'evento: il tema già calcola `--v-on-*`).
- Focus da tastiera sempre visibile (`--focus-ring`).
- `prefers-reduced-motion`: niente animazioni non richieste. Un solo momento animato:
  l'ingresso del titolo dell'evento in home.
- Bersagli touch ≥ 44px (56px nello scanner).
- Testi: italiano, frasi brevi, verbi d'azione nei pulsanti ("Compra il biglietto",
  "Rimborsa 1 biglietto"), lo stesso nome dell'azione in tutto il flusso.
