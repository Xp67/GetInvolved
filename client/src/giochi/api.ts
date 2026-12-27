// API di backend/giochi (docs/API_GIOCHI.md). Elenco, classifiche e obiettivi sono pubblici: con il JWT
// (aggiunto da apiClient) la classifica dice anche la propria posizione. Il profilo vuole l'accesso.
// Giochi, classifiche e obiettivi sono dell'evento in vetrina: ogni evento ha i suoi e riparte da zero.

import { CATALOGO, type VoceCatalogo } from './catalogo';

export interface GiocoApi {
    slug: string;
    nome: string;
    attivo: boolean;
    modalita_classifica: 'migliore' | 'somma';
}

/** L'evento di giochi e classifiche (`GET /api/giochi/evento/`, campo `evento` della classifica). */
export interface EventoGiochi {
    id: number;
    titolo: string;
    data: string | null;
}

export interface VoceClassifica {
    posizione: number;
    nickname: string;
    punteggio: number;
}

/** Il sito mostra solo la classifica di sempre; il backend accetta ancora `periodo=settimana`. */
export type Periodo = 'sempre' | 'settimana';

/** Generale: tutti. Amici: tu e i tuoi amici, con le posizioni contate fra voi (serve l'accesso). */
export type Ambito = 'generale' | 'amici';

export interface Classifica {
    gioco: string;
    periodo?: Periodo;
    ambito?: Ambito;
    /** Posizioni saltate prima di `voci` (la prima voce è la posizione offset + 1). */
    offset?: number;
    n?: number;
    partecipanti: number;
    /** Ci sono altre posizioni dopo questa pagina. */
    altri?: boolean;
    voci: VoceClassifica[];
    tua: VoceClassifica | null;
    /** L'evento della classifica (le classifiche sono per evento). */
    evento?: EventoGiochi | null;
}

export interface Traguardo {
    soglia: number;
    raggiunto: boolean;
    premio: string | null;
}

export type Metrica = 'caramelle' | 'partite' | 'punti' | 'giocatori';

export interface Obiettivo {
    id: number;
    titolo: string;
    descrizione: string;
    gioco: string | null;
    metrica: Metrica;
    valore: number;
    soglia: number;
    percentuale: number;
    raggiunto: boolean;
    premio: string | null;
    traguardi: Traguardo[];
    inizio: string;
    fine: string;
    fase: 'in_arrivo' | 'in_corso' | 'concluso';
}

/** Solo il `get`/`put` di axios che servono: nei test si passa un finto client. */
export interface ClientGiochi {
    get<T>(url: string, config?: { params?: Record<string, unknown> }): Promise<{ data: T }>;
    put<T>(url: string, body: unknown): Promise<{ data: T }>;
}

export interface SchedaGioco extends VoceCatalogo {
    /** Il gioco è acceso sul server: ha classifica e partite in classifica. */
    attivoSulServer: boolean;
    classifica: Classifica | null;
}

export interface DatiGiochi {
    /** L'evento in vetrina; null se non c'è (la pagina mostra lo stato vuoto), undefined se non si è potuto leggere. */
    evento?: EventoGiochi | null;
    obiettivi: Obiettivo[];
    giochi: SchedaGioco[];
    loggato: boolean;
    /** null senza accesso o se il profilo non si è potuto leggere; '' se non c'è ancora un nickname. */
    nickname: string | null;
}

export const BASE = '/api/giochi';

export interface PaginaClassifica {
    ambito?: Ambito;
    n?: number;
    offset?: number;
}

/** Una pagina della classifica di sempre. `ambito: 'amici'` vuole l'accesso (401 senza). */
export async function leggiClassifica(api: ClientGiochi, slug: string, { ambito = 'generale', n = 10, offset = 0 }: PaginaClassifica = {}): Promise<Classifica> {
    const params: Record<string, unknown> = { n, ambito };
    if (offset) params.offset = offset;
    const res = await api.get<Classifica>(`${BASE}/${slug}/classifica/`, { params });
    return res.data;
}

/** Il codice d'errore del backend dei giochi (`{"codice": "..."}`), se c'è. */
export function codiceErrore(errore: unknown): string | null {
    const codice = (errore as { response?: { data?: { codice?: unknown } } } | null)?.response?.data?.codice;
    return typeof codice === 'string' ? codice : null;
}

/** Tutto quello che serve alla pagina /giochi. Una classifica o il profilo che non rispondono non fermano il resto.
 * Senza evento in vetrina: niente giochi né obiettivi, `evento: null`. */
export async function caricaGiochi(api: ClientGiochi, loggato: boolean): Promise<DatiGiochi> {
    const evento = await api.get<{ evento: EventoGiochi | null }>(`${BASE}/evento/`).then((r) => r.data.evento, () => undefined);
    if (evento === null) return { evento: null, obiettivi: [], giochi: [], loggato, nickname: null };
    const [elenco, obiettivi, profilo] = await Promise.all([
        api.get<GiocoApi[]>(`${BASE}/`).then((r) => r.data),
        api.get<Obiettivo[]>(`${BASE}/obiettivi/`).then((r) => r.data),
        loggato
            ? api.get<{ nickname: string | null }>(`${BASE}/profilo/`).then((r) => r.data.nickname ?? '', () => null)
            : Promise.resolve(null),
    ]);
    const attivi = new Set(elenco.filter((g) => g.attivo).map((g) => g.slug));
    const giochi = await Promise.all(
        CATALOGO.map(async (voce): Promise<SchedaGioco> => {
            const attivoSulServer = attivi.has(voce.slug);
            const classifica = attivoSulServer && voce.stato === 'giocabile'
                ? await leggiClassifica(api, voce.slug).catch(() => null)
                : null;
            return { ...voce, attivoSulServer, classifica };
        }),
    );
    return { evento, obiettivi, giochi, loggato, nickname: profilo };
}

export async function salvaNickname(api: ClientGiochi, nickname: string): Promise<string> {
    const res = await api.put<{ nickname: string }>(`${BASE}/profilo/`, { nickname });
    return res.data.nickname;
}

/** Il messaggio di un errore del profilo: `{"nickname": ["..."]}` di DRF o `{"errore": "..."}`. */
export function messaggioErrore(errore: unknown): string {
    const dati = (errore as { response?: { data?: Record<string, unknown> } } | null)?.response?.data;
    const campo = dati?.nickname;
    if (Array.isArray(campo) && typeof campo[0] === 'string') return campo[0];
    if (typeof dati?.errore === 'string') return dati.errore;
    return 'Non è stato possibile salvare il nickname. Riprova tra poco.';
}
