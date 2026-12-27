// Anteprima del sito in una finestra popup (non una scheda), centrata sulla
// finestra del pannello, nella misura scelta: Telefono, Tablet o Desktop.
// - Sempre la stessa finestra (nome fisso): se è già aperta si ridimensiona,
//   cambia pagina e torna in primo piano.
// - Se il browser blocca il popup: `{ ok: false }`, e il pannello mostra un
//   messaggio con il link per aprirla in una scheda.
// - `reloadPreview()` dopo un salvataggio: la finestra si ricarica, con il
//   riferimento alla finestra o, se il pannello l'ha perso (ricaricato, altra
//   scheda), con un BroadcastChannel sulla stessa origine (in produzione sito e
//   pannello lo sono; il sito ascolta in client/src/vetrina/anteprimaReload.ts).
// Niente import (si prova con `node --test`).

export type PreviewSize = 'telefono' | 'tablet' | 'desktop';

export const PREVIEW_SIZES: Record<PreviewSize, { label: string; width: number; height: number }> = {
    telefono: { label: 'Telefono', width: 390, height: 844 },
    tablet: { label: 'Tablet', width: 820, height: 1180 },
    desktop: { label: 'Desktop', width: 1280, height: 800 },
};

/** Gli stessi nomi di client/src/vetrina/anteprimaReload.ts. */
export const PREVIEW_WINDOW_NAME = 'gi-anteprima';
export const PREVIEW_CHANNEL = 'gi-anteprima';

/** Spazio lasciato attorno al popup quando lo schermo è più piccolo della misura. */
const MARGIN = 24;
/** Barra del titolo e bordi del popup, oltre all'area della pagina. */
const CHROME_HEIGHT = 80;

export interface PopupRect { width: number; height: number; left: number; top: number }

export interface PreviewHost {
    screenX: number;
    screenY: number;
    outerWidth: number;
    outerHeight: number;
    screen: { availWidth: number; availHeight: number; availLeft?: number; availTop?: number };
    open(url: string, target: string, features: string): Window | null;
    BroadcastChannel?: typeof BroadcastChannel;
}

export type PreviewResult = { ok: true; window: Window } | { ok: false; url: string };

let current: Window | null = null;
let currentUrl: string | null = null;

/** Misura e posizione del popup: centrato sulla finestra del pannello, dentro lo schermo. */
export function popupRect(size: PreviewSize, host: PreviewHost): PopupRect {
    const s = host.screen;
    const minLeft = s.availLeft ?? 0;
    const minTop = s.availTop ?? 0;
    const want = PREVIEW_SIZES[size] ?? PREVIEW_SIZES.desktop;
    const width = Math.max(320, Math.min(want.width, s.availWidth - 2 * MARGIN));
    const height = Math.max(400, Math.min(want.height, s.availHeight - 2 * MARGIN - CHROME_HEIGHT));
    const centerX = host.screenX + host.outerWidth / 2;
    const centerY = host.screenY + host.outerHeight / 2;
    const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(v, hi)));
    return {
        width,
        height,
        left: clamp(centerX - width / 2, minLeft, minLeft + s.availWidth - width),
        top: clamp(centerY - (height + CHROME_HEIGHT) / 2, minTop, minTop + s.availHeight - height - CHROME_HEIGHT),
    };
}

/** Le `features` di `window.open` per un popup (non una scheda). */
export function popupFeatures(rect: PopupRect): string {
    return `popup=yes,width=${rect.width},height=${rect.height},left=${rect.left},top=${rect.top}`;
}

function isOpen(w: Window | null): w is Window {
    try {
        return !!w && !w.closed;
    } catch {
        return false;
    }
}

/** Apre (o riusa) la finestra dell'anteprima su `url`, nella misura scelta. */
export function openPreview(url: string, size: PreviewSize = 'desktop', host: PreviewHost = window): PreviewResult {
    const rect = popupRect(size, host);
    try {
        if (isOpen(current)) {
            const w = current;
            // Finestra già aperta: open con lo stesso nome la riusa ma ignora le misure
            try {
                w.resizeTo(rect.width, rect.height + CHROME_HEIGHT);
                w.moveTo(rect.left, rect.top);
            } catch { /* alcuni browser non lo permettono: resta com'è */ }
            const reused = host.open(url, PREVIEW_WINDOW_NAME, popupFeatures(rect)) ?? w;
            current = reused;
            currentUrl = url;
            try { reused.focus(); } catch { /* niente */ }
            return { ok: true, window: reused };
        }
        const w = host.open(url, PREVIEW_WINDOW_NAME, popupFeatures(rect));
        if (!w) return { ok: false, url };
        current = w;
        currentUrl = url;
        try { w.focus(); } catch { /* niente */ }
        return { ok: true, window: w };
    } catch {
        return { ok: false, url };
    }
}

/** La finestra dell'anteprima è aperta? */
export function isPreviewOpen(): boolean {
    return isOpen(current);
}

/** Dopo un salvataggio: ricarica la finestra dell'anteprima, se è aperta. */
export function reloadPreview(host: Pick<PreviewHost, 'BroadcastChannel'> = window): void {
    if (isOpen(current)) {
        // Con il riferimento: ricarica la pagina dov'è (anche se ci si è spostati nel sito)
        try {
            current.location.reload();
        } catch {
            // altra origine (sviluppo, porte diverse): si può solo cambiare indirizzo
            try { if (currentUrl) current.location.href = currentUrl; } catch { /* niente */ }
        }
        return;
    }
    // Senza riferimento (pannello ricaricato, altra scheda del pannello): a tutta l'origine
    const Channel = host.BroadcastChannel;
    if (typeof Channel !== 'function') return;
    try {
        const channel = new Channel(PREVIEW_CHANNEL);
        channel.postMessage({ type: 'ricarica' });
        channel.close();
    } catch { /* niente */ }
}

/** Solo per i test. */
export function _resetPreview(): void {
    current = null;
    currentUrl = null;
}
