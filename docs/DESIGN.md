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
- **Link monouso** con lo stesso riquadro dell'accesso ma senza la scelta Accedi /
  Crea un account: "Password dimenticata?" (`/password-dimenticata`, link sotto il
  campo password), nuova password dal link dell'email (`/reimposta-password`) e primo
  accesso del proprietario dal magic-link di ELEFIX (`/setup-account`, poi il
  pannello). L'email del link si vede in sola lettura; link scaduto o usato = una
  pagina che dice cosa fare.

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

Le quattro pagine del sito (Evento, Biglietti, Giochi, Chi siamo) seguono
l'impaginazione approvata nelle tavole di [`docs/tavole/`](tavole/README.md); colori e
font sono quelli dell'evento (`--v-*`, `--v-heading-font`, `--v-body-font`). In più
c'è un passo intermedio a **1024px**, dove si aprono le due colonne.

- **Sito, struttura comune** (`client/src/components/SiteMenu.tsx`, `Navbar.tsx`):
  1. in alto **solo l'accesso, a destra**: "Accedi"; da loggato "Il mio profilo",
     "Pannello staff" (solo con `is_staff_member`) ed "Esci", sotto i 1200px in un
     menu compatto. **Niente nome del sito in alto a sinistra**;
  2. l'**apertura centrata**: una riga di contesto (data e luogo, a cosa serve la
     pagina) e il titolo grande col font dei titoli; sulla pagina Evento il nome è
     enorme e sotto c'è il conto alla rovescia;
  3. il **menu delle sezioni centrato sotto l'apertura**, che **resta fermo in cima**
     quando si scorre (`position: sticky; top: 0`). Voce attiva sottolineata nel
     colore d'accento, con `aria-current="page"`. Vale anche sul telefono: **niente
     più barra del menu in basso**; le voci vanno a capo se serve, bersagli di
     almeno 44px. Le altre pagine (profilo, accesso, ordine, gioco, classifica
     completa) hanno solo l'accesso e il menu fermo in cima.
- **Barre fisse in basso:** solo sul telefono e solo quelle d'acquisto: Evento
  (prezzo + "Compra il biglietto") e Biglietti (totale + "Vai al pagamento"). La
  barra "la mia posizione" della classifica completa sta in fondo allo schermo
  senza scarti, perché in basso non c'è più il menu.
- **Evento:** apertura con data e luogo, nome enorme, conto alla rovescia (giorni,
  ore, minuti, aggiornato ogni minuto, senza animazioni; poi "La festa è iniziata" /
  "è finita"); menu; foto dell'evento (immagine di copertina del tema) in una fascia
  orizzontale; poi da 1024px due colonne: a sinistra il riquadro d'acquisto
  **sticky** (fascia, prezzo, "Compra il biglietto", biglietti rimasti) e il luogo con
  la mappa, a destra "La notte, ora per ora" con descrizione e programma
  (docs/VETRINA.md). Sul telefono il riquadro lascia il posto alla barra in basso.
- **Biglietti:** a sinistra le fasce (esaurite sbiadite e barrate, quella in vendita
  col bordo spesso e le quantità, le prossime tenui), i nomi sui biglietti, il codice
  PR; a destra il riepilogo dell'ordine come biglietto con la linea perforata,
  **sticky**, con totale e "Vai al pagamento"; in fondo "Come funziona" e condizioni in
  due colonne. Telefono e tablet: una colonna.
- **Giochi:** il cesto della comunità a tutta larghezza, poi da 1024px due colonne: i
  giochi (giocabile pieno, in arrivo tratteggiato) | classifica con le schede
  Generale/Amici e premi.
- **Chi siamo:** testo e foto in due colonne (sul telefono la foto prima), poi "La
  nostra storia" con la legenda e una riga per anno (anno grande, pallino o rombo,
  testo, foto a destra) da 1200px; sul telefono e sul tablet linea del tempo verticale.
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
