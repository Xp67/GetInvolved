// Registra il service worker dello scanner (dist/scanner-sw.js, generato da
// vite.config.js). Solo build di produzione, solo da ScannerPage, scope
// `<base>scanner/`: il resto del pannello e il sito pubblico non sono toccati.

export function scannerSwScope(base: string = import.meta.env.BASE_URL): string {
    return `${base.replace(/\/+$/, '')}/scanner/`;
}

export function registerScannerServiceWorker(): void {
    if (!import.meta.env.PROD) return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const base = import.meta.env.BASE_URL;
    navigator.serviceWorker
        .register(`${base}scanner-sw.js`, { scope: scannerSwScope(base), updateViaCache: 'none' })
        .catch(() => { /* senza service worker lo scanner funziona lo stesso, ma non si riapre offline */ });
}
