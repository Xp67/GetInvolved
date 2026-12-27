import { expect, test, type Page } from '@playwright/test';
import { EVENT_ID, eventPublic, json, login, mockBaseApi } from './mocks';

const VETRINA = /\/api\/vetrina\/(\?.*)?$/;

const theme = {
    background_color: '#0B0B0B', surface_color: '#1A1A1A', text_color: '#F5F5F5',
    primary_color: '#FF6600', on_primary_color: '#000000', accent_color: '#7A00CC', on_accent_color: '#FFFFFF',
    heading_font: 'creepster', background_image: null, hero_image: null, poster_image: null, logo: null, og_image: null,
};

async function mockShowcase(page: Page, body: unknown, status = 200) {
    const urls: string[] = [];
    await page.route(VETRINA, (r) => { urls.push(r.request().url()); return json(r, status, body); });
    return urls;
}

test.describe('Evento: evento in vetrina', () => {
    test('mostra l’evento con il suo tema e porta a Biglietti', async ({ page }) => {
        await mockBaseApi(page);
        await mockShowcase(page, { event: { ...eventPublic, status: 'PUBLISHED' }, theme, preview: false });
        await page.goto('/');
        await expect(page.getByRole('heading', { level: 1, name: 'Halloween 2027' })).toBeVisible();
        await expect(page.locator('.gi-apertura__contesto')).toContainText('Sabato 30 ottobre 2027');
        const vetrina = page.getByTestId('vetrina');
        await expect(vetrina).toHaveCSS('background-color', 'rgb(11, 11, 11)');
        await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /Creepster/);
        // il biglietto riassume la fascia in vendita; niente modulo d'acquisto qui
        const stub = page.locator('#biglietti');
        await expect(stub).toContainText('Early bird');
        await expect(stub).toContainText('15,00');
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveCount(0);
        const cta = page.getByRole('link', { name: 'Compra il biglietto' }).filter({ visible: true }).first();
        await expect(cta).toHaveCSS('background-color', 'rgb(255, 102, 0)');
        await cta.click();
        await expect(page).toHaveURL(/\/biglietti$/);
        await expect(page.getByRole('heading', { level: 1, name: 'Biglietti' })).toBeVisible();
        await expect(page.getByText('Early bird')).toBeVisible();
    });

    test('link del PR sulla home: codice salvato e precompilato su Biglietti', async ({ page }) => {
        await mockBaseApi(page);
        await mockShowcase(page, { event: { ...eventPublic, status: 'PUBLISHED' }, theme, preview: false });
        await page.goto('/?pr=mario10');
        await expect(page).toHaveURL(/\/$/);
        await page.getByRole('link', { name: 'Compra il biglietto' }).filter({ visible: true }).first().click();
        await expect(page.getByLabel('Codice PR (facoltativo)')).toHaveValue('MARIO10');
    });

    test('nessun evento in vetrina: pagina neutra, anche su Biglietti', async ({ page }) => {
        await mockBaseApi(page);
        await mockShowcase(page, { event: null, theme: null, preview: false });
        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'Il prossimo evento è in arrivo' })).toBeVisible();
        await page.goto('/biglietti');
        await expect(page.getByRole('heading', { name: 'Il prossimo evento è in arrivo' })).toBeVisible();
        await expect(page.getByText('Codice PR (facoltativo)')).toHaveCount(0);
    });

    test('vecchi link /event/:id: rimandano alla pagina Evento', async ({ page }) => {
        await mockBaseApi(page);
        await page.goto(`/event/${EVENT_ID}?pr=anna5`);
        await expect(page).toHaveURL(/\/$/);
        await expect(page.getByRole('heading', { level: 1, name: 'Halloween 2027' })).toBeVisible();
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gi_pr') || 'null'));
        expect(saved.code).toBe('ANNA5');
    });
});

test.describe('home: anteprima dell’allestimento', () => {
    test('admin: la richiesta porta ?anteprima= e la pagina lo dice', async ({ page }) => {
        await login(page);
        await mockBaseApi(page);
        const urls = await mockShowcase(page, {
            event: { ...eventPublic, id: 8, title: 'Capodanno 2028', status: 'DRAFT' }, theme, preview: true,
        });
        await page.goto('/?anteprima=8');
        await expect(page.getByRole('heading', { level: 1, name: 'Capodanno 2028' })).toBeVisible();
        await expect(page.getByRole('status')).toContainText("Anteprima dell'allestimento");
        await expect(page.getByText("Il blocco d'acquisto compare quando l'evento è pubblicato.")).toBeVisible();
        expect(urls.some((u) => u.includes('anteprima=8'))).toBe(true);
    });

    test('chi non è admin: anteprima riservata', async ({ page }) => {
        await mockBaseApi(page);
        await mockShowcase(page, { detail: 'Accedi.' }, 401);
        await page.goto('/?anteprima=8');
        await expect(page.getByRole('heading', { name: 'Anteprima riservata' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Accedi' }).last()).toHaveAttribute('href', '/login?redirect=%2F%3Fanteprima%3D8');
    });
});
