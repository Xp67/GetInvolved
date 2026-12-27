// Allestimento: campioni dei font (titoli e testo) e anteprima in popup.
// Headless, API simulate. Screenshot in test-results/vetrina-font/.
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
const EVENTO = { id: 3, title: 'Halloween 2027', status: 'PUBLISHED', date: '2027-10-31', is_showcase: false, can_showcase: true, theme_updated_at: null };
const FONTS = [
    ['sistema', 'Sistema (leggibile, predefinito)'], ['roboto', 'Roboto'], ['serif', 'Serif classico'],
    ['creepster', 'Creepster (horror)'], ['nosifer', 'Nosifer (horror, sangue)'], ['butcherman', 'Butcherman (horror, graffiato)'],
    ['metal-mania', 'Metal Mania (metal)'], ['unifraktur', 'UnifrakturMaguntia (gotico)'], ['bebas-neue', 'Bebas Neue (condensato, maiuscolo)'],
    ['oswald', 'Oswald (condensato)'], ['anton', 'Anton (condensato, pesante)'], ['abril-fatface', 'Abril Fatface (retrò)'],
    ['playfair', 'Playfair Display (elegante)'], ['permanent-marker', 'Permanent Marker (scritto a mano)'], ['special-elite', 'Special Elite (macchina da scrivere)'],
].map(([value, label]) => ({ value, label }));
const BODY_FONTS = [
    ['archivo', 'Archivo (predefinito)'], ['inter', 'Inter'], ['work-sans', 'Work Sans'], ['ibm-plex-sans', 'IBM Plex Sans'],
    ['merriweather-sans', 'Merriweather Sans'], ['lora', 'Lora (serif)'],
].map(([value, label]) => ({ value, label }));
const TEMA = {
    event_id: 3, event_title: 'Halloween 2027', event_status: 'PUBLISHED',
    background_color: '#120A06', surface_color: '#22140C', text_color: '#F7EBDD', primary_color: '#FF6A00', accent_color: '#C9A227',
    heading_font: 'creepster', body_font: 'archivo', background_image: null, og_image: null, hero_image: null, poster_image: null, logo: null, updated_at: null,
};

async function setup(page, patches = []) {
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await page.route('**/api/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/user/profile/') return json(ADMIN);
        if (url.pathname === '/api/vetrina/impostazioni/') return json({
            showcase_event: null, showcase_event_details: null, updated_at: null, updated_by_name: null,
            events: [EVENTO], fonts: FONTS, body_fonts: BODY_FONTS,
        });
        if (url.pathname === '/api/vetrina/eventi/3/tema/') {
            if (req.method() === 'PATCH') { patches.push(req.postData() || ''); return json({ ...TEMA, heading_font: 'nosifer', body_font: 'lora' }); }
            return json(TEMA);
        }
        return json([]);
    });
}

async function apriEditor(page) {
    await page.goto('/gestione/dashboard?section=vetrina');
    await page.getByRole('button', { name: 'Allestimento' }).first().click();
    await expect(page.getByRole('dialog')).toContainText('Allestimento di "Halloween 2027"');
    await expect(page.getByRole('radiogroup', { name: 'Font dei titoli' }).getByRole('radio')).toHaveCount(15);
    await expect(page.getByRole('radiogroup', { name: 'Font del testo' }).getByRole('radio')).toHaveCount(6);
}

for (const s of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'telefono', width: 390, height: 844 }]) {
    test(`campioni dei font ${s.name}`, async ({ page }) => {
        await page.setViewportSize({ width: s.width, height: s.height });
        const patches = [];
        await setup(page, patches);
        await apriEditor(page);
        const titoli = page.getByRole('radiogroup', { name: 'Font dei titoli' });
        await expect(titoli.getByRole('radio', { name: /Creepster/ })).toHaveAttribute('aria-checked', 'true');
        await titoli.getByRole('radio', { name: /Nosifer/ }).click();
        await page.getByRole('radiogroup', { name: 'Font del testo' }).getByRole('radio', { name: /Lora/ }).click();
        // l'anteprima dell'editor si aggiorna subito
        await expect(page.getByTestId('theme-preview-title')).toHaveCSS('font-family', /Nosifer/);
        await expect(page.getByTestId('theme-preview')).toHaveCSS('font-family', /Lora Variable/);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.fonts.check('16px UnifrakturMaguntia') && document.fonts.check('16px "Work Sans Variable"'))).toBe(true);
        await page.waitForTimeout(400);
        await page.getByRole('dialog').screenshot({ path: `test-results/vetrina-font/editor-${s.name}.png` });
        if (s.name === 'desktop') {
            await page.getByRole('button', { name: 'Salva', exact: true }).click();
            await expect.poll(() => patches.length).toBe(1);
            expect(patches[0]).toContain('name="body_font"\r\n\r\nlora');
            expect(patches[0]).toContain('name="heading_font"\r\n\r\nnosifer');
        }
    });
}

test('anteprima in popup: misura scelta, centrata, stessa finestra riusata', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await setup(page);
    await page.goto('/gestione/dashboard?section=vetrina');
    await page.getByRole('button', { name: 'Anteprima' }).first().click();
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('menuitem', { name: /Telefono/ }).click()]);
    await popup.waitForLoadState();
    expect(popup.url()).toMatch(/\/\?anteprima=3$/);
    expect(await popup.evaluate(() => window.name)).toBe('gi-anteprima');
    const size = await popup.evaluate(() => [window.innerWidth, window.innerHeight]);
    expect(size[0]).toBe(390);
    // stessa finestra per la seconda anteprima (nessun nuovo popup)
    let nuovi = 0;
    page.on('popup', () => { nuovi += 1; });
    await page.getByRole('button', { name: 'Anteprima' }).first().click();
    await page.getByRole('menuitem', { name: /Tablet/ }).click();
    await page.waitForTimeout(500);
    expect(nuovi).toBe(0);
    expect(popup.isClosed()).toBe(false);
});

test('popup bloccato: avviso con il link per la scheda', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(() => { window.open = () => null; });
    await setup(page);
    await page.goto('/gestione/dashboard?section=vetrina');
    await page.getByRole('button', { name: 'Anteprima' }).first().click();
    await page.getByRole('menuitem', { name: /Desktop/ }).click();
    const avviso = page.getByRole('alert').filter({ hasText: 'ha bloccato' });
    await expect(avviso).toBeVisible();
    await expect(avviso.getByRole('link', { name: 'Aprila in una scheda' })).toHaveAttribute('href', /\/\?anteprima=3$/);
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/vetrina-font/popup-bloccato.png' });
});
