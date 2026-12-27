// Guscio del pannello, headless con API simulate: barra laterale (desktop), rail
// (tablet), barra in basso + "Altro" (telefono), area solo staff, rimandi al sito.
// Gli screenshot finiscono in test-results/guscio/.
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
const CLIENTE = { ...ADMIN, is_super_admin: false, is_staff_member: false, first_name: 'Carlo' };
const EVENTO = { id: 3, title: 'Notte delle Zucche 2027', status: 'PUBLISHED', date: '2027-10-31' };

async function setup(page, user = ADMIN) {
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/user/profile/') return json(user);
        if (url.pathname === '/api/event/public/') return json([EVENTO]);
        if (url.pathname === '/api/event/') return json([EVENTO, { ...EVENTO, id: 4, title: 'Capodanno', status: 'DRAFT' }]);
        return json([]);
    });
}

const SIZES = [
    { name: 'telefono', width: 390, height: 844 },
    { name: 'tablet', width: 820, height: 1180 },
    { name: 'desktop', width: 1440, height: 900 },
];

for (const s of SIZES) {
    test(`navigazione ${s.name}`, async ({ page }) => {
        await page.setViewportSize({ width: s.width, height: s.height });
        await setup(page);
        await page.goto('/gestione/dashboard');
        const nav = page.getByRole('navigation', { name: 'Pannello' });
        await expect(nav).toBeVisible();
        if (s.name === 'desktop') {
            await expect(nav.getByText('Notte delle Zucche 2027')).toBeVisible();
            await expect(nav.getByText('Vai al sito')).toBeVisible();
            const box = await nav.boundingBox();
            expect(Math.round(box.width)).toBe(240);
        } else if (s.name === 'tablet') {
            const box = await nav.boundingBox();
            expect(Math.round(box.width)).toBe(72);
            await nav.getByRole('button', { name: 'Ordini e rimborsi' }).hover();
            await expect(page.getByRole('tooltip', { name: 'Ordini e rimborsi' })).toBeVisible();
        } else {
            await expect(nav.getByRole('button')).toHaveCount(5);
            await expect(page.getByRole('banner').getByText('Notte delle Zucche 2027')).toBeVisible();
        }
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/guscio/${s.name}.png` });

        if (s.name === 'telefono') {
            await nav.getByRole('button', { name: 'Altro' }).click();
            await expect(page.getByRole('button', { name: 'Esci' })).toBeVisible();
            await page.waitForTimeout(300);
            await page.screenshot({ path: `test-results/guscio/telefono-altro.png` });
            await page.getByRole('button', { name: 'Utenti' }).click();
            await expect(page).toHaveURL(/section=utenti/);
        }
    });
}

test('cliente senza ruoli: area per lo staff', async ({ page }) => {
    await setup(page, CLIENTE);
    await page.goto('/gestione/dashboard');
    await expect(page.getByRole('heading', { name: 'Questa area è per lo staff' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Vai al tuo profilo' })).toHaveAttribute('href', '/profile');
    await page.screenshot({ path: 'test-results/guscio/solo-staff.png' });
});

test('senza sessione si va al login del sito', async ({ page }) => {
    await page.route('**/login?**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>login sito</p>' }));
    await page.goto('/gestione/');
    await page.waitForURL(/\/login\?next=/);
    expect(new URL(page.url()).searchParams.get('next')).toBe('/gestione/');
});
