import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { eventPublic, json, mockBaseApi } from './mocks';

// Font dell'allestimento: titoli e testo in font diversi, caricati solo se servono.
// Screenshot in test-results/font/.

const theme = {
    background_color: '#120A06', surface_color: '#22140C', text_color: '#F7EBDD',
    primary_color: '#FF6A00', on_primary_color: '#000000', accent_color: '#C9A227', on_accent_color: '#000000',
    heading_font: 'nosifer', body_font: 'lora',
    background_image: null, hero_image: null, poster_image: null, logo: null, og_image: null,
};

test('titoli in Nosifer, testo in Lora: solo questi due file di font', async ({ page }, info) => {
    const fonts: string[] = [];
    page.on('request', (r) => { if (/\.woff2?(\?|$)/.test(r.url())) fonts.push(r.url().split('/').pop()!); });
    await mockBaseApi(page);
    await page.route(/\/api\/vetrina\/(\?.*)?$/, (r) => json(r, 200, {
        event: { ...eventPublic, status: 'PUBLISHED', description: 'La notte più paurosa dell’anno: è già qui. Città dei morti, musica e costumi, perché a Halloween si può.' },
        theme, preview: false,
    }));
    await page.goto('/');
    const h1 = page.getByRole('heading', { level: 1, name: 'Halloween 2027' });
    await expect(h1).toHaveCSS('font-family', /Nosifer/);
    await expect(page.getByTestId('vetrina')).toHaveCSS('font-family', /Lora Variable/);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px Nosifer') && document.fonts.check('16px "Lora Variable"'))).toBe(true);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/font/evento-${info.project.name}.png`, fullPage: info.project.name === 'desktop' });
    // niente altri font dell'allestimento (Archivo è del sito)
    const altri = fonts.filter((f) => !/^(nosifer|lora|archivo)-/.test(f));
    expect(altri, altri.join(', ')).toEqual([]);
    expect(fonts.some((f) => f.startsWith('nosifer-latin-'))).toBe(true);

    await page.goto('/biglietti');
    await expect(page.getByTestId('pagina-biglietti')).toHaveCSS('font-family', /Lora Variable/);
    await expect(page.getByRole('heading', { level: 1, name: 'Biglietti' })).toHaveCSS('font-family', /Nosifer/);
});

test('finestra dell’anteprima: si ricarica quando il pannello salva', async ({ page }) => {
    await mockBaseApi(page);
    let calls = 0;
    await page.route(/\/api\/vetrina\/(\?.*)?$/, (r) => { calls += 1; return json(r, 200, { event: { ...eventPublic, status: 'PUBLISHED' }, theme, preview: true }); });
    await page.addInitScript(() => { window.name = 'gi-anteprima'; });
    await page.goto('/?anteprima=3');
    await expect(page.getByRole('heading', { level: 1, name: 'Halloween 2027' })).toBeVisible();
    const prima = calls;
    // il pannello (stessa origine) manda il messaggio: qui un altro canale con lo stesso nome
    await Promise.all([
        page.waitForEvent('load'),
        page.evaluate(() => { const c = new BroadcastChannel('gi-anteprima'); c.postMessage({ type: 'ricarica' }); c.close(); }),
    ]);
    await expect(page.getByRole('heading', { level: 1, name: 'Halloween 2027' })).toBeVisible();
    expect(calls).toBeGreaterThan(prima);
});

test('font scaricati nei media (Google Fonts o indirizzo): file dal sito, mai da Google', async ({ page }, info) => {
    const woff2 = readFileSync(new URL('../node_modules/@fontsource/creepster/files/creepster-latin-400-normal.woff2', import.meta.url));
    const richieste: string[] = [];
    page.on('request', (r) => richieste.push(r.url()));
    await mockBaseApi(page);
    await page.route('**/media/vetrina/font/**', (r) => r.fulfill({ status: 200, contentType: 'font/woff2', body: woff2 }));
    const descrittore = (name: string, file: string, weight: string) => ({
        family: `"${name}", Impact, system-ui, sans-serif`, name, label: name.split(' GI')[0], source: 'google', license: 'OFL',
        files: [{ url: `/media/vetrina/font/${file}`, weight, style: 'normal', format: 'woff2', unicode_range: 'U+0000-00FF', preload: true }],
    });
    await page.route(/\/api\/vetrina\/(\?.*)?$/, (r) => json(r, 200, {
        event: { ...eventPublic, status: 'PUBLISHED' },
        theme: {
            ...theme,
            fonts: { heading: descrittore('Rubik Glitch GIabc123', 'abc/00-latin-400-normal.woff2', '400'), body: descrittore('Strega GIdef456', 'def/00-latin-400-700-normal.woff2', '400 700') },
        },
        preview: false,
    }));
    await page.goto('/');
    const h1 = page.getByRole('heading', { level: 1, name: 'Halloween 2027' });
    await expect(h1).toHaveCSS('font-family', /Rubik Glitch GIabc123/);
    await expect(page.getByTestId('vetrina')).toHaveCSS('font-family', /Strega GIdef456/);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px "Rubik Glitch GIabc123"') && document.fonts.check('16px "Strega GIdef456"'))).toBe(true);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/font/scaricati-${info.project.name}.png` });
    expect(richieste.filter((u) => /googleapis|gstatic/.test(u))).toEqual([]);
    // i font in bundle della chiave (Nosifer, Lora) non servono
    expect(richieste.filter((u) => /\/(nosifer|lora)-/.test(u))).toEqual([]);
    expect(richieste.some((u) => u.includes('/media/vetrina/font/abc/'))).toBe(true);
});
