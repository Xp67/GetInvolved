// Scanner all'ingresso, headless, con API simulate: fotocamera finta che mostra un QR
// (fixtures/ticket_qr.mjpeg), check-in online, titolo battuto, rete che cade,
// coda in IndexedDB, sincronizzazione con conflitto, ricerca offline.
import { test, expect } from '@playwright/test';

const EVENT_ID = 3;
const ANNA = '0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10'; // il QR della fotocamera finta
const BEA = '1b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a11';
const NICO = '2b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a12';

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

function makeServer() {
    const t = (code, holder) => ({
        ticket_code: code, holder_name: holder, category: 'Early bird', category_id: 10, status: 'valid',
        checked_in_at: null, order_reference: 'K4YASXMR', fiscal_status: 'to_print', fiscal_printed_at: null,
    });
    const s = {
        offline: false,
        tickets: new Map([[ANNA, t(ANNA, 'Anna Bianchi')], [BEA, t(BEA, 'Bea Verdi')], [NICO, t(NICO, 'Nicolò Rossi')]]),
        syncBodies: [],
        checkins: [],
        fiscal: [],
    };
    s.checkin = (code, at, offline) => {
        const tk = s.tickets.get(code);
        if (!tk) return { status: 404, body: { result: 'not_found', ok: false } };
        if (tk.status === 'used') {
            return { status: 409, body: { result: offline ? 'conflict' : 'already_used', ok: false, ticket: { ...tk }, first_checked_in_at: tk.checked_in_at } };
        }
        tk.status = 'used';
        tk.checked_in_at = at;
        return { status: 200, body: { result: 'ok', ok: true, ticket: { ...tk } } };
    };
    return s;
}

async function mockApi(page, s) {
    await page.route('**/api/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const p = url.pathname;
        const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (p.startsWith('/api/user/profile/')) {
            return json(200, { id: 9, username: 'porta', all_permissions: ['tickets.scan'], is_super_admin: false });
        }
        const base = `/api/biglietteria/scanner/events/${EVENT_ID}/`;
        if (!p.startsWith(base)) return json(404, {});
        if (s.offline) return route.abort('internetdisconnected');
        const what = p.slice(base.length);
        const body = req.postDataJSON?.() ?? null;
        if (what === 'tickets/') {
            return json(200, { event: { id: EVENT_ID, title: 'Halloween 2027' }, server_time: new Date().toISOString(),
                titolo_fiscale_mode: 'registratore', tickets: [...s.tickets.values()] });
        }
        if (what === 'checkin/') {
            s.checkins.push(body);
            const r = s.checkin(body.ticket_code, '2027-10-30T21:14:03+00:00', false);
            return json(r.status, r.body);
        }
        if (what === 'fiscal/') {
            s.fiscal.push(body);
            const tk = s.tickets.get(body.ticket_code);
            tk.fiscal_status = 'printed';
            tk.fiscal_printed_at = new Date().toISOString();
            return json(200, { ticket_code: tk.ticket_code, fiscal: { mode: 'registratore', status: 'printed', printed_at: tk.fiscal_printed_at, printed_by: { id: 9, name: 'Porta' } } });
        }
        if (what === 'sync/') {
            s.syncBodies.push(body);
            const results = body.scans.map((sc) => ({ client_scan_id: sc.client_scan_id, ticket_code: sc.ticket_code, ...s.checkin(sc.ticket_code, sc.scanned_at, true).body }));
            return json(200, { results, summary: {}, server_time: new Date().toISOString() });
        }
        if (what === 'stats/') {
            const all = [...s.tickets.values()];
            const used = all.filter((x) => x.status === 'used');
            return json(200, { sold: all.length, checked_in: used.length, not_checked_in: all.length - used.length,
                fiscal_printed: all.filter((x) => x.fiscal_status === 'printed').length, fiscal_to_print: all.filter((x) => x.fiscal_status !== 'printed').length,
                checked_in_without_fiscal: used.filter((x) => x.fiscal_status !== 'printed').length });
        }
        if (what.startsWith('search/')) {
            const q = (url.searchParams.get('q') || '').toLowerCase();
            return json(200, { results: [...s.tickets.values()].filter((x) => x.holder_name.toLowerCase().includes(q)) });
        }
        return json(404, {});
    });
}

test('scanner: QR dalla fotocamera, titolo battuto, offline con coda e conflitto', async ({ page, context }) => {
    const s = makeServer();
    await context.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await mockApi(page, s);
    page.on('console', (m) => { if (process.env.PW_DEBUG_CONSOLE) console.log('CONSOLE', m.type(), m.text()); });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

    await page.goto(`/gestione/scanner/${EVENT_ID}`);
    await expect(page.getByTestId('scanner-page')).toBeVisible();
    await expect(page.getByText('Halloween 2027')).toBeVisible();
    await expect(page.getByTestId('network-chip')).toHaveText('Online');

    // 1. La fotocamera finta mostra il QR di Anna: verde, poi "Titolo battuto"
    const result = page.getByTestId('scan-result');
    await expect(result).toHaveAttribute('data-result', 'ok', { timeout: 20_000 });
    await expect(page.getByTestId('result-holder')).toHaveText('Anna Bianchi');
    expect(s.checkins[0].ticket_code).toBe(ANNA);
    expect(s.checkins[0].client_scan_id).toBeTruthy();
    await page.screenshot({ path: 'test-results/scanner-ok.png' });
    await page.getByTestId('fiscal-button').click();
    await expect(page.getByText('Titolo battuto registrato')).toBeVisible();
    expect(s.fiscal).toHaveLength(1);
    await expect(result).toBeHidden({ timeout: 5000 });

    // 2. Lo stesso QR di nuovo: rosso con l'ora del primo ingresso
    await expect(result).toHaveAttribute('data-result', 'already_used', { timeout: 20_000 });
    await expect(result).toContainText('GIÀ ENTRATO');
    await expect(result).toContainText('Primo ingresso alle');
    await page.getByTestId('result-next').click();

    // 3. Rete giù: ricerca offline e ingresso sulla copia locale, in coda
    await page.getByRole('button', { name: 'Cerca' }).click();
    s.offline = true;
    await page.getByTestId('search-input').fill('nicolo');
    await expect(page.getByTestId('search-result')).toHaveCount(1);
    await expect(page.getByTestId('search-result')).toContainText('Nicolò Rossi');
    await expect(page.getByText('copia locale (senza rete)')).toBeVisible();
    await page.getByRole('button', { name: 'Fai entrare' }).click();
    await expect(result).toHaveAttribute('data-result', 'ok');
    await expect(result).toContainText('Deciso senza rete');
    await page.getByTestId('result-next').click();
    await expect(page.getByTestId('pending-chip')).toHaveText('In coda 1');
    await expect(page.getByTestId('network-chip')).toHaveText('Offline');

    // Bea entra offline qui; intanto un altro telefono (online) la fa entrare
    await page.getByTestId('search-input').fill('bea');
    await expect(page.getByTestId('search-result')).toContainText('Bea Verdi');
    await page.getByRole('button', { name: 'Fai entrare' }).click();
    await expect(result).toHaveAttribute('data-result', 'ok');
    await page.getByTestId('result-next').click();
    s.checkin(BEA, '2027-10-30T21:05:00+00:00', false);

    // La coda sopravvive a un ricarico (IndexedDB)
    s.offline = false;
    await page.route('**/api/biglietteria/scanner/**/sync/', (r) => r.abort('internetdisconnected'));
    await page.reload();
    await expect(page.getByTestId('pending-chip')).toHaveText('In coda 2');
    // Dopo il ricarico la fotocamera rilegge il QR di Anna: rosso, si va avanti
    await expect(result).toHaveAttribute('data-result', 'already_used', { timeout: 20_000 });
    await page.getByTestId('result-next').click();
    await page.unroute('**/api/biglietteria/scanner/**/sync/');

    // 4. Rete tornata: sincronizzazione a lotti, conflitto mostrato negli avvisi
    await page.getByRole('button', { name: 'Altro' }).click();
    await page.getByRole('button', { name: 'Invia ora la coda' }).click();
    await expect(page.getByTestId('pending-chip')).toBeHidden();
    expect(s.syncBodies.length).toBeGreaterThanOrEqual(1);
    const sent = s.syncBodies.flatMap((b) => b.scans.map((x) => x.ticket_code)).sort();
    expect(sent).toEqual([BEA, NICO].sort());
    await expect(page.getByTestId('alerts-badge')).toContainText('1');
    await page.getByRole('button', { name: 'Avvisi' }).click();
    const alert = page.getByTestId('alert-item');
    await expect(alert).toHaveCount(1);
    await expect(alert).toHaveAttribute('data-result', 'conflict');
    await expect(alert).toContainText('Possibile QR condiviso: Bea Verdi');
    await page.screenshot({ path: 'test-results/scanner-alerts.png' });

    // Contatori: 3 entrati su 3, 2 senza titolo
    await expect(page.getByTestId('counters')).toContainText('3/ 3');
    await expect(page.getByTestId('without-fiscal')).toContainText('2');
});

test('scanner: biglietto prenotato da pagare all’ingresso (Abbonamento Booking)', async ({ page, context }) => {
    const s = makeServer();
    // Il QR della fotocamera finta è quello di Anna: prenotazione da 50 € da incassare alla porta
    Object.assign(s.tickets.get(ANNA), { category: 'Privé', pagamento_ingresso: true, da_pagare_cents: 5000 });
    Object.assign(s.tickets.get(BEA), { pagamento_ingresso: true, da_pagare_cents: 2000 });
    await context.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await mockApi(page, s);
    await page.goto(`/gestione/scanner/${EVENT_ID}`);
    const result = page.getByTestId('scan-result');
    await expect(result).toHaveAttribute('data-result', 'ok', { timeout: 20_000 });
    await expect(page.getByTestId('result-due')).toHaveText(/Da pagare all.ingresso: 50,00\s€/);
    // resta finché la porta non preme Avanti (non sparisce da solo dopo 2,5 s)
    await page.waitForTimeout(3000);
    await expect(page.getByTestId('result-due')).toBeVisible();
    await page.getByTestId('result-next').click();
    await page.getByRole('button', { name: 'Cerca' }).click();
    await page.getByTestId('search-input').fill('bea');
    await expect(page.getByTestId('search-result')).toContainText(/da pagare all.ingresso 20,00\s€/);
});
