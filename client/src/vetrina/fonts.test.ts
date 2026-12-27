import { afterEach, describe, expect, it, vi } from 'vitest';
import { BODY_FONTS, HEADING_FONTS } from '@shared/vetrina/fonts';
import { readFileSync } from 'node:fs';
import { descriptorCss, validDescriptor } from '@shared/vetrina/fontDescriptor';
import {
    BODY_FONT_LOADERS, CUSTOM_FONT_STYLE_IDS, HEADING_FONT_LOADERS, applyCustomFont, loadBodyFont, loadHeadingFont, loadThemeFonts,
} from './fonts';
import { themeToCssVars } from './theme';

const originali = { ...HEADING_FONT_LOADERS, ...Object.fromEntries(Object.entries(BODY_FONT_LOADERS).map(([k, v]) => [`b:${k}`, v])) };

afterEach(() => {
    for (const [k, v] of Object.entries(originali)) {
        if (k.startsWith('b:')) BODY_FONT_LOADERS[k.slice(2)] = v; else HEADING_FONT_LOADERS[k] = v;
    }
});

describe('caricatori dei font', () => {
    it('una voce per ogni font della lista chiusa, niente di più', () => {
        expect(Object.keys(HEADING_FONT_LOADERS).sort()).toEqual(HEADING_FONTS.map((f) => f.key).sort());
        expect(Object.keys(BODY_FONT_LOADERS).sort()).toEqual(BODY_FONTS.map((f) => f.key).sort());
    });

    it('i file dei font esistono nel bundle (import reali)', async () => {
        for (const loader of [...Object.values(HEADING_FONT_LOADERS), ...Object.values(BODY_FONT_LOADERS)]) {
            if (loader) await expect(loader()).resolves.toBeDefined();
        }
    });

    it('carica solo i font del tema, una volta sola', async () => {
        const nosifer = vi.fn(() => Promise.resolve('nosifer'));
        const anton = vi.fn(() => Promise.resolve('anton'));
        const lora = vi.fn(() => Promise.resolve('lora'));
        const inter = vi.fn(() => Promise.resolve('inter'));
        HEADING_FONT_LOADERS.nosifer = nosifer;
        HEADING_FONT_LOADERS.anton = anton;
        BODY_FONT_LOADERS.lora = lora;
        BODY_FONT_LOADERS.inter = inter;

        await loadThemeFonts({ heading_font: 'nosifer', body_font: 'lora' });
        await loadThemeFonts({ heading_font: 'nosifer', body_font: 'lora' });
        expect(nosifer).toHaveBeenCalledTimes(1);
        expect(lora).toHaveBeenCalledTimes(1);
        expect(anton).not.toHaveBeenCalled();
        expect(inter).not.toHaveBeenCalled();
    });

    it('font del sistema, Archivo e chiavi sconosciute non caricano niente', async () => {
        await expect(loadHeadingFont('sistema')).resolves.toBeUndefined();
        await expect(loadHeadingFont('Comic Sans')).resolves.toBeUndefined();
        await expect(loadHeadingFont('constructor')).resolves.toBeUndefined();
        await expect(loadBodyFont('archivo')).resolves.toBeUndefined();
        await expect(loadBodyFont(undefined)).resolves.toBeUndefined();
        await expect(loadThemeFonts(null)).resolves.toBeDefined();
    });

    it('un caricamento fallito si può ritentare', async () => {
        const anton = vi.fn()
            .mockImplementationOnce(() => Promise.reject(new Error('rete')))
            .mockImplementationOnce(() => Promise.resolve('ok'));
        HEADING_FONT_LOADERS.anton = anton;
        await expect(loadHeadingFont('anton')).rejects.toThrow('rete');
        await expect(loadHeadingFont('anton')).resolves.toBe('ok');
        expect(anton).toHaveBeenCalledTimes(2);
    });
});

describe('font scaricati nei media (theme.fonts)', () => {
    const fixture = JSON.parse(readFileSync(new URL('../../../shared/fixtures/vetrina-tema-font.json', import.meta.url), 'utf-8'));

    function fakeDoc() {
        const nodes = new Map<string, { id: string; textContent: string | null; remove: () => void }>();
        return {
            nodes,
            getElementById: (id: string) => nodes.get(id) ?? null,
            createElement: () => {
                const node = { id: '', textContent: null as string | null, remove: () => nodes.delete(node.id) };
                return node;
            },
            head: { appendChild: (n: { id: string; textContent: string | null; remove: () => void }) => nodes.set(n.id, n) },
        };
    }

    it('le @font-face sono quelle che il server mette in <head> (stessa fixture del backend)', () => {
        expect(descriptorCss(fixture.theme.fonts.heading)).toBe(fixture.font_face_css.heading);
        expect(descriptorCss(fixture.theme.fonts.body)).toBe(fixture.font_face_css.body);
    });

    it('applica, aggiorna e toglie lo stile del font', () => {
        const doc = fakeDoc();
        expect(applyCustomFont('heading', fixture.theme.fonts.heading, '', doc)).toBe(true);
        expect(doc.nodes.get(CUSTOM_FONT_STYLE_IDS.heading)?.textContent).toBe(fixture.font_face_css.heading);
        applyCustomFont('heading', fixture.theme.fonts.body, '', doc);
        expect(doc.nodes.get(CUSTOM_FONT_STYLE_IDS.heading)?.textContent).toContain('Strega GI4d5e6f');
        expect(doc.nodes.size).toBe(1);
        applyCustomFont('heading', null, '', doc);
        expect(doc.nodes.size).toBe(0);
    });

    it('in sviluppo gli URL dei media vanno sulla base delle API', () => {
        const css = descriptorCss(fixture.theme.fonts.body, 'http://localhost:8000/');
        expect(css).toContain('src: url(http://localhost:8000/media/vetrina/font/4d5e6f/00-font-400-700-normal.woff2)');
    });

    it('con un font scaricato non si carica quello in bundle', async () => {
        const nosifer = vi.fn(() => Promise.resolve('nosifer'));
        const anton = vi.fn(() => Promise.resolve('anton'));
        const workSans = vi.fn(() => Promise.resolve('work-sans'));
        HEADING_FONT_LOADERS.anton = anton;
        BODY_FONT_LOADERS['work-sans'] = workSans;
        await loadThemeFonts({ heading_font: 'anton', body_font: 'work-sans', fonts: { heading: fixture.theme.fonts.heading, body: null } });
        expect(anton).not.toHaveBeenCalled();
        expect(workSans).toHaveBeenCalledTimes(1);
    });

    it('descrittori rotti o pericolosi: niente regole, si torna alla chiave', () => {
        expect(validDescriptor({ family: 'X; } body { color: red', name: 'X', files: [{ url: '/a.woff2' }] })).toBeNull();
        expect(validDescriptor({ family: 'X', name: "X'</style>", files: [{ url: '/a.woff2' }] })).toBeNull();
        expect(validDescriptor({ family: 'X', name: 'X', files: [] })).toBeNull();
        const css = descriptorCss({
            family: '"X", serif', name: 'X',
            files: [
                { url: 'javascript:alert(1)' }, { url: '//evil.example/a.woff2' }, { url: 'http://evil.example/a.woff2' },
                { url: '/media/a.woff2', weight: '400;}' }, { url: '/media/ok.woff2', unicode_range: 'U+0000-00FF' },
            ],
        });
        expect(css).toBe("@font-face { font-family: 'X'; font-style: normal; font-display: swap; font-weight: 400; src: url(/media/ok.woff2) format('woff2'); unicode-range: U+0000-00FF; }");
    });

    it('themeToCssVars usa la famiglia del font scaricato, senza numeri tabellari', () => {
        expect(themeToCssVars(fixture.theme)).toEqual(fixture.vars);
        const vars = themeToCssVars({ ...fixture.theme, fonts: { heading: { family: 'a;b', name: 'x', files: [] }, body: null } });
        expect(vars['--v-heading-font']).toContain('Creepster');
        expect(vars['--v-body-numeric']).toBe('tabular-nums');
    });
});
