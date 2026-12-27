// Link dei PR: `?pr=<CODICE>` su qualsiasi URL del sito.
// Contratto con il programma PR: chiave `gi_pr` in localStorage,
// valore `{"code": "<CODICE maiuscolo>", "ts": <epoch ms>}`, vale 30 giorni,
// vince l'ultimo link aperto.

export const PR_STORAGE_KEY = 'gi_pr';
export const PR_QUERY_PARAM = 'pr';
export const PR_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** localStorage se esiste e funziona (Safari privato, cookie bloccati...), altrimenti null. */
export function safeLocalStorage(): KV | null {
    try {
        if (typeof window === 'undefined' || !window.localStorage) return null;
        const probe = '__gi_probe__';
        window.localStorage.setItem(probe, '1');
        window.localStorage.removeItem(probe);
        return window.localStorage;
    } catch {
        return null;
    }
}

export function normalizePrCode(raw: string | null | undefined): string {
    return (raw ?? '').trim().toUpperCase();
}

export function savePrCode(code: string, storage: KV | null, now: number = Date.now()): boolean {
    const normalized = normalizePrCode(code);
    if (!normalized || !storage) return false;
    try {
        storage.setItem(PR_STORAGE_KEY, JSON.stringify({ code: normalized, ts: now }));
        return true;
    } catch {
        return false;
    }
}

/** Codice salvato e ancora valido (meno di 30 giorni), o '' se non c'è. */
export function readPrCode(storage: KV | null, now: number = Date.now()): string {
    if (!storage) return '';
    try {
        const raw = storage.getItem(PR_STORAGE_KEY);
        if (!raw) return '';
        const parsed = JSON.parse(raw) as { code?: unknown; ts?: unknown };
        const code = typeof parsed.code === 'string' ? normalizePrCode(parsed.code) : '';
        const ts = typeof parsed.ts === 'number' ? parsed.ts : NaN;
        if (!code || !Number.isFinite(ts)) return '';
        if (now - ts > PR_MAX_AGE_MS || ts - now > PR_MAX_AGE_MS) {
            storage.removeItem(PR_STORAGE_KEY);
            return '';
        }
        return code;
    } catch {
        return '';
    }
}

/**
 * Legge `?pr=` da un URL. Restituisce il codice trovato e l'URL senza il
 * parametro (stesso path, altri parametri e hash intatti), o null se non c'è.
 */
export function extractPrFromUrl(href: string): { code: string; cleanedUrl: string } | null {
    let url: URL;
    try {
        url = new URL(href);
    } catch {
        return null;
    }
    if (!url.searchParams.has(PR_QUERY_PARAM)) return null;
    const code = normalizePrCode(url.searchParams.get(PR_QUERY_PARAM));
    url.searchParams.delete(PR_QUERY_PARAM);
    const search = url.searchParams.toString();
    return { code, cleanedUrl: `${url.pathname}${search ? `?${search}` : ''}${url.hash}` };
}

/** Da chiamare all'avvio dell'app, prima del router. */
export function capturePrFromLocation(
    win: Pick<Window, 'location' | 'history'> = window,
    storage: KV | null = safeLocalStorage(),
    now: number = Date.now(),
): string {
    const found = extractPrFromUrl(win.location.href);
    if (!found) return '';
    if (found.code) savePrCode(found.code, storage, now);
    try {
        win.history.replaceState(win.history.state, '', found.cleanedUrl);
    } catch {
        // history non disponibile: il parametro resta nell'URL, nessun danno.
    }
    return found.code;
}

/** Stessa forma dei codici del programma PR (backend/pr/codes.py): lettere e numeri. */
export const PR_CODE_RE = /^[A-Z0-9]{1,40}$/;

export function isWellFormedPrCode(code: string): boolean {
    return PR_CODE_RE.test(code);
}

type ClickSender = (url: string, body: string) => Promise<unknown>;

const defaultSender: ClickSender = (url, body) =>
    fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        // l'invio continua anche se l'utente cambia pagina; nessun cookie
        keepalive: true,
        credentials: 'omit',
    });

/**
 * Segnala al programma PR l'arrivo da un link `?pr=` (POST /api/pr/clicks/,
 * risponde sempre 204). Una volta per arrivo: la chiama main.tsx subito dopo
 * capturePrFromLocation, che toglie il parametro dall'URL, quindi un reload
 * non conta di nuovo. Non blocca niente e ignora ogni errore.
 */
export function reportPrClick(code: string, apiBase = '', send: ClickSender = defaultSender): boolean {
    const normalized = normalizePrCode(code);
    if (!isWellFormedPrCode(normalized)) return false;
    try {
        Promise.resolve(send(`${apiBase}/api/pr/clicks/`, JSON.stringify({ code: normalized }))).catch(() => undefined);
    } catch {
        return false;
    }
    return true;
}
