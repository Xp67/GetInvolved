// Sezione "Chi siamo" headless con API simulate: intro, linea del tempo (tabella
// su desktop, schede sul telefono), dialog della tappa, conferma di eliminazione.
// Gli screenshot finiscono in test-results/chisiamo/.
import { test, expect } from '@playwright/test';

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

const ADMIN = {
    id: 9, username: 'marta', email: 'marta@esempio.it', first_name: 'Marta', last_name: 'Ferri',
    is_super_admin: true, is_staff_member: true, all_permissions: [],
    organizer_profile: { admin_onboarding_completed: true },
};
const EVENTO = { id: 3, title: 'Halloween 2027', status: 'PUBLISHED', date: '2027-10-31' };
const base = { testo: '', immagine: null, luogo: '', ordine: 0, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' };
const TAPPE = [
    { ...base, id: 3, anno: 2024, data: '2024-10-31', titolo: 'Halloween sul bus', tipo: 'evento', luogo: 'Torino, piazza Vittorio', pubblicata: true },
    { ...base, id: 1, anno: 2019, data: null, titolo: 'Cinque amici e un bus a noleggio', tipo: 'evento', pubblicata: true },
    { ...base, id: 2, anno: 2022, data: null, titolo: 'Nasce Bus Horror: nuovo nome e logo', tipo: 'brand', pubblicata: true },
    { ...base, id: 4, anno: 2025, data: '2025-10-31', titolo: 'Halloween 2025 (bozza)', tipo: 'evento', luogo: 'Ex Manifattura', pubblicata: false },
];

async function setup(page) {
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/user/profile/') return json(ADMIN);
        if (url.pathname === '/api/event/public/' || url.pathname === '/api/event/') return json([EVENTO]);
        if (url.pathname === '/api/chi-siamo/intro/') return json({
            titolo: 'Da un bus a una festa', testo: 'Abbiamo iniziato nel 2019 con un bus a noleggio e una playlist.', immagine: null, updated_at: null,
        });
        if (url.pathname === '/api/chi-siamo/tappe/') return json(TAPPE);
        return json([]);
    });
}

for (const s of [{ name: 'telefono', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]) {
    test(`chi siamo ${s.name}`, async ({ page }) => {
        await page.setViewportSize({ width: s.width, height: s.height });
        await setup(page);
        await page.goto('/gestione/dashboard?section=chisiamo');
        await expect(page.getByRole('heading', { name: 'Chi siamo' })).toBeVisible();
        // ordine cronologico anche se il server le manda alla rinfusa
        const rows = page.locator('[data-testid^="chisiamo-tappa-"]');
        await expect(rows).toHaveCount(4);
        await expect(rows.first()).toContainText('Cinque amici');
        await expect(page.getByRole('link', { name: 'Anteprima del sito' })).toHaveAttribute('href', /\/chi-siamo$/);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/chisiamo/${s.name}.png`, fullPage: true });

        await page.getByRole('button', { name: 'Modifica' }).nth(2).click();
        await expect(page.getByRole('dialog')).toContainText('Modifica la tappa');
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/chisiamo/${s.name}-tappa.png` });
        await page.getByRole('button', { name: 'Annulla' }).click();

        await page.getByRole('button', { name: 'Elimina la tappa Halloween sul bus' }).click();
        await expect(page.getByRole('dialog')).toContainText('Non si può annullare');
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/chisiamo/${s.name}-elimina.png` });
    });
}
