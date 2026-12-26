// Prova a mano contro un backend vero che serve la build del pannello su /gestione/.
// Saltata se GI_BACKEND_URL non c'è. Esempio (dati di prova già creati):
//   GI_BACKEND_URL=http://127.0.0.1:8011 GI_ADMIN_EMAIL=... GI_ADMIN_PASSWORD=... GI_EVENT_ID=1 npx playwright test real-backend
import { test, expect } from '@playwright/test';

const BASE = process.env.GI_BACKEND_URL;
const EVENT_ID = process.env.GI_EVENT_ID || '1';

test.skip(!BASE, 'GI_BACKEND_URL non impostata');

async function login(page, request, email, password) {
    const res = await request.post(`${BASE}/api/token/`, { data: { email, password } });
    expect(res.ok()).toBeTruthy();
    const { access, refresh } = await res.json();
    await page.addInitScript(([a, r]) => { localStorage.setItem('access', a); localStorage.setItem('refresh', r); }, [access, refresh]);
}

test('organizzatore: vendite, ordini, pagamenti e scanner sul backend vero', async ({ page, request }) => {
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, request, process.env.GI_ADMIN_EMAIL, process.env.GI_ADMIN_PASSWORD);

    await page.goto(`${BASE}/gestione/dashboard?section=vendite`);
    await expect(page.getByTestId('sales-view')).toBeVisible();
    await expect(page.getByTestId('sales-category').first()).toBeVisible();
    await page.screenshot({ path: 'test-results/real-sales.png', fullPage: true });

    await page.getByRole('button', { name: 'Ordini e rimborsi' }).click();
    await expect(page.getByTestId('order-row').first()).toBeVisible();
    await page.getByTestId('orders-search').fill('Nicol');
    await expect(page.getByTestId('order-row')).toHaveCount(1);
    await page.getByTestId('order-row').first().click();
    await expect(page.getByTestId('order-detail')).toBeVisible();
    await page.screenshot({ path: 'test-results/real-order.png' });
    // Annullo senza rimborso, con conferma (niente gateway)
    // (solo la prima volta: dopo il biglietto è già annullato)
    if (await page.getByRole('button', { name: 'Annulla senza rimborso' }).count()) {
        await page.getByRole('button', { name: 'Annulla senza rimborso' }).first().click();
        await page.getByTestId('confirm-reason').fill('prova e2e');
        await page.getByTestId('confirm-ok').click();
        await expect(page.getByText('Biglietto annullato')).toBeVisible();
    }
    await expect(page.getByTestId('order-ticket').first()).toContainText('Annullato');
    await page.keyboard.press('Escape');

    await page.goto(`${BASE}/admin-panel/impostazioni/pagamenti?stripe_surface=payouts`);
    await expect(page).toHaveURL(/\/gestione\/dashboard\?section=pagamenti/);
    await expect(page.getByTestId('payments-section')).toBeVisible();
    await expect(page.getByTestId('payments-state')).toBeVisible();
    await page.screenshot({ path: 'test-results/real-payments.png' });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/gestione/scanner/${EVENT_ID}`);
    await expect(page.getByTestId('scanner-page')).toBeVisible();
    const result = page.getByTestId('scan-result');
    // La fotocamera finta mostra un QR che qui non esiste: rosso, si va avanti
    await result.waitFor({ timeout: 10_000 }).then(() => page.getByTestId('result-next').click()).catch(() => {});
    await page.getByRole('button', { name: 'Cerca' }).click();
    // Il server cerca anche per nome dell'account: "verdi" è solo il titolare Bea Verdi
    await page.getByTestId('search-input').fill('verdi');
    await expect(page.getByTestId('search-result')).toHaveCount(1);
    if (await page.getByRole('button', { name: 'Fai entrare' }).count()) {
        await page.getByRole('button', { name: 'Fai entrare' }).click();
        await expect(result).toHaveAttribute('data-result', 'ok');
        await page.getByTestId('fiscal-button').click();
        await expect(page.getByText(/Titolo battuto registrato|Titolo già battuto/)).toBeVisible();
    }
});

test('porta: vede solo lo scanner', async ({ page, request }) => {
    test.skip(!process.env.GI_DOOR_EMAIL, 'GI_DOOR_EMAIL non impostata');
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, request, process.env.GI_DOOR_EMAIL, process.env.GI_DOOR_PASSWORD);
    await page.goto(`${BASE}/gestione/dashboard`);
    await expect(page.getByRole('button', { name: 'Scanner ingresso' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Vendite' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Pagamenti' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Scanner ingresso' }).first().click();
    await expect(page.getByTestId('open-scanner')).toBeVisible();
});
