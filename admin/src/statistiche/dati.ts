// Sezione "Statistiche" del pannello: dalla risposta di GET /api/elefix/analytics/ (tramite
// della dashboard GA4 di ELEFIX, guida prodotti §7.5) ai numeri da mostrare. Logica pura,
// testata in tests/unit/statistiche.test.ts.
//
// Forma della risposta (backend/backend/elefix_analytics.py, ELEFIX apps/analytics):
//   non disponibile: { available: false, reason, ga4_setup_status?, ga4_setup_error?, error? }
//   disponibile:     { available: true, measurement_id, summary_7d, summary_30d, top_pages,
//                      traffic_sources, by_day, realtime_active_users, ecommerce, ... }
// ELEFIX calcola pagine e sorgenti sugli ultimi 7 giorni e l'andamento sugli ultimi 30:
// i periodi che si possono scegliere sono quindi 7 e 30 giorni (90 non c'è).

export type Periodo = 7 | 30;
export const PERIODI: Periodo[] = [7, 30];

export interface Riepilogo {
    users: number;
    sessions: number;
    page_views: number;
    events: number;
    days: number;
}

export interface PaginaTop { path: string; title: string; views: number; users: number }
export interface Sorgente { channel: string; sessions: number; users: number }
export interface Giorno { date: string; views: number; users: number }
/** Dispositivi: ELEFIX oggi non li manda; se un giorno arrivano li mostriamo. */
export interface Dispositivo { device: string; users: number }

export interface DashboardDisponibile {
    available: true;
    measurement_id?: string;
    summary_7d?: Partial<Riepilogo>;
    summary_30d?: Partial<Riepilogo>;
    top_pages?: PaginaTop[];
    traffic_sources?: Sorgente[];
    by_day?: Giorno[];
    realtime_active_users?: number;
    devices?: { device?: string; deviceCategory?: string; category?: string; users?: number; sessions?: number }[];
}

export interface DashboardNonDisponibile {
    available: false;
    reason?: string;
    ga4_setup_status?: string;
    ga4_setup_error?: string;
    error?: string;
}

export type DashboardApi = DashboardDisponibile | DashboardNonDisponibile;

/** Quello che la sezione disegna. */
export type Vista =
    | { stato: 'non_disponibile'; titolo: string; testo: string; dettaglio?: string }
    | { stato: 'vuota'; measurementId: string }
    | {
        stato: 'dati';
        measurementId: string;
        periodo: Periodo;
        riepilogo: Riepilogo;
        oraSulSito: number | null;
        giorni: Giorno[];
        pagine: PaginaTop[];
        sorgenti: (Sorgente & { quota: number; etichetta: string })[];
        dispositivi: (Dispositivo & { quota: number; etichetta: string })[] | null;
    };

const n = (v: unknown): number => {
    const x = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(x) && x > 0 ? Math.round(x) : 0;
};

/** Il banner del consenso: i numeri arrivano solo da chi accetta i cookie. */
export const NOTA_CONSENSO =
    'Le visite si contano solo per chi accetta i cookie statistici dal banner del consenso di ELEFIX, in arrivo sul sito. Fino ad allora qui non arriva nessun numero.';

/** Perché i numeri non ci sono, in italiano semplice. */
export function spiegaMotivo(d: DashboardNonDisponibile): { titolo: string; testo: string; dettaglio?: string } {
    switch (d.reason) {
        case 'elefix_not_configured':
            return {
                titolo: 'Sito non collegato a ELEFIX',
                testo: 'Questo sito non è collegato a ELEFIX (succede in sviluppo o in prova), quindi non ci sono statistiche delle visite.',
            };
        case 'ga4_setup_pending':
            return {
                titolo: 'Statistiche in preparazione',
                testo: 'ELEFIX sta ancora attivando Google Analytics per questo sito. Di solito basta qualche minuto: riapri la pagina più tardi. '
                    + NOTA_CONSENSO,
                dettaglio: d.ga4_setup_error || (d.ga4_setup_status ? `Stato: ${d.ga4_setup_status}` : undefined),
            };
        case 'ga4_not_configured':
            return {
                titolo: 'Google Analytics non è attivo',
                testo: 'Google Analytics non è attivo su questo sito. Chiedi al supporto ELEFIX di accenderlo. ' + NOTA_CONSENSO,
            };
        case 'elefix_unreachable':
        case 'elefix_error':
        case 'exception':
            return {
                titolo: 'Statistiche non raggiungibili',
                testo: 'ELEFIX non ha risposto con le statistiche. Riprova tra qualche minuto; se continua, scrivi al supporto ELEFIX.',
            };
        default:
            return { titolo: 'Statistiche non ancora disponibili', testo: NOTA_CONSENSO };
    }
}

/** Data locale YYYY-MM-DD (niente fuso UTC: "oggi" è quello di chi guarda). */
export function isoGiorno(d: Date): string {
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Gli ultimi `periodo` giorni fino a `oggi` compreso. GA4 salta i giorni senza visite:
 * qui ci sono tutti, a zero se mancano.
 */
export function serieGiorni(byDay: Giorno[] | undefined, periodo: Periodo, oggi: Date = new Date()): Giorno[] {
    const perData = new Map<string, Giorno>();
    for (const g of byDay ?? []) {
        if (g && typeof g.date === 'string') perData.set(g.date.slice(0, 10), { date: g.date.slice(0, 10), views: n(g.views), users: n(g.users) });
    }
    const out: Giorno[] = [];
    for (let i = periodo - 1; i >= 0; i--) {
        const d = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - i);
        const k = isoGiorno(d);
        out.push(perData.get(k) ?? { date: k, views: 0, users: 0 });
    }
    return out;
}

const CANALI: Record<string, string> = {
    'Direct': 'Diretto (indirizzo o QR)',
    '(direct)': 'Diretto (indirizzo o QR)',
    'Organic Search': 'Ricerca su Google e simili',
    'Paid Search': 'Ricerca a pagamento',
    'Organic Social': 'Social',
    'Paid Social': 'Social a pagamento',
    'Referral': 'Link da altri siti',
    'Email': 'Email',
    'Organic Video': 'Video',
    'Display': 'Pubblicità',
    'Unassigned': 'Non attribuito',
    '(not set)': 'Non attribuito',
};

export const etichettaCanale = (c: string): string => CANALI[c] ?? (c || 'Non attribuito');

const DISPOSITIVI: Record<string, string> = { mobile: 'Telefono', desktop: 'Computer', tablet: 'Tablet', smart_tv: 'TV' };
export const etichettaDispositivo = (d: string): string => DISPOSITIVI[d.toLowerCase()] ?? (d || 'Altro');

/** Percentuale intera sul totale (0 se il totale è 0). */
export function quota(v: number, totale: number): number {
    return totale > 0 ? Math.round((v / totale) * 100) : 0;
}

function riepilogo(r: Partial<Riepilogo> | undefined, periodo: Periodo): Riepilogo {
    return { users: n(r?.users), sessions: n(r?.sessions), page_views: n(r?.page_views), events: n(r?.events), days: n(r?.days) || periodo };
}

/** Dalla risposta del server alla vista, per il periodo scelto. */
export function vistaDa(d: DashboardApi | null | undefined, periodo: Periodo, oggi: Date = new Date()): Vista {
    if (!d || typeof d !== 'object' || d.available !== true) {
        const motivo = spiegaMotivo((d ?? { available: false }) as DashboardNonDisponibile);
        return { stato: 'non_disponibile', ...motivo };
    }
    const measurementId = d.measurement_id || '';
    const r7 = riepilogo(d.summary_7d, 7);
    const r30 = riepilogo(d.summary_30d, 30);
    const giorni30 = serieGiorni(d.by_day, 30, oggi);
    const nulla = r30.users + r30.page_views + r7.users + r7.page_views === 0
        && giorni30.every((g) => g.views === 0 && g.users === 0)
        && !(d.top_pages?.length) && !n(d.realtime_active_users);
    if (nulla) return { stato: 'vuota', measurementId };

    const sorgentiRaw = (d.traffic_sources ?? []).map((s) => ({ channel: s.channel || '', sessions: n(s.sessions), users: n(s.users) }));
    const totSessioni = sorgentiRaw.reduce((t, s) => t + s.sessions, 0);
    const sorgenti = sorgentiRaw
        .sort((a, b) => b.sessions - a.sessions)
        .map((s) => ({ ...s, quota: quota(s.sessions, totSessioni), etichetta: etichettaCanale(s.channel) }));

    let dispositivi: (Dispositivo & { quota: number; etichetta: string })[] | null = null;
    if (Array.isArray(d.devices) && d.devices.length) {
        const righe = d.devices.map((x) => ({ device: String(x.device ?? x.deviceCategory ?? x.category ?? ''), users: n(x.users ?? x.sessions) }));
        const tot = righe.reduce((t, x) => t + x.users, 0);
        dispositivi = righe.sort((a, b) => b.users - a.users)
            .map((x) => ({ ...x, quota: quota(x.users, tot), etichetta: etichettaDispositivo(x.device) }));
    }

    return {
        stato: 'dati',
        measurementId,
        periodo,
        riepilogo: periodo === 7 ? r7 : r30,
        oraSulSito: typeof d.realtime_active_users === 'number' ? n(d.realtime_active_users) : null,
        giorni: periodo === 7 ? giorni30.slice(-7) : giorni30,
        pagine: (d.top_pages ?? [])
            .map((p) => ({ path: p.path || '/', title: p.title || '', views: n(p.views), users: n(p.users) }))
            .sort((a, b) => b.views - a.views),
        sorgenti,
        dispositivi,
    };
}

/** Nome leggibile di una pagina: il titolo, o il percorso se manca. */
export function nomePagina(p: Pick<PaginaTop, 'path' | 'title'>): string {
    const t = (p.title || '').trim();
    if (t && t !== '(not set)') return t;
    return p.path === '/' ? 'Home' : p.path;
}

/** Numero all'italiana ("12.345"; con 4 cifre Intl non mette il punto). */
export const numero = (v: number): string => new Intl.NumberFormat('it-IT').format(v);

/** "27 dic" per l'asse dei giorni. */
export function giornoBreve(iso: string): string {
    const [y, m, g] = iso.split('-').map(Number);
    if (!y || !m || !g) return iso;
    return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(new Date(y, m - 1, g));
}

// ---------- numeri della festa (senza GA4) ----------

export interface GiocoNumeri { nome: string; giocatori: number; partite_valide: number; attivo: boolean }

/** Giochi dell'evento con partite: totale partite e righe ordinate per giocatori. */
export function numeriGiochi(giochi: GiocoNumeri[]): { partite: number; righe: GiocoNumeri[] } {
    const righe = giochi
        .map((g) => ({ ...g, giocatori: n(g.giocatori), partite_valide: n(g.partite_valide) }))
        .sort((a, b) => b.giocatori - a.giocatori || b.partite_valide - a.partite_valide);
    return { partite: righe.reduce((t, g) => t + g.partite_valide, 0), righe };
}
