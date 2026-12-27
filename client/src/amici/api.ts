// API di backend/amici (docs/AMICI.md): richieste di amicizia, amici, ricerca per nickname, link d'invito.
// Si vede solo nickname e avatar degli altri.

export interface Persona {
    nickname: string;
    avatar: string | null;
}

export interface Amico extends Persona { id: number; dal: string | null }
export interface Richiesta extends Persona { id: number; creata_il: string }

export interface Riepilogo {
    nickname: string | null;
    invito: { codice: string } | null;
    amici: Amico[];
    ricevute: Richiesta[];
    inviate: Richiesta[];
}

export type Relazione = 'nessuna' | 'amico' | 'inviata' | 'ricevuta' | 'tu';
export interface Trovato extends Persona { relazione: Relazione }

export interface Invito {
    persona: Persona;
    relazione: Relazione | null;
    nickname_mio: boolean | null;
}

/** Il sottoinsieme di axios che serve: nei test si passa un finto client. */
export interface ClientAmici {
    get<T>(url: string, config?: { params?: Record<string, unknown> }): Promise<{ data: T }>;
    post<T>(url: string, body?: unknown): Promise<{ data: T }>;
    delete<T>(url: string): Promise<{ data: T }>;
}

export const BASE = '/api/amici';

export const riepilogo = (api: ClientAmici) => api.get<Riepilogo>(`${BASE}/`).then((r) => r.data);
export const cerca = (api: ClientAmici, q: string) => api.get<Trovato[]>(`${BASE}/cerca/`, { params: { q } }).then((r) => r.data);
export const manda = (api: ClientAmici, nickname: string) =>
    api.post<{ esito: 'inviata' | 'accettata'; persona: Persona }>(`${BASE}/richieste/`, { nickname }).then((r) => r.data);
export const accetta = (api: ClientAmici, id: number) => api.post<Riepilogo>(`${BASE}/richieste/${id}/accetta/`).then((r) => r.data);
export const rifiuta = (api: ClientAmici, id: number) => api.post<Riepilogo>(`${BASE}/richieste/${id}/rifiuta/`).then((r) => r.data);
export const annulla = (api: ClientAmici, id: number) => api.delete<Riepilogo>(`${BASE}/richieste/${id}/`).then((r) => r.data);
export const togli = (api: ClientAmici, id: number) => api.delete<Riepilogo>(`${BASE}/amicizie/${id}/`).then((r) => r.data);
export const rigenera = (api: ClientAmici) => api.post<{ codice: string }>(`${BASE}/invito/rigenera/`).then((r) => r.data.codice);
export const leggiInvito = (api: ClientAmici, codice: string) =>
    api.get<Invito>(`${BASE}/invito/${encodeURIComponent(codice)}/`).then((r) => r.data);
export const usaInvito = (api: ClientAmici, codice: string) =>
    api.post<{ esito: 'amici' | 'gia_amici'; persona: Persona }>(`${BASE}/invito/${encodeURIComponent(codice)}/`).then((r) => r.data);

/** Il link d'invito completo, sull'origine del sito. */
export function linkInvito(codice: string, origine = typeof window !== 'undefined' ? window.location.origin : ''): string {
    return `${origine}/amici/invito/${codice}`;
}

/** Il messaggio di un errore delle API: `{"errore": "..."}` o un testo di ripiego. */
export function messaggio(errore: unknown, ripiego = 'Qualcosa non ha funzionato. Riprova tra poco.'): string {
    const dati = (errore as { response?: { data?: Record<string, unknown> } } | null)?.response?.data;
    return typeof dati?.errore === 'string' ? dati.errore : ripiego;
}

/** Il codice di un errore delle API (es. "nickname_mancante"), o null. */
export function codiceErrore(errore: unknown): string | null {
    const dati = (errore as { response?: { data?: Record<string, unknown> } } | null)?.response?.data;
    return typeof dati?.codice === 'string' ? dati.codice : null;
}

/** La ricerca parte da 3 caratteri (sotto il backend cerca solo il nickname esatto). */
export const PREFISSO_MIN = 3;
