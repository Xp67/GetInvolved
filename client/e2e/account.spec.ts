import { expect, test, type Page } from '@playwright/test';
import { fakeJwt, json, mockBaseApi } from './mocks';

// Password dimenticata e link monouso (reset, primo accesso ELEFIX) con le API simulate.
const TOKEN = 'k'.repeat(43);

async function noHorizontalScroll(page: Page) {
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(sw).toBeLessThanOrEqual(cw);
}

test.describe('password dimenticata', () => {
    test('da Accedi al link per email: stessa risposta per tutti', async ({ page }) => {
        await mockBaseApi(page);
        const bodies: unknown[] = [];
        await page.route('**/api/auth/password-reset/', (r) => {
            bodies.push(r.request().postDataJSON());
            return json(r, 200, { detail: 'ok', minutes: 60 });
        });
        await page.goto('/login');
        await page.getByLabel('Email').fill('mario@example.com');
        const link = page.getByRole('link', { name: 'Password dimenticata?' });
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await link.click();
        await expect(page).toHaveURL(/\/password-dimenticata$/); // l'email non finisce nell'URL
        await expect(page.getByRole('heading', { level: 1, name: 'Password dimenticata?' })).toBeVisible();
        await expect(page.getByLabel('Email')).toHaveValue('mario@example.com');
        await noHorizontalScroll(page);
        await page.getByRole('button', { name: 'Mandami il link' }).click();
        await expect(page.getByRole('heading', { level: 1, name: 'Controlla la posta' })).toBeVisible();
        await expect(page.getByText('Se l\'email è di un account')).toBeVisible();
        expect(bodies).toEqual([{ email: 'mario@example.com' }]);
    });

    test('nuova password dal link: entra e va al profilo', async ({ page }) => {
        await mockBaseApi(page);
        let confirmed: unknown = null;
        await page.route('**/api/auth/account-link/', (r) => json(r, 200, { purpose: 'reset', email: 'mario@example.com' }));
        await page.route('**/api/auth/password-reset/confirm/', (r) => {
            const body = r.request().postDataJSON() as { password: string };
            if (body.password === 'password') return json(r, 400, { password: ['Questa password è troppo comune.'] });
            confirmed = body;
            const t = fakeJwt();
            return json(r, 200, { access: t, refresh: t });
        });
        await page.goto(`/reimposta-password?token=${TOKEN}`);
        await expect(page.getByRole('heading', { level: 1, name: 'Scegli una nuova password' })).toBeVisible();
        await expect(page.getByLabel('Email')).toHaveValue('mario@example.com');
        await noHorizontalScroll(page);

        await page.getByLabel('Nuova password').fill('password');
        await page.getByLabel('Ripeti la password').fill('password');
        await page.getByRole('button', { name: 'Salva la nuova password' }).click();
        await expect(page.getByText('Questa password è troppo comune.')).toBeVisible();

        await page.getByLabel('Nuova password').fill('Zucca-Nera-2027');
        await page.getByLabel('Ripeti la password').fill('Zucca-Nera-2027');
        await page.getByRole('button', { name: 'Salva la nuova password' }).click();
        await expect(page).toHaveURL(/\/profile$/);
        expect(confirmed).toEqual({ token: TOKEN, password: 'Zucca-Nera-2027' });
        expect(await page.evaluate(() => localStorage.getItem('access'))).toBeTruthy();
    });

    test('link scaduto: si chiede un nuovo link', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/auth/account-link/', (r) => json(r, 400, { code: 'expired', detail: 'Questo link è scaduto. Chiedine uno nuovo.' }));
        await page.goto(`/reimposta-password?token=${TOKEN}`);
        await expect(page.getByRole('heading', { level: 1, name: 'Questo link è scaduto' })).toBeVisible();
        await page.getByRole('link', { name: 'Chiedi un nuovo link' }).click();
        await expect(page).toHaveURL(/\/password-dimenticata$/);
    });
});

test.describe('primo accesso dal magic-link di ELEFIX', () => {
    test('/setup-account: password, poi il pannello', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/auth/account-link/', (r) => json(r, 200, { purpose: 'setup', email: 'owner@busthorror.com' }));
        await page.route('**/api/auth/setup-account/', (r) => {
            const t = fakeJwt();
            return json(r, 200, { access: t, refresh: t });
        });
        // il pannello è un'altra app: qui basta vedere che ci si arriva
        await page.route(/\/gestione\/$/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Pannello</h1>' }));
        await page.goto(`/setup-account?token=${TOKEN}`);
        await expect(page.getByRole('heading', { level: 1, name: 'Imposta la password' })).toBeVisible();
        await expect(page.getByLabel('Email')).toHaveValue('owner@busthorror.com');
        // tablet: una colonna centrata, niente scroll orizzontale
        const vp = page.viewportSize()!;
        await page.setViewportSize({ width: 820, height: 1180 });
        await noHorizontalScroll(page);
        await page.setViewportSize(vp);
        await page.getByLabel('Nuova password').fill('Zucca-Nera-2027');
        await page.getByLabel('Ripeti la password').fill('Zucca-Nera-2027');
        await page.getByRole('button', { name: 'Imposta la password ed entra' }).click();
        await expect(page).toHaveURL(/\/gestione\/$/);
        await expect(page.getByRole('heading', { name: 'Pannello' })).toBeVisible();
    });
});
