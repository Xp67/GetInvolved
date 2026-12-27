// Add-on ELEFIX sul sito: Abbonamento Booking ("prenota ora, paga all'ingresso") e
// ui-flags (pulsante Google Wallet nascosto dal portale). API simulate.
import { expect, test } from '@playwright/test';
import { EVENT_ID, ORDER_ID, json, login, mockBaseApi, offer, order, paidTickets } from './mocks';

const doorOffer = () => {
    const o = offer();
    return { ...o, categories: o.categories.map((c) => (c.id === 13 ? { ...c, payment_mode: 'door' } : { ...c, payment_mode: 'online' })) };
};

const booked = (over: Record<string, unknown> = {}) => order({
    status: 'booked', status_label: 'Prenotato: si paga all’ingresso', total_cents: 5000, subtotal_cents: 5000,
    lines: [{ category: 13, category_name: 'Privé', quantity: 1, unit_price_cents: 5000, holder_names: ['Mario Rossi'] }],
    tickets: [{ ...paidTickets[0], category: 13, category_name: 'Privé', unit_price_cents: 5000 }],
    expires_at: null, ...over,
});

test('fascia da pagare all’ingresso: prenotazione senza pagamento online, poi annullo', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route(`**/api/biglietteria/events/${EVENT_ID}/offer/`, (r) => json(r, 200, doorOffer()));
    let current = booked();
    await page.route('**/api/biglietteria/checkout/', (r) => json(r, 201, { order: current, payment: null }));
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, current));
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/cancel/`, (r) => {
        current = booked({ status: 'cancelled', status_label: 'Annullato dal cliente', tickets: [{ ...current.tickets[0], status: 'void' }] });
        return json(r, 200, current);
    });
    await page.route('https://js.stripe.com/**', (r) => r.fulfill({ status: 204, body: '' }));

    await page.goto('/biglietti');
    await expect(page.getByTestId('ingresso-13')).toHaveText('Prenoti ora, paghi all’ingresso');
    await expect(page.getByTestId('ingresso-10')).toHaveCount(0);
    await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
    await expect(page.getByRole('button', { name: 'Vai al pagamento' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Prenota, paghi all’ingresso' }).first().click();

    await expect(page).toHaveURL(new RegExp(`/ordini/${ORDER_ID}$`));
    await expect(page.getByText('Prenotazione confermata')).toBeVisible();
    await expect(page.getByText(/Paghi 50,00\s€ all’ingresso/)).toBeVisible();
    await expect(page.getByText('Da pagare all’ingresso', { exact: true })).toBeVisible(); // stato dell'ordine
    await expect(page.getByRole('timer')).toHaveCount(0); // nessun conto alla rovescia
    await expect(page.getByRole('button', { name: /^Paga / })).toHaveCount(0); // nessun pagamento online

    await page.getByRole('button', { name: 'Annulla la prenotazione e libera i posti' }).click();
    const dialog = page.getByRole('dialog', { name: 'Annullare la prenotazione?' });
    await dialog.getByRole('button', { name: 'Sì, annulla' }).click();
    await expect(page.getByText('Ordine annullato', { exact: true })).toBeVisible();
    await expect(page.getByText(/i posti sono liberi/)).toBeVisible();
});

test('ui-flags: il cliente ha nascosto Google Wallet dal portale ELEFIX', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route('**/api/elefix/addons/', (r) => json(r, 200, { addons: { google_wallet: { attivo: true, visibile: false } } }));
    let walletCalls = 0;
    await page.route('**/api/biglietteria/tickets/*/wallet/', (r) => { walletCalls++; return json(r, 200, { available: true, save_url: 'https://pay.google.com/x' }); });
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, order({ status: 'paid', tickets: paidTickets })));
    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page.getByRole('button', { name: 'Scarica i biglietti (PDF)' })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByText(/Google Wallet/)).toHaveCount(0);
});

test('ui-flags non raggiungibili: fail-open, il pulsante Wallet resta', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route('**/api/elefix/addons/', (r) => r.abort('failed'));
    await page.route('**/api/biglietteria/tickets/*/wallet/', (r) => json(r, 200, { available: true, save_url: 'https://pay.google.com/x' }));
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, order({ status: 'paid', tickets: paidTickets })));
    await page.goto(`/ordini/${ORDER_ID}`);
    await expect(page.getByRole('link', { name: /Google Wallet il biglietto di Mario Rossi/ })).toBeVisible();
});
