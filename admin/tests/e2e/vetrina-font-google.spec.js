// Allestimento: font da Google Fonts e da un indirizzo (schede del selettore).
// Headless, API simulate, nessuna richiesta vera a Google: le anteprime di
// fonts.googleapis.com sono intercettate. Screenshot in test-results/vetrina-font/.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const WOFF2 = fs.readFileSync(path.join(dir, '..', '..', 'node_modules', '@fontsource', 'creepster', 'files', 'creepster-latin-400-normal.woff2'));

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

const ADMIN = {
    id: 9, username: 'marta', email: 'marta@esempio.it', first_name: 'Marta', last_name: 'Ferri',
    is_super_admin: true, is_staff_member: true, all_permissions: [],
    organizer_profile: { admin_onboarding_completed: true },
};
const EVENTO = { id: 3, title: 'Notte delle Streghe', status: 'PUBLISHED', date: '2027-10-31', is_showcase: false, can_showcase: true, theme_updated_at: null };
const FONTS = [['sistema', 'Sistema'], ['creepster', 'Creepster (horror)'], ['nosifer', 'Nosifer']].map(([value, label]) => ({ value, label }));
const BODY_FONTS = [['archivo', 'Archivo (predefinito)'], ['lora', 'Lora (serif)']].map(([value, label]) => ({ value, label }));
const TEMA = {
    event_id: 3, event_title: 'Notte delle Streghe', event_status: 'PUBLISHED',
    background_color: '#120A06', surface_color: '#22140C', text_color: '#F7EBDD', primary_color: '#FF6A00', accent_color: '#C9A227',
    heading_font: 'creepster', body_font: 'archivo', heading_font_custom: null, body_font_custom: null,
    heading_font_custom_info: null, body_font_custom_info: null,
    background_image: null, og_image: null, hero_image: null, poster_image: null, logo: null, updated_at: null,
};
const CATALOGO = [
    { family: 'Rubik Glitch', category: 'display', weights: [400], italic: false, wght: null, popularity: 10, license: 'Open source (Google Fonts: SIL OFL 1.1 o Apache 2.0)' },
    { family: 'Eater', category: 'display', weights: [400], italic: false, wght: null, popularity: 20, license: 'Open source (Google Fonts: SIL OFL 1.1 o Apache 2.0)' },
    { family: 'Lora', category: 'serif', weights: [400, 700], italic: true, wght: [400, 700], popularity: 5, license: 'Open source (Google Fonts: SIL OFL 1.1 o Apache 2.0)' },
];

function summary(id, family, source, kind, extra = {}) {
    const name = `${family} GI00${id}`;
    return {
        id, family, source, kind, category: 'display', license: source === 'google' ? CATALOGO[0].license : '',
        source_url: source === 'google' ? `https://fonts.googleapis.com/css2?family=${family}` : 'https://cdn.esempio.it/strega.woff2',
        size: 24000,
        descriptor: {
            family: `"${name}", Impact, system-ui, sans-serif`, name, label: family,
            files: [{ url: `/media/vetrina/font/${id}/00-latin-400-normal.woff2`, weight: '400', style: 'normal', format: 'woff2', unicode_range: '', preload: true }],
        },
        ...extra,
    };
}

async function setup(page, log) {
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    // nessuna richiesta vera fuori: anteprime di Google intercettate
    await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => {
        log.google.push(route.request().url());
        return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    });
    await page.route('**/media/vetrina/font/**', (route) => route.fulfill({ status: 200, contentType: 'font/woff2', body: WOFF2 }));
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
            if (req.method() === 'PATCH') { log.patches.push(req.postData() || ''); return json(TEMA); }
            return json(TEMA);
        }
        if (url.pathname === '/api/vetrina/font/google/') {
            if (req.method() === 'POST') {
                const body = JSON.parse(req.postData() || '{}');
                log.downloads.push(body);
                return json({ font: summary(41, body.family, 'google', body.kind) }, 201);
            }
            const q = (url.searchParams.get('q') || '').toLowerCase();
            const cat = url.searchParams.get('categoria') || '';
            log.searches.push({ q, cat });
            const risultati = CATALOGO.filter((f) => f.family.toLowerCase().includes(q) && (!cat || f.category === cat));
            return json({ risultati, totale: risultati.length, pagina: 1, pagine: 1, per_pagina: 12, fonte: 'metadata', categorie: [] });
        }
        if (url.pathname === '/api/vetrina/font/indirizzo/') {
            const body = JSON.parse(req.postData() || '{}');
            log.urls.push(body);
            if (body.url.includes('interno')) return json({ detail: 'Indirizzo non ammesso: punta a una rete interna.', code: 'rete_interna' }, 400);
            return json({ font: summary(42, body.family || 'Strega', 'indirizzo', body.kind) }, 201);
        }
        return json([]);
    });
}

async function apriEditor(page) {
    await page.goto('/gestione/dashboard?section=vetrina');
    await page.getByRole('button', { name: 'Allestimento' }).first().click();
    await expect(page.getByRole('dialog')).toContainText('Allestimento di "Notte delle Streghe"');
}

for (const s of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'tablet', width: 820, height: 1180 }, { name: 'telefono', width: 390, height: 844 }]) {
    test(`Google Fonts e indirizzo ${s.name}`, async ({ page }) => {
        await page.setViewportSize({ width: s.width, height: s.height });
        const log = { patches: [], downloads: [], searches: [], urls: [], google: [] };
        await setup(page, log);
        await apriEditor(page);
        const dialog = page.getByRole('dialog');
        await expect(page.getByTestId('vetrina-font-titoli-scelto')).toContainText('Creepster (horror) · Consigliati');

        // Google Fonts per i titoli: ricerca, categoria, anteprima col titolo dell'evento
        await dialog.getByRole('tab', { name: 'Google Fonts' }).first().click();
        const lista = page.getByTestId('google-fonts-heading');
        await expect(lista.getByRole('button', { name: 'Usa Rubik Glitch' })).toBeVisible();
        await expect(lista.getByRole('button', { name: 'Usa Rubik Glitch' })).toContainText('Notte delle Streghe');
        expect(log.searches[0]).toEqual({ q: '', cat: 'display' });
        expect(log.google.some((u) => u.includes('family=Rubik+Glitch:wght@400') && u.includes('text='))).toBe(true);
        await dialog.getByRole('textbox', { name: 'Cerca in Google Fonts' }).fill('eat');
        await expect(lista.getByRole('button')).toHaveCount(1);
        await expect(lista.getByRole('button', { name: 'Usa Eater' })).toBeVisible();
        await dialog.getByRole('textbox', { name: 'Cerca in Google Fonts' }).fill('');
        await expect(lista.getByRole('button')).toHaveCount(2);
        await lista.getByRole('button', { name: 'Usa Rubik Glitch' }).click();
        await expect(page.getByTestId('vetrina-font-titoli-scelto')).toContainText('Rubik Glitch · Google Fonts');
        await expect(page.getByTestId('vetrina-font-titoli-scelto')).toContainText('OFL');
        expect(log.downloads).toEqual([{ family: 'Rubik Glitch', kind: 'heading' }]);
        // l'anteprima usa il file scaricato nei media
        await expect(page.getByTestId('theme-preview-title')).toHaveCSS('font-family', /Rubik Glitch GI0041/);
        await page.evaluate(() => document.fonts.load('20px "Rubik Glitch GI0041"'));
        expect(await page.evaluate(() => document.fonts.check('20px "Rubik Glitch GI0041"'))).toBe(true);

        // Da indirizzo per il testo: http rifiutato subito, rete interna dal server, poi uno buono
        const testo = page.locator('[aria-label="Fonte del font del testo"]');
        await testo.getByRole('tab', { name: 'Da indirizzo' }).click();
        const campo = dialog.getByRole('textbox', { name: 'Indirizzo del font o del CSS' });
        await expect(dialog.getByText('Usa solo font di cui hai la licenza.')).toBeVisible();
        await campo.fill('http://cdn.esempio.it/strega.woff2');
        await dialog.locator('form').getByRole('button', { name: 'Carica' }).click();
        await expect(dialog.getByText('Serve un indirizzo https://.')).toBeVisible();
        expect(log.urls).toHaveLength(0);
        await campo.fill('https://interno.esempio.it/x.woff2');
        await dialog.locator('form').getByRole('button', { name: 'Carica' }).click();
        await expect(dialog.getByText('Indirizzo non ammesso: punta a una rete interna.')).toBeVisible();
        await campo.fill('https://cdn.esempio.it/strega.woff2');
        await dialog.locator('form').getByRole('button', { name: 'Carica' }).click();
        await expect(page.getByTestId('vetrina-font-testo-scelto')).toContainText('Strega · Da indirizzo');
        expect(log.urls[1]).toEqual({ url: 'https://cdn.esempio.it/strega.woff2', kind: 'body' });

        await page.waitForTimeout(300);
        await dialog.screenshot({ path: `test-results/vetrina-font/google-${s.name}.png` });

        await dialog.getByRole('button', { name: 'Salva', exact: true }).click();
        await expect.poll(() => log.patches.length).toBe(1);
        expect(log.patches[0]).toContain('name="heading_font_custom"\r\n\r\n41');
        expect(log.patches[0]).toContain('name="body_font_custom"\r\n\r\n42');
        expect(log.patches[0]).toContain('name="heading_font"\r\n\r\ncreepster');
    });
}

test('tornare a un font consigliato toglie quello scaricato', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const log = { patches: [], downloads: [], searches: [], urls: [], google: [] };
    await setup(page, log);
    await page.route('**/api/vetrina/eventi/3/tema/', (route) => {
        if (route.request().method() === 'PATCH') { log.patches.push(route.request().postData() || ''); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
            ...TEMA, heading_font_custom: 41, heading_font_custom_info: summary(41, 'Rubik Glitch', 'google', 'heading'),
        }) });
    });
    await apriEditor(page);
    await expect(page.getByTestId('vetrina-font-titoli-scelto')).toContainText('Rubik Glitch · Google Fonts');
    // si apre sulla scheda della fonte del font scelto
    await expect(page.getByRole('tab', { name: 'Google Fonts', selected: true }).first()).toBeVisible();
    await page.getByRole('tab', { name: 'Consigliati' }).first().click();
    await page.getByRole('radiogroup', { name: 'Font dei titoli' }).getByRole('radio', { name: /Nosifer/ }).click();
    await expect(page.getByTestId('vetrina-font-titoli-scelto')).toContainText('Nosifer · Consigliati');
    await page.getByRole('button', { name: 'Salva', exact: true }).click();
    await expect.poll(() => log.patches.length).toBe(1);
    expect(log.patches[0]).toContain('name="heading_font_custom"\r\n\r\n\r\n');
    expect(log.patches[0]).toContain('name="heading_font"\r\n\r\nnosifer');
});
