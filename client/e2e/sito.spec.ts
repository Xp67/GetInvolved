import { expect, test } from '@playwright/test';
import { json, login, mockBaseApi } from './mocks';

const storia = {
    intro: { titolo: 'Chi siamo', testo: 'Siamo un gruppo di amici.\n\nFacciamo feste.', immagine: null },
    tappe: [
        { id: 1, anno: 2021, data: null, titolo: 'Nasce il nome', testo: 'Un bus, un horror.', immagine: null, tipo: 'brand', luogo: '' },
        { id: 2, anno: 2023, data: '2023-10-31', titolo: 'Halloween 2023', testo: 'La prima festa.', immagine: null, tipo: 'evento', luogo: 'Torino' },
    ],
};

test.describe('menu del sito', () => {
    test('4 voci, voce attiva con aria-current, pagine separate', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/chi-siamo/', (r) => json(r, 200, storia));
        await page.goto('/');
        const menu = page.getByRole('navigation', { name: 'Sezioni del sito' });
        await expect(menu).toHaveCount(1);
        await expect(menu.getByRole('link')).toHaveText(['Evento', 'Biglietti', 'Giochi', 'Chi siamo']);
        await expect(menu.getByRole('link', { name: 'Evento' })).toHaveAttribute('aria-current', 'page');
        // il menu sta sotto l'apertura (anche sul telefono, niente barra in basso)...
        const h1 = await page.getByRole('heading', { level: 1 }).boundingBox();
        const box = await menu.boundingBox();
        expect(box!.y).toBeGreaterThan(h1!.y + h1!.height - 1);
        expect(box!.y + box!.height).toBeLessThan(page.viewportSize()!.height);
        // ...e scorrendo resta fermo in cima (finestra bassa: la pagina di prova è corta)
        await expect(menu).toHaveCSS('position', 'sticky');
        const vp = page.viewportSize()!;
        await page.setViewportSize({ width: vp.width, height: 420 });
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expect.poll(async () => (await menu.boundingBox())!.y).toBeLessThan(1);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.setViewportSize(vp);
        // in alto non c'è il nome del sito: solo l'accesso
        await expect(page.getByRole('banner').filter({ hasText: 'Accedi' }).getByRole('link')).toHaveText(['Accedi']);
        const voce = await menu.getByRole('link', { name: 'Biglietti' }).boundingBox();
        expect(voce!.height).toBeGreaterThanOrEqual(44);

        await menu.getByRole('link', { name: 'Biglietti' }).click();
        await expect(page).toHaveURL(/\/biglietti$/);
        await expect(menu.getByRole('link', { name: 'Biglietti' })).toHaveAttribute('aria-current', 'page');
        await expect(menu.getByRole('link', { name: 'Evento' })).not.toHaveAttribute('aria-current', 'page');

        await menu.getByRole('link', { name: 'Chi siamo' }).click();
        await expect(page).toHaveURL(/\/chi-siamo$/);
        await expect(page.getByRole('heading', { level: 1, name: 'Chi siamo' })).toBeVisible();

        await menu.getByRole('link', { name: 'Giochi' }).click();
        await expect(page).toHaveURL(/\/giochi$/);
        await expect(page.getByRole('heading', { level: 1, name: 'Giochi' })).toBeVisible();
    });

    test('account da sloggato: Accedi', async ({ page }) => {
        await mockBaseApi(page);
        await page.goto('/');
        await expect(page.getByRole('banner').getByRole('link', { name: 'Accedi' })).toBeVisible();
    });

    test('account da staff: Il mio profilo e Pannello staff', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        await page.route('**/api/user/profile/', (r) => json(r, 200, {
            username: 'anna', email: 'a@example.com', first_name: 'Anna', last_name: 'B', onboarding_completed: true, is_staff_member: true,
        }));
        await page.setViewportSize({ width: 820, height: 1180 });
        await page.goto('/');
        await page.getByRole('button', { name: 'Account' }).click();
        await expect(page.getByRole('link', { name: 'Il mio profilo' })).toHaveAttribute('href', '/profile');
        await expect(page.getByRole('link', { name: 'Pannello staff' })).toHaveAttribute('href', /\/gestione\/?$/);
    });
});

test.describe('Chi siamo', () => {
    test('linea del tempo dall’API, in ordine, con i due tipi', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/chi-siamo/', (r) => json(r, 200, storia));
        await page.goto('/chi-siamo');
        await expect(page.getByText('Siamo un gruppo di amici.')).toBeVisible();
        await expect(page.getByRole('heading', { level: 3 })).toHaveText(['2021', '2023']);
        await expect(page.locator('.storia-tappa--brand')).toContainText('Nasce il nome');
        await expect(page.locator('.storia-tappa--evento')).toContainText('31 ottobre 2023, Torino');
    });

    test('vuota, 404 ed errore', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/chi-siamo/', (r) => json(r, 200, { intro: { titolo: '', testo: '', immagine: null }, tappe: [] }));
        await page.goto('/chi-siamo');
        await expect(page.getByText('La nostra storia arriva presto.')).toBeVisible();

        await page.unroute('**/api/chi-siamo/');
        await page.route('**/api/chi-siamo/', (r) => json(r, 404, { detail: 'Non trovato.' }));
        await page.reload();
        await expect(page.getByText('Questa pagina non è ancora pronta. Torna presto.')).toBeVisible();

        await page.unroute('**/api/chi-siamo/');
        let calls = 0;
        await page.route('**/api/chi-siamo/', (r) => { calls++; return calls === 1 ? json(r, 500, {}) : json(r, 200, storia); });
        await page.reload();
        await expect(page.getByRole('alert')).toContainText('Non riusciamo a caricare la nostra storia');
        await page.getByRole('button', { name: 'Riprova' }).click();
        await expect(page.getByText('Nasce il nome')).toBeVisible();
    });
});
