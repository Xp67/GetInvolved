import { expect, test } from '@playwright/test';
import { ORDER_ID, json, login, mockBaseApi, mockStripe, order, paidTickets, payment } from './mocks';

test('link dell’email senza accesso: login e poi ritorno all’ordine', async ({ page }) => {
    await mockBaseApi(page);
    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page).toHaveURL(new RegExp(`/login\\?redirect=%2Fordini%2F${ORDER_ID}$`));
});

test('ritorno da Stripe: non si fida del redirect, aspetta il server', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    let calls = 0;
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => {
        calls++;
        return json(r, 200, calls >= 3 ? order({ status: 'paid', tickets: paidTickets }) : order());
    });
    await page.goto(`/ordini/${ORDER_ID}?payment_intent=pi_finto&payment_intent_client_secret=x&redirect_status=succeeded`);
    await expect(page.getByText('Stiamo verificando il pagamento…')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/ordini/${ORDER_ID}$`)); // parametri di Stripe tolti
    await expect(page.getByText('Pagamento confermato')).toBeVisible({ timeout: 15_000 });
    expect(calls).toBeGreaterThanOrEqual(3);
});

test('pagamento rifiutato: l’ordine resta aperto, si riprova o si annulla', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await mockStripe(page);
    await page.addInitScript(() => { (window as unknown as { __fakeStripeOutcome: string }).__fakeStripeOutcome = 'declined'; });
    let status = 'pending';
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, order({ status })));
    let resumed = 0;
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/payment/`, (r) => { resumed++; return json(r, 200, { order: order(), payment }); });
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/cancel/`, (r) => { status = 'cancelled'; return json(r, 200, order({ status: 'cancelled', status_label: 'Annullato' })); });

    await page.goto(`/ordini/${ORDER_ID}`);
    expect(resumed).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: /Paga 40,00/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'La carta è stata rifiutata.' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Paga 40,00/ })).toBeEnabled();
    expect(resumed).toBe(1);

    await page.getByRole('button', { name: 'Annulla l’ordine e libera i posti' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sì, annulla' }).click();
    await expect(page.getByText('Ordine annullato', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Paga/ })).toHaveCount(0);
});

test('pagamento da rimborsare: messaggio chiaro, nessun biglietto', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) =>
        json(r, 200, order({ status: 'needs_refund', status_label: 'Da rimborsare' })));
    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page.getByText('Pagamento da rimborsare')).toBeVisible();
    await expect(page.getByText(/Ti rimborseremo l’intero importo/)).toBeVisible();
    await expect(page.getByRole('button', { name: /PDF/ })).toHaveCount(0);
});

test('orologio del telefono sbagliato: il conto alla rovescia usa quello del server', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await mockStripe(page);
    // per il telefono expires_at è già passato da un'ora, per il server restano 10 minuti
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, order({
        expires_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), expires_in_seconds: 600,
    })));
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/payment/`, (r) => json(r, 200, { order: order({ expires_in_seconds: 600 }), payment }));
    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page.getByRole('timer')).toHaveText(/^(10:00|9:5\d|09:5\d)$/);
    await expect(page.getByRole('button', { name: /Paga 40,00/ })).toBeVisible();
});

test('prenotazione scaduta', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) =>
        json(r, 200, order({ status: 'expired', status_label: 'Scaduto' })));
    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page.getByRole('alert').getByText('Prenotazione scaduta')).toBeVisible();
});

test('ordine pagato: PDF, reinvio email, Wallet nascosto se l’add-on non è attivo', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) =>
        json(r, 200, order({ status: 'paid', tickets: [paidTickets[0], { ...paidTickets[1], status: 'refunded' }], status_label: 'Pagato' })));
    let walletCalls = 0;
    await page.route('**/api/biglietteria/tickets/*/wallet/', (r) => { walletCalls++; return json(r, 403, { available: false, code: 'addon_inactive' }); });
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/resend-email/`, (r) => json(r, 202, { queued: true, email_id: 12 }));
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/pdf/**`, (r) =>
        r.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 finto' }));

    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page.getByText('Rimborsato', { exact: true })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Scarica il biglietto (PDF)' }).click();
    expect((await download).suggestedFilename()).toBe('Biglietti_K4YASXMR.pdf');
    await page.getByRole('button', { name: 'Reinviami l’email con i biglietti' }).click();
    await expect(page.getByText(/Email in arrivo a mario@example.com/)).toBeVisible();
    await expect.poll(() => walletCalls).toBe(1); // solo il biglietto valido
    await expect(page.getByText(/Google Wallet/)).toHaveCount(0);
});

test.describe('iPhone', () => {
    test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    test('niente Wallet, PDF in evidenza', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, order({ status: 'paid', tickets: paidTickets })));
        let walletCalls = 0;
        await page.route('**/api/biglietteria/tickets/*/wallet/', (r) => { walletCalls++; return json(r, 200, { available: true, save_url: 'https://pay.google.com/x' }); });
        await page.goto(`/ordini/${ORDER_ID}`);
        await expect(page.getByRole('button', { name: 'Scarica i biglietti (PDF)' })).toBeVisible();
        await expect(page.getByText(/Su iPhone apri il PDF/)).toBeVisible();
        await expect(page.getByText(/Google Wallet/)).toHaveCount(0);
        expect(walletCalls).toBe(0);
    });
});

test('i miei biglietti: stati, PDF, link all’ordine, ordini da completare', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    const base = {
        category: 11, category_name: 'Prevendita 1', event_id: 3, event_title: 'Halloween 2027', event_date: '2027-10-30',
        event_start_time: '22:00:00', event_location: 'Torino', is_checked_in: false, checked_in_at: null, purchase_date: '2026-12-26T21:00:00Z',
        unit_price_cents: 2000, order_id: ORDER_ID, order_reference: 'K4YASXMR',
    };
    await page.route('**/api/tickets/my/', (r) => json(r, 200, [
        { ...base, id: 42, ticket_code: paidTickets[1].ticket_code, holder_name: 'Anna Bianchi', status: 'refunded' },
        { ...base, id: 41, ticket_code: paidTickets[0].ticket_code, holder_name: 'Mario Rossi', status: 'valid' },
    ]));
    await page.route('**/api/biglietteria/orders/', (r) => json(r, 200, [order({ id: 'aaaaaaaa-1111-4222-8333-444444444444', reference: 'PEND1234' })]));
    await page.route('**/api/biglietteria/tickets/*/wallet/', (r) => json(r, 503, { available: true, code: 'wallet_unavailable', detail: 'x' }));
    await page.goto('/profile');
    // il profilo si apre sui biglietti; le sezioni sono tab (telefono) o colonna (da tablet)
    const nav = page.getByRole('navigation', { name: 'Il tuo profilo' });
    await nav.getByRole('button', { name: 'Dati personali' }).click();
    await expect(page.getByRole('heading', { name: 'Dati personali' })).toBeVisible();
    await nav.getByRole('button', { name: 'I miei biglietti' }).click();
    await expect(page.getByRole('heading', { name: 'I miei biglietti' })).toBeVisible();
    await expect(page.getByText(/Ordine PEND1234 per Halloween 2027/)).toBeVisible();
    const cards = page.getByRole('article');
    await expect(cards.first()).toContainText('Mario Rossi'); // i validi prima
    await expect(cards.first()).toContainText('Valido');
    await expect(cards.nth(1)).toContainText('Rimborsato');
    await expect(cards.first().getByRole('button', { name: 'Scarica PDF' })).toBeVisible();
    await expect(cards.nth(1).getByRole('button', { name: 'Scarica PDF' })).toHaveCount(0);
    await expect(cards.first().getByRole('link', { name: 'Mostra QR e ordine' })).toHaveAttribute('href', `/ordini/${ORDER_ID}`);
    await expect(cards.first().getByText(/Google Wallet non risponde/)).toBeVisible();
});
