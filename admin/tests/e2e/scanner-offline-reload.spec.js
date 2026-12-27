// Service worker dello scanner: un telefono che ricarica /gestione/scanner/<id>
// senza rete riapre lo scanner con l'elenco già in IndexedDB.
import { test, expect } from '@playwright/test';

const EVENT_ID = 3;

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

const ticket = (code, holder) => ({
    ticket_code: code, holder_name: holder, category: 'Early bird', category_id: 10, status: 'valid',
    checked_in_at: null, order_reference: 'K4YASXMR', fiscal_status: 'to_print', fiscal_printed_at: null,
});

test('offline: ricarico dello scanner servito dal service worker, API mai in cache', async ({ page, context }) => {
    await context.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    let offline = false;
    await context.route('**/api/**', (route) => {
        const p = new URL(route.request().url()).pathname;
        // i mock rispondono anche con setOffline: la rete giù va simulata anche qui
        if (offline) return route.abort('internetdisconnected');
        const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (p.startsWith('/api/user/profile/')) return json(200, { id: 9, all_permissions: ['tickets.scan'], is_super_admin: false });
        if (p === `/api/biglietteria/scanner/events/${EVENT_ID}/tickets/`) {
            return json(200, { event: { id: EVENT_ID, title: 'Halloween 2027' }, server_time: new Date().toISOString(),
                titolo_fiscale_mode: 'registratore',
                tickets: [ticket('0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10', 'Anna Bianchi'), ticket('2b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a12', 'Nicolò Rossi')] });
        }
        if (p.endsWith('/checkin/')) return json(404, { result: 'not_found', ok: false });
        if (p.endsWith('/stats/')) return json(200, { sold: 2, checked_in: 0, not_checked_in: 2, fiscal_printed: 0, fiscal_to_print: 2, checked_in_without_fiscal: 0 });
        return json(404, {});
    });

    // Una cache di una versione vecchia: la versione nuova la cancella all'attivazione.
    // un file statico della stessa origine: /gestione/login rimanda al sito e la pagina sparisce sotto evaluate
    await page.goto('/gestione/vite.svg');
    await page.evaluate(async () => { await (await caches.open('gi-scanner-vecchia')).put('/x', new Response('vecchio')); });

    await page.goto(`/gestione/scanner/${EVENT_ID}`);
    await expect(page.getByTestId('scanner-page')).toBeVisible();
    await expect(page.getByText('Halloween 2027')).toBeVisible();
    const sw = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
        return { scope: reg.scope, controlled: !!navigator.serviceWorker.controller };
    });
    expect(new URL(sw.scope).pathname).toBe('/gestione/scanner/');
    expect(sw.controlled).toBe(true);

    const caches1 = await page.evaluate(async () => {
        const names = await caches.keys();
        const urls = [];
        for (const n of names) for (const r of await (await caches.open(n)).keys()) urls.push(new URL(r.url).pathname);
        return { names, urls };
    });
    expect(caches1.names.filter((n) => n.startsWith('gi-scanner-'))).toHaveLength(1);
    expect(caches1.names).not.toContain('gi-scanner-vecchia');
    expect(caches1.urls).toContain('/gestione/scanner/');
    expect(caches1.urls.some((u) => u.startsWith('/api/'))).toBe(false);

    // Senza rete: il ricarico riapre lo scanner, l'elenco viene da IndexedDB
    offline = true;
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('scanner-page')).toBeVisible();
    await expect(page.getByTestId('network-chip')).toHaveText('Offline');
    // la fotocamera finta mostra il QR di Anna: deciso sulla copia locale, messo in coda
    const result = page.getByTestId('scan-result');
    await expect(result).toHaveAttribute('data-result', 'ok', { timeout: 20_000 });
    await expect(result).toContainText('Deciso senza rete');
    await page.getByTestId('result-next').click();
    await expect(page.getByTestId('pending-chip')).toHaveText('In coda 1');
    await page.getByRole('button', { name: 'Cerca' }).click();
    await page.getByTestId('search-input').fill('nicolo');
    await expect(page.getByTestId('search-result')).toContainText('Nicolò Rossi');

    // Fuori dallo scope il service worker non risponde: il resto del pannello offline non si apre
    let failed = false;
    await page.goto('/gestione/dashboard').catch(() => { failed = true; });
    expect(failed).toBe(true);
    await context.setOffline(false);
    offline = false;
});
