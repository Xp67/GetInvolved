/* Service worker dello scanner all'ingresso (pannello GetInvolved).
 *
 * Generato da vite.config.js (plugin scannerServiceWorker) a ogni build: VERSION
 * cambia con i file della build, quindi ogni deploy installa una cache nuova e
 * all'attivazione cancella le vecchie.
 *
 * Ambito: registrato solo da ScannerPage con scope `<base>scanner/`, quindi
 * controlla solo le pagine `/gestione/scanner/...`. Il sito pubblico e il resto
 * del pannello non passano mai di qui.
 *
 * Cosa fa:
 * - pagine dello scanner (navigazioni nello scope): cache-first con l'index del
 *   pannello salvato all'installazione, così un telefono senza rete che ricarica
 *   riapre lo scanner (elenco e coda sono già in IndexedDB);
 * - asset con hash (`<base>assets/...`): cache-first;
 * - tutto il resto, e sempre `/api/` e `/media/`: rete normale, mai in cache.
 */
const VERSION = '__SW_VERSION__';
const BASE = '__SW_BASE__';
const PRECACHE = __SW_PRECACHE__;
const CACHE = `gi-scanner-${VERSION}`;
const PREFIX = 'gi-scanner-';

const scopeUrl = () => new URL(self.registration.scope);
const indexUrl = () => scopeUrl().href; // es. https://busthorror.com/gestione/scanner/

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        // L'index si prende come navigazione vera (Django lo serve con i meta del pannello).
        const index = await fetch(indexUrl(), { cache: 'no-store', credentials: 'same-origin' });
        if (!index.ok || index.redirected) throw new Error(`index ${index.status}`);
        await cache.put(indexUrl(), index);
        await cache.addAll(PRECACHE.map((p) => new Request(new URL(p, self.location.origin).href, { cache: 'no-store' })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
        await self.clients.claim();
    })());
});

function isHashedAsset(url) {
    return url.pathname.startsWith(`${BASE}assets/`);
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return; // mai in cache

    if (req.mode === 'navigate') {
        if (!url.href.startsWith(scopeUrl().href)) return;
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            const cached = await cache.match(indexUrl());
            return cached || fetch(req);
        })());
        return;
    }

    if (isHashedAsset(url)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            const cached = await cache.match(url.href, { ignoreSearch: true });
            if (cached) return cached;
            const res = await fetch(req);
            if (res.ok && res.type === 'basic') cache.put(url.href, res.clone());
            return res;
        })());
    }
});
