// La vetrina già nell'HTML: Django mette in <head> la risposta pubblica di
// GET /api/vetrina/ (<script type="application/json" id="vetrina-iniziale">) e
// le variabili del tema (<style id="vetrina-tema">), vedi backend/vetrina/head.py.
// Il sito le usa al primo render: niente "Caricamento…", niente attesa della
// richiesta per titolo, data e conto alla rovescia. La richiesta parte lo stesso
// in background, così un cambio fatto nel frattempo si vede.
//
// Non con `?anteprima=<id>`: lì il server non mette niente e il sito chiede
// l'evento con le credenziali dell'admin. In sviluppo (Vite) il blocco non c'è.

import type { ShowcaseResponse } from './api';

export const INITIAL_DATA_ID = 'vetrina-iniziale';
export const THEME_STYLE_ID = 'vetrina-tema';

interface DocLike {
    getElementById(id: string): { textContent: string | null; remove?: () => void } | null;
}

function isShowcaseResponse(value: unknown): value is ShowcaseResponse {
    if (!value || typeof value !== 'object') return false;
    const v = value as Record<string, unknown>;
    if (!('event' in v) || !('theme' in v)) return false;
    const event = v.event as Record<string, unknown> | null;
    if (event !== null && (typeof event !== 'object' || typeof event.id !== 'number')) return false;
    return v.theme === null || typeof v.theme === 'object';
}

/** I dati della vetrina scritti dal server nella pagina, o null (assenti, rotti, anteprima). */
export function readInitialShowcase(doc: DocLike | undefined, search: string): ShowcaseResponse | null {
    if (!doc || new URLSearchParams(search).get('anteprima')) return null;
    const text = doc.getElementById(INITIAL_DATA_ID)?.textContent;
    if (!text) return null;
    try {
        const data: unknown = JSON.parse(text);
        return isShowcaseResponse(data) ? { ...data, preview: false } : null;
    } catch {
        return null;
    }
}

let cached: ShowcaseResponse | null | undefined;

/** Come readInitialShowcase, sulla pagina vera (letta una volta sola); null in anteprima. */
export function initialShowcase(search: string): ShowcaseResponse | null {
    if (new URLSearchParams(search).get('anteprima')) return null;
    if (cached === undefined) cached = readInitialShowcase(typeof document === 'undefined' ? undefined : document, '');
    return cached;
}

/** Toglie lo stile del tema messo dal server: da qui il tema lo applica il sito. */
export function removeServerTheme(doc: DocLike | undefined = typeof document === 'undefined' ? undefined : document): void {
    doc?.getElementById(THEME_STYLE_ID)?.remove?.();
}

/** Stessi dati? Per non rifare il render (e le richieste dei figli) se il background non cambia niente. */
export function sameShowcase(a: ShowcaseResponse, b: ShowcaseResponse): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}
