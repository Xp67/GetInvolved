import { expect, test } from '@playwright/test';
import {
    EVENT_ID, ORDER_ID, json, login, mockBaseApi, mockStripe, offer, order, paidTickets, payment,
} from './mocks';

test.describe('link dei PR', () => {
    test('?pr= si salva in gi_pr (maiuscolo) e sparisce dall’URL', async ({ page }) => {
        await mockBaseApi(page);
        await page.goto(`/event/${EVENT_ID}?pr=mario10&utm=x`);
        await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}\\?utm=x$`));
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gi_pr') || 'null'));
        expect(saved.code).toBe('MARIO10');
        expect(Math.abs(saved.ts - Date.now())).toBeLessThan(60_000);
        // il campo del checkout è precompilato
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveValue('MARIO10');
    });

    test('?pr= conta un arrivo: un POST a /api/pr/clicks/, non ripetuto al reload', async ({ page }) => {
        await mockBaseApi(page);
        const bodies: string[] = [];
        await page.route('**/api/pr/clicks/', (r) => {
            bodies.push(r.request().postData() ?? '');
            return r.fulfill({ status: 204 });
        });
        await page.goto(`/event/${EVENT_ID}?pr=mario10`);
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveValue('MARIO10');
        await expect.poll(() => bodies.length).toBe(1);
        expect(JSON.parse(bodies[0])).toEqual({ code: 'MARIO10' });
        await page.reload();
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveValue('MARIO10');
        await page.waitForTimeout(300);
        expect(bodies.length).toBe(1);
    });

    test('?pr= con il server dei click giù: la pagina funziona lo stesso', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/pr/clicks/', (r) => r.abort('failed'));
        await page.goto(`/event/${EVENT_ID}?pr=mario10`);
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveValue('MARIO10');
    });
});

test.describe('pagina evento', () => {
    test('fascia non ancora aperta: mostra la data di apertura', async ({ page }) => {
        await mockBaseApi(page);
        const o = offer();
        o.categories = [...o.categories, {
            id: 14, name: 'Ridotto in costume', description: '', price_cents: 1200, tier_group: '', sort_order: 20,
            on_sale: false, state: 'not_started', remaining: 5, sale_start: '2027-09-01T10:00:00+02:00',
        } as (typeof o.categories)[number]];
        await page.route(`**/api/biglietteria/events/${EVENT_ID}/offer/`, (r) => json(r, 200, o));
        await page.goto(`/event/${EVENT_ID}`);
        await expect(page.getByText('In vendita dal 1 settembre 2027, 10:00')).toBeVisible();
    });

    test('fasce: esaurita barrata, successiva in attesa, limite dei posti rimasti', async ({ page }) => {
        await mockBaseApi(page);
        await page.goto(`/event/${EVENT_ID}`);
        await expect(page.getByText('Super early')).toHaveCSS('text-decoration-line', 'line-through');
        await expect(page.getByText('Prossima fascia')).toBeVisible();
        const add = page.getByRole('button', { name: 'Aggiungi un biglietto Early bird' });
        await add.click();
        await add.click();
        await expect(add).toBeDisabled(); // ne restano 2
        await expect(page.getByRole('button', { name: 'Aggiungi un biglietto Prevendita 1' })).toHaveCount(0);
        await expect(page.getByLabel(/Biglietto 2 · Early bird/)).toBeVisible();
    });

    test('senza accesso: login e ritorno con la selezione intatta', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/token/', (r) => json(r, 200, { access: 'x', refresh: 'y' }));
        await page.goto(`/event/${EVENT_ID}`);
        await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
        await page.getByLabel(/Biglietto 1 · Privé/).fill('Lucia Verdi');
        await page.getByLabel('Codice PR (facoltativo)').fill('anna5');
        await page.getByRole('button', { name: 'Accedi per continuare' }).click();
        await expect(page).toHaveURL(/\/login\?redirect=%2Fevent%2F3/);

        // dopo il login (token finto valido) torna all'evento
        const { fakeJwt } = await import('./mocks');
        const tok = fakeJwt();
        await page.unroute('**/api/token/');
        await page.route('**/api/token/', (r) => json(r, 200, { access: tok, refresh: tok }));
        await page.getByLabel('Email').fill('mario@example.com');
        await page.getByLabel('Password').fill('segreta');
        await page.getByRole('main').getByRole('button', { name: 'Accedi' }).click();
        await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}$`));
        await expect(page.getByText('Abbiamo ritrovato la tua selezione')).toBeVisible();
        await expect(page.getByLabel(/Biglietto 1 · Privé/)).toHaveValue('Lucia Verdi');
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveValue('ANNA5');
        await expect(page.getByRole('button', { name: 'Continua al pagamento' })).toBeEnabled();
    });

    test('nome mancante: errore sul campo, nessuna chiamata al checkout', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        let calls = 0;
        await page.route('**/api/biglietteria/checkout/', (r) => { calls++; return json(r, 500, {}); });
        await page.goto(`/event/${EVENT_ID}`);
        await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
        await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
        // il primo nome è proposto dal profilo
        await expect(page.getByLabel(/Biglietto 1 · Privé/)).toHaveValue('Mario Rossi');
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();
        await expect(page.getByText('Scrivi nome e cognome del titolare.')).toBeVisible();
        await expect(page.getByLabel(/Biglietto 2 · Privé/)).toBeFocused();
        expect(calls).toBe(0);
    });
});

test.describe('checkout', () => {
    test('tier_changed: nuovo prezzo, conferma, nuova chiave, poi pagamento e biglietti', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        await mockStripe(page);
        const bodies: Array<Record<string, unknown>> = [];
        await page.route('**/api/biglietteria/checkout/', (r) => {
            const body = r.request().postDataJSON();
            bodies.push(body);
            if (bodies.length === 1) {
                return json(r, 409, {
                    code: 'tier_changed', detail: 'La fascia Early bird è terminata.', category: 10,
                    current_category: { id: 11, name: 'Prevendita 1', price_cents: 2000 },
                });
            }
            return json(r, 201, { order: order(), payment });
        });
        let orderCalls = 0;
        await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => {
            orderCalls++;
            // dopo il pagamento: due giri ancora pending, poi pagato
            const paid = orderCalls >= 4;
            return json(r, 200, paid ? order({ status: 'paid', status_label: 'Pagato', tickets: paidTickets, paid_at: new Date().toISOString() }) : order());
        });
        await page.route('**/api/biglietteria/tickets/*/wallet/', (r) =>
            json(r, 200, { available: true, save_url: 'https://pay.google.com/gp/v/save/finto' }));

        await page.goto(`/event/${EVENT_ID}`);
        const add = page.getByRole('button', { name: 'Aggiungi un biglietto Early bird' });
        await add.click();
        await add.click();
        await page.getByLabel(/Biglietto 2 · Early bird/).fill('Anna Bianchi');
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();

        const dialog = page.getByRole('dialog', { name: 'La fascia di prezzo è cambiata' });
        await expect(dialog).toContainText('Prevendita 1');
        await expect(dialog).toContainText('20,00');
        await dialog.getByRole('button', { name: /Sì, continua/ }).click();

        await expect(page).toHaveURL(new RegExp(`/ordini/${ORDER_ID}$`));
        expect(bodies).toHaveLength(2);
        expect(bodies[0].items).toEqual([{ category: 10, quantity: 2, holder_names: ['Mario Rossi', 'Anna Bianchi'] }]);
        expect(bodies[1].items).toEqual([{ category: 11, quantity: 2, holder_names: ['Mario Rossi', 'Anna Bianchi'] }]);
        expect(bodies[0].idempotency_key).not.toEqual(bodies[1].idempotency_key);
        expect(String(bodies[1].idempotency_key)).toMatch(/^[0-9a-f-]{36}$/);

        // conto alla rovescia e Payment Element (finto)
        await expect(page.getByRole('timer')).toHaveText(/^(29|28):\d\d$/);
        await expect(page.getByLabel('Numero carta finto')).toBeVisible();
        const init = await page.evaluate(() => (window as unknown as { __fakeStripeInit: unknown }).__fakeStripeInit);
        expect(init).toEqual({ pk: 'pk_test_finto', opts: { stripeAccount: 'acct_finto' } });

        await page.getByRole('button', { name: /Paga 40,00/ }).click();
        const confirm = await page.evaluate(() => (window as unknown as { __fakeStripeConfirm: { return_url: string } }).__fakeStripeConfirm);
        expect(confirm.return_url).toMatch(new RegExp(`/ordini/${ORDER_ID}$`));

        await expect(page.getByText('Pagamento confermato')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByRole('button', { name: /Scarica i biglietti \(PDF\)/ })).toBeVisible();
        await expect(page.getByRole('img', { name: /QR del biglietto di Mario Rossi/ })).toBeVisible();
        await expect(page.getByRole('link', { name: /Google Wallet il biglietto di Anna Bianchi/ }))
            .toHaveAttribute('href', 'https://pay.google.com/gp/v/save/finto');
    });

    test('troppi ordini aperti: link per completarli o annullarli', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        const A = '11111111-1111-4111-8111-111111111111';
        const B = '22222222-2222-4222-8222-222222222222';
        await page.route('**/api/biglietteria/checkout/', (r) => json(r, 409, {
            code: 'too_many_pending', detail: 'Hai già un ordine in attesa di pagamento per questo evento: completalo o annullalo.',
            pending_orders: [A, B, 'non-un-id'],
        }));
        const cancelled: string[] = [];
        await page.route('**/api/biglietteria/orders/*/cancel/', (r) => {
            const id = new URL(r.request().url()).pathname.split('/')[4];
            cancelled.push(id);
            return json(r, 200, order({ id, status: 'cancelled', status_label: 'Annullato' }));
        });
        await page.goto(`/event/${EVENT_ID}`);
        await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();
        const box = page.getByTestId('pending-orders');
        await expect(box.getByRole('link', { name: 'Completa il pagamento' })).toHaveCount(2);
        await expect(box.getByRole('link', { name: 'Completa il pagamento' }).first()).toHaveAttribute('href', `/ordini/${A}`);
        await box.getByRole('button', { name: 'Annulla' }).first().click();
        await expect(box.getByRole('link', { name: 'Completa il pagamento' })).toHaveCount(1);
        await box.getByRole('button', { name: 'Annulla' }).click();
        await expect(box).toHaveCount(0);
        expect(cancelled).toEqual([A, B]);
    });

    test('chiave non corrispondente: messaggio, chiave nuova al tentativo dopo, nessun ciclo', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        const keys: string[] = [];
        await page.route('**/api/biglietteria/checkout/', (r) => {
            keys.push(r.request().postDataJSON().idempotency_key);
            if (keys.length === 1) {
                return json(r, 409, { code: 'idempotency_mismatch', detail: 'x', order_id: '33333333-3333-4333-8333-333333333333' });
            }
            return json(r, 201, { order: order(), payment });
        });
        await mockStripe(page);
        await page.goto(`/event/${EVENT_ID}`);
        await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();
        await expect(page.getByRole('alert').filter({ hasText: 'Il carrello è cambiato' })).toBeVisible();
        await page.waitForTimeout(500);
        expect(keys).toHaveLength(1); // nessun nuovo invio da solo
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();
        await expect(page).toHaveURL(new RegExp(`/ordini/${ORDER_ID}`));
        expect(keys).toHaveLength(2);
        expect(keys[1]).not.toBe(keys[0]);
    });

    test('errori: codice PR non valido sul campo, posti finiti con offerta aggiornata', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        let n = 0;
        let offerCalls = 0;
        await page.route(`**/api/biglietteria/events/${EVENT_ID}/offer/`, (r) => { offerCalls++; return json(r, 200, offer()); });
        await page.route('**/api/biglietteria/checkout/', (r) => {
            n++;
            if (n === 1) return json(r, 400, { code: 'codice_pr_invalid', detail: 'Codice PR non valido.' });
            return json(r, 409, { code: 'not_enough_left', detail: 'Restano solo 1 biglietti Privé.', category: 13, available: 1 });
        });
        await page.goto(`/event/${EVENT_ID}`);
        await page.getByRole('button', { name: 'Aggiungi un biglietto Privé' }).click();
        await page.getByLabel('Codice PR (facoltativo)').fill('SBAGLIATO');
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();
        await expect(page.getByText('Codice PR non valido.')).toBeVisible();
        await expect(page.getByLabel('Codice PR (facoltativo)')).toBeFocused();

        await page.getByLabel('Codice PR (facoltativo)').fill('');
        const before = offerCalls;
        await page.getByRole('button', { name: 'Continua al pagamento' }).click();
        await expect(page.getByRole('alert').filter({ hasText: 'Restano solo 1 biglietti Privé.' })).toBeVisible();
        await expect.poll(() => offerCalls).toBeGreaterThan(before);
    });

    test('anteprima dello sconto PR quando l’endpoint c’è', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/biglietteria/pr-codes/validate/**', (r) => {
            const code = new URL(r.request().url()).searchParams.get('code');
            return code === 'MARIO10'
                ? json(r, 200, { valid: true, discount: { type: 'percent', value: '10.00', label: '-10%' } })
                : json(r, 200, { valid: false, reason: 'own_code' });
        });
        await page.goto(`/event/${EVENT_ID}`);
        await page.getByLabel('Codice PR (facoltativo)').fill('mario10');
        await expect(page.getByText('Codice valido: sconto -10%.')).toBeVisible();
        await page.getByLabel('Codice PR (facoltativo)').fill('MIO');
        await expect(page.getByText('Non puoi usare il tuo codice PR personale.')).toBeVisible();
    });
});
