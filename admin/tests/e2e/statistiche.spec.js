// Sezione "Statistiche", headless con API simulate: con i numeri di GA4 (telefono, tablet,
// desktop), senza (GA4 in preparazione) e il permesso che la nasconde.
// Gli screenshot finiscono in test-results/statistiche/.
import { test, expect } from '@playwright/test';

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

const ADMIN = {
    id: 9, username: 'marta', email: 'marta@esempio.it', first_name: 'Marta', last_name: 'Ferri',
    is_super_admin: true, is_staff_member: true, all_permissions: [],
};
const EVENTO = { id: 3, title: 'Notte delle Zucche 2027', status: 'PUBLISHED', date: '2027-10-31' };

const iso = (giorniFa) => {
    const d = new Date();
    d.setDate(d.getDate() - giorniFa);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const DASHBOARD = {
    available: true,
    measurement_id: 'G-PROVA',
    summary_7d: { users: 412, sessions: 530, page_views: 1290, events: 4000, days: 7 },
    summary_30d: { users: 1630, sessions: 2100, page_views: 5200, events: 15000, days: 30 },
    top_pages: [
        { path: '/', title: 'Bus Thorror', views: 620, users: 380 },
        { path: '/biglietti', title: 'Biglietti', views: 340, users: 250 },
        { path: '/giochi/zucco', title: 'Zucco', views: 180, users: 90 },
    ],
    traffic_sources: [
        { channel: 'Organic Social', sessions: 290, users: 240 },
        { channel: 'Direct', sessions: 160, users: 120 },
        { channel: 'Organic Search', sessions: 80, users: 70 },
    ],
    by_day: Array.from({ length: 30 }, (_, i) => ({ date: iso(29 - i), views: 80 + ((i * 37) % 120), users: 30 + ((i * 17) % 50) }))
        .filter((_, i) => i % 9 !== 4),
    realtime_active_users: 7,
};

const STATS = {
    event: { legal_capacity: 300 },
    totals: { sold: 184, orders_paid: 120, net_cents: 276000, checked_in: 0, not_checked_in: 184 },
    categories: [], payment_issues: [],
};
const GIOCHI = [
    { id: 1, evento: 3, slug: 'zucco', nome: 'Zucco', attivo: true, modalita_classifica: 'migliore', partite_valide: 310, giocatori: 96, nel_catalogo: true, sul_sito: 'giocabile' },
    { id: 2, evento: 3, slug: 'escape', nome: 'Escape room', attivo: true, modalita_classifica: 'migliore', partite_valide: 45, giocatori: 31, nel_catalogo: true, sul_sito: 'giocabile' },
];

async function setup(page, { user = ADMIN, dashboard = DASHBOARD } = {}) {
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/user/profile/') return json(user);
        if (url.pathname === '/api/vetrina/') return json({ event: EVENTO, theme: null, preview: false });
        if (url.pathname === '/api/event/') return json([EVENTO]);
        if (url.pathname === '/api/elefix/analytics/') return json(dashboard);
        if (url.pathname.endsWith('/organizer/events/3/stats/')) return json(STATS);
        if (url.pathname === '/api/giochi/gestione/eventi/3/giochi/') return json(GIOCHI);
        return json([]);
    });
}

const SIZES = [
    { name: 'telefono', width: 390, height: 844 },
    { name: 'tablet', width: 820, height: 1180 },
    { name: 'desktop', width: 1440, height: 900 },
];

for (const s of SIZES) {
    test(`statistiche con i numeri, ${s.name}`, async ({ page }) => {
        await page.setViewportSize({ width: s.width, height: s.height });
        await setup(page);
        await page.goto('/gestione/dashboard?section=statistiche');
        const visite = page.getByTestId('statistiche-visite');
        await expect(visite.getByText('412', { exact: true })).toBeVisible();
        await expect(visite.getByText('Diretto (indirizzo o QR)')).toBeVisible();
        await expect(page.getByTestId('statistiche-festa').getByText('184', { exact: true })).toBeVisible();
        await expect(page.getByTestId('statistiche-festa').getByText('Escape room')).toBeVisible();
        await page.getByRole('button', { name: '30 giorni' }).click();
        await expect(visite.getByText(/^1\.?630$/)).toBeVisible();
        // niente scroll orizzontale
        const largo = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(largo).toBeLessThanOrEqual(0);
        await page.waitForTimeout(200);
        await page.screenshot({ path: `test-results/statistiche/${s.name}.png`, fullPage: true });
    });
}

test('GA4 non pronto: spiegazione, niente errore', async ({ page }) => {
    await setup(page, { dashboard: { available: false, reason: 'ga4_setup_pending', ga4_setup_status: 'pending' } });
    await page.goto('/gestione/dashboard?section=statistiche');
    const avviso = page.getByTestId('statistiche-avviso');
    await expect(avviso.getByText('Statistiche in preparazione')).toBeVisible();
    await expect(avviso.getByText(/banner del consenso di ELEFIX/)).toBeVisible();
    await expect(page.getByRole('button', { name: '7 giorni' })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/statistiche/non-disponibile.png', fullPage: true });
});

test('senza site.stats_view la voce non c\'è', async ({ page }) => {
    await setup(page, { user: { ...ADMIN, is_super_admin: false, all_permissions: ['tickets.scan'] } });
    await page.goto('/gestione/dashboard');
    await expect(page.getByRole('navigation', { name: 'Pannello' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Statistiche' })).toHaveCount(0);
});
