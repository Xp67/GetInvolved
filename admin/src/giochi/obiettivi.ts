// Giochi dell'evento nel pannello (sezione "Giochi" della gestione evento): tipi delle API
// /api/giochi/gestione/ e logica pura del modulo degli obiettivi di comunità (dal server al
// modulo e ritorno, validazione). Testata in tests/unit/giochiObiettivi.test.ts.

export type Metrica = 'caramelle' | 'partite' | 'punti' | 'giocatori';

export const METRICHE: { value: Metrica; label: string; unita: string }[] = [
    { value: 'caramelle', label: 'Caramelle nel cesto', unita: 'caramelle' },
    { value: 'partite', label: 'Partite valide', unita: 'partite' },
    { value: 'punti', label: 'Somma dei punti', unita: 'punti' },
    { value: 'giocatori', label: 'Giocatori diversi', unita: 'giocatori' },
];

/** Un gioco del catalogo del sito (`GET /api/giochi/gestione/catalogo/`). */
export interface VoceCatalogo {
    slug: string;
    nome: string;
    descrizione: string;
    sul_sito: 'giocabile' | 'in_arrivo';
    attivo_alla_creazione: boolean;
}

/** Un gioco dell'evento (`GET /api/giochi/gestione/eventi/<id>/giochi/`). */
export interface GiocoEvento {
    id: number;
    evento: number;
    slug: string;
    nome: string;
    attivo: boolean;
    modalita_classifica: 'migliore' | 'somma';
    partite_valide: number;
    giocatori: number;
    nel_catalogo: boolean;
    sul_sito: 'giocabile' | 'in_arrivo';
}

export interface TraguardoApi {
    soglia: number;
    premio: string;
    premio_nascosto: boolean;
}

/** Un obiettivo di comunità dell'evento, come arriva dal server. */
export interface ObiettivoApi {
    id: number;
    evento: number;
    titolo: string;
    descrizione: string;
    /** Id del gioco; null = tutti i giochi dell'evento. */
    gioco: number | null;
    metrica: Metrica;
    soglia: number;
    inizio: string;
    fine: string;
    premio: string;
    premio_nascosto: boolean;
    attivo: boolean;
    ordine: number;
    traguardi: TraguardoApi[];
    /** Valore attuale (partite valide e versamenti del periodo). */
    valore: number;
}

/** Quello che si manda con POST o PATCH. */
export type ObiettivoPayload = Omit<ObiettivoApi, 'id' | 'evento' | 'valore'>;

export interface TraguardoForm {
    key: string;
    soglia: string;
    premio: string;
    premio_nascosto: boolean;
}

/** Il modulo: numeri e date come testo, come li tengono i campi. Date in ora locale (datetime-local). */
export interface ObiettivoForm {
    titolo: string;
    descrizione: string;
    gioco: string; // '' = tutti i giochi
    metrica: Metrica;
    soglia: string;
    inizio: string;
    fine: string;
    premio: string;
    premio_nascosto: boolean;
    attivo: boolean;
    ordine: string;
    traguardi: TraguardoForm[];
}

export type ErroriObiettivo = Partial<Record<'titolo' | 'soglia' | 'inizio' | 'fine' | 'premio' | 'traguardi', string>>;

export const TITOLO_MAX = 120;

let seq = 0;
const nuovaChiave = () => `traguardo-${++seq}`;

const due = (n: number) => String(n).padStart(2, '0');

/** ISO del server -> valore di un campo datetime-local (ora locale, minuti). */
export function aCampoData(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}T${due(d.getHours())}:${due(d.getMinutes())}`;
}

/** Valore di un campo datetime-local (ora locale) -> ISO per il server; '' se vuoto o non valido. */
export function daCampoData(valore: string): string {
    if (!valore) return '';
    const d = new Date(valore);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

/** Modulo vuoto: parte adesso e finisce la sera dell'evento (alle 23:59) o fra 30 giorni. */
export function moduloVuoto(dataEvento?: string | null, adesso: Date = new Date()): ObiettivoForm {
    const inizio = new Date(adesso);
    inizio.setSeconds(0, 0);
    let fine = new Date(inizio.getTime() + 30 * 24 * 3600 * 1000);
    if (dataEvento) {
        const sera = new Date(`${dataEvento}T23:59`);
        if (!Number.isNaN(sera.getTime()) && sera > inizio) fine = sera;
    }
    return {
        titolo: '', descrizione: '', gioco: '', metrica: 'caramelle', soglia: '', inizio: aCampoData(inizio.toISOString()),
        fine: aCampoData(fine.toISOString()), premio: '', premio_nascosto: false, attivo: true, ordine: '0', traguardi: [],
    };
}

export function moduloDa(o: ObiettivoApi): ObiettivoForm {
    return {
        titolo: o.titolo, descrizione: o.descrizione, gioco: o.gioco === null ? '' : String(o.gioco), metrica: o.metrica,
        soglia: String(o.soglia), inizio: aCampoData(o.inizio), fine: aCampoData(o.fine), premio: o.premio,
        premio_nascosto: o.premio_nascosto, attivo: o.attivo, ordine: String(o.ordine),
        traguardi: [...o.traguardi].sort((a, b) => a.soglia - b.soglia).map((t) => ({
            key: nuovaChiave(), soglia: String(t.soglia), premio: t.premio, premio_nascosto: t.premio_nascosto,
        })),
    };
}

export function aggiungiTraguardo(f: ObiettivoForm): ObiettivoForm {
    return { ...f, traguardi: [...f.traguardi, { key: nuovaChiave(), soglia: '', premio: '', premio_nascosto: true }] };
}

export function cambiaTraguardo(f: ObiettivoForm, i: number, cambio: Partial<Omit<TraguardoForm, 'key'>>): ObiettivoForm {
    return { ...f, traguardi: f.traguardi.map((t, j) => (j === i ? { ...t, ...cambio } : t)) };
}

export function togliTraguardo(f: ObiettivoForm, i: number): ObiettivoForm {
    return { ...f, traguardi: f.traguardi.filter((_, j) => j !== i) };
}

const intero = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

/** Gli errori del modulo, per campo. Vuoto = si può salvare. Le stesse regole del server. */
export function validaObiettivo(f: ObiettivoForm): ErroriObiettivo {
    const e: ErroriObiettivo = {};
    if (!f.titolo.trim()) e.titolo = 'Scrivi un titolo.';
    else if (f.titolo.trim().length > TITOLO_MAX) e.titolo = `Al massimo ${TITOLO_MAX} caratteri.`;
    const soglia = intero(f.soglia);
    if (!(soglia >= 1)) e.soglia = 'Un numero intero da 1 in su.';
    const inizio = daCampoData(f.inizio);
    const fine = daCampoData(f.fine);
    if (!inizio) e.inizio = 'Scegli quando parte.';
    if (!fine) e.fine = 'Scegli quando finisce.';
    else if (inizio && fine <= inizio) e.fine = "Deve finire dopo l'inizio.";
    if (!f.premio.trim()) e.premio = 'Scrivi il premio.';
    const soglie = f.traguardi.map((t) => intero(t.soglia));
    if (soglie.some((s) => !(s >= 1))) e.traguardi = 'Ogni traguardo vuole una soglia intera da 1 in su.';
    else if (f.traguardi.some((t) => !t.premio.trim())) e.traguardi = 'Ogni traguardo vuole il suo premio.';
    else if (new Set(soglie).size !== soglie.length) e.traguardi = 'Due traguardi hanno la stessa soglia.';
    else if (soglia >= 1 && soglie.some((s) => s >= soglia)) e.traguardi = "Ogni traguardo deve stare sotto la soglia dell'obiettivo.";
    return e;
}

/** Il modulo (già valido) -> corpo per il server, traguardi in ordine di soglia. */
export function payloadDa(f: ObiettivoForm): ObiettivoPayload {
    return {
        titolo: f.titolo.trim(), descrizione: f.descrizione.trim(), gioco: f.gioco ? Number(f.gioco) : null, metrica: f.metrica,
        soglia: intero(f.soglia), inizio: daCampoData(f.inizio), fine: daCampoData(f.fine), premio: f.premio.trim(),
        premio_nascosto: f.premio_nascosto, attivo: f.attivo, ordine: Number.isNaN(intero(f.ordine)) ? 0 : intero(f.ordine),
        traguardi: f.traguardi
            .map((t) => ({ soglia: intero(t.soglia), premio: t.premio.trim(), premio_nascosto: t.premio_nascosto }))
            .sort((a, b) => a.soglia - b.soglia),
    };
}

/** I giochi del catalogo che l'evento non ha ancora. */
export function daAggiungere(catalogo: VoceCatalogo[], giochi: GiocoEvento[]): VoceCatalogo[] {
    const presenti = new Set(giochi.map((g) => g.slug));
    return catalogo.filter((v) => !presenti.has(v.slug));
}

const numero = new Intl.NumberFormat('it-IT');

/** "412 di 1.000 caramelle (41%)". */
export function avanzamento(o: Pick<ObiettivoApi, 'valore' | 'soglia' | 'metrica'>): string {
    const unita = METRICHE.find((m) => m.value === o.metrica)?.unita ?? 'punti';
    const pct = o.soglia > 0 ? Math.min(100, Math.floor((100 * o.valore) / o.soglia)) : 0;
    return `${numero.format(o.valore)} di ${numero.format(o.soglia)} ${unita} (${pct}%)`;
}

/** Il messaggio di un errore delle API dei giochi: `{"errore": ...}`, `{"detail": ...}` o il primo campo di DRF. */
export function messaggioErrore(err: unknown, ripiego: string): string {
    const e = err as { response?: { data?: unknown }; isAxiosError?: boolean } | null;
    const dati = e?.response?.data as Record<string, unknown> | undefined;
    if (dati && typeof dati === 'object') {
        if (typeof dati.errore === 'string') return dati.errore;
        if (typeof dati.detail === 'string') return dati.detail;
        for (const v of Object.values(dati)) {
            if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
            if (typeof v === 'string') return v;
        }
    }
    if (e && e.response === undefined && e.isAxiosError) return 'Rete non disponibile. Riprova.';
    return ripiego;
}
