import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BODY_FONT_LOADERS, HEADING_FONT_LOADERS } from './fonts';
import { INITIAL_DATA_ID, THEME_STYLE_ID, readInitialShowcase, removeServerTheme, sameShowcase } from './iniziale';
import { themeToCssVars } from './theme';
import { parseFontLoaders, rewriteFontCss } from '../../vetrinaFontMap.js';

const evento = { id: 7, title: 'Bus Thorror', description: '', location: 'Bologna', date: '2027-10-30', start_time: '21:00:00', end_time: null, status: 'PUBLISHED' };
const tema = { background_color: '#0B0B0F', heading_font: 'creepster' };

function doc(text: string | null) {
    const removed: string[] = [];
    return {
        removed,
        getElementById(id: string) {
            if (id === INITIAL_DATA_ID && text !== null) return { textContent: text };
            if (id === THEME_STYLE_ID) return { textContent: '', remove: () => removed.push(id) };
            return null;
        },
    };
}

describe('dati della vetrina nella pagina', () => {
    it('legge la risposta scritta dal server', () => {
        const data = readInitialShowcase(doc(JSON.stringify({ event: evento, theme: tema, preview: false })), '');
        expect(data?.event?.title).toBe('Bus Thorror');
        expect(data?.theme?.heading_font).toBe('creepster');
        expect(data?.preview).toBe(false);
    });

    it('senza evento in vetrina: dati validi con event null (pagina neutra subito)', () => {
        expect(readInitialShowcase(doc('{"event":null,"theme":null,"preview":false}'), '')).toEqual({ event: null, theme: null, preview: false });
    });

    it('in anteprima non usa i dati della pagina', () => {
        expect(readInitialShowcase(doc(JSON.stringify({ event: evento, theme: tema })), '?anteprima=3')).toBeNull();
    });

    it('assenti, rotti o di forma sbagliata: null, il sito fa la richiesta', () => {
        expect(readInitialShowcase(undefined, '')).toBeNull();
        expect(readInitialShowcase(doc(null), '')).toBeNull();
        expect(readInitialShowcase(doc('{rotto'), '')).toBeNull();
        expect(readInitialShowcase(doc('[]'), '')).toBeNull();
        expect(readInitialShowcase(doc('{"event":{"title":"senza id"},"theme":null}'), '')).toBeNull();
    });

    it('il preview del server non vale mai: i dati della pagina sono pubblici', () => {
        expect(readInitialShowcase(doc(JSON.stringify({ event: evento, theme: tema, preview: true })), '')?.preview).toBe(false);
    });

    it('toglie lo stile del tema messo dal server', () => {
        const d = doc(null);
        removeServerTheme(d);
        expect(d.removed).toEqual([THEME_STYLE_ID]);
    });

    it('stessi dati dal background: niente nuovo render', () => {
        const a = { event: evento, theme: null, preview: false } as never;
        expect(sameShowcase(a, JSON.parse(JSON.stringify(a)))).toBe(true);
        expect(sameShowcase(a, { event: { ...evento, title: 'Nuovo' }, theme: null, preview: false } as never)).toBe(false);
    });
});

describe('stesse variabili del server (backend/vetrina/head.py)', () => {
    it('themeToCssVars dà i valori di shared/fixtures/vetrina-tema.json, controllati anche dal backend', () => {
        const fixture = JSON.parse(readFileSync(new URL('../../../shared/fixtures/vetrina-tema.json', import.meta.url), 'utf-8'));
        expect(themeToCssVars(fixture.theme)).toEqual(fixture.vars);
    });
});

describe('mappa dei font per Django (vetrinaFontMap.js)', () => {
    it('legge da fonts.ts tutti i caricatori, con i loro file CSS', () => {
        const parsed = parseFontLoaders(readFileSync(new URL('./fonts.ts', import.meta.url), 'utf-8'));
        const conLoader = (t: Record<string, unknown>) => Object.keys(t).filter((k) => t[k]).sort();
        expect(Object.keys(parsed.heading).sort()).toEqual(conLoader(HEADING_FONT_LOADERS));
        expect(Object.keys(parsed.body).sort()).toEqual(conLoader(BODY_FONT_LOADERS));
        expect(parsed.heading.roboto).toEqual(['@fontsource/roboto/latin-400.css', '@fontsource/roboto/latin-700.css']);
        expect(parsed.body.inter).toEqual(['@fontsource-variable/inter/wght.css']);
    });

    it('riscrive gli URL col bundle e precarica solo il latin', () => {
        const css = `/* x-latin-ext */
@font-face {
  font-family: 'X';
  src: url(./files/x-latin-ext-wght-normal.woff2) format('woff2-variations');
}
/* x-cyrillic */
@font-face {
  font-family: 'X';
  src: url(./files/x-cyrillic-wght-normal.woff2) format('woff2-variations');
}
/* x-latin */
@font-face {
  font-family: 'X';
  src: url(./files/x-latin-wght-normal.woff2) format('woff2-variations');
}`;
        const assets: Record<string, string> = {
            'x-latin-ext-wght-normal.woff2': '/assets/x-latin-ext-A.woff2',
            'x-latin-wght-normal.woff2': '/assets/x-latin-B.woff2',
        };
        const r = rewriteFontCss(css, (f: string) => assets[f] ?? null);
        expect(r?.preload).toEqual(['/assets/x-latin-B.woff2']);
        expect(r?.css).toContain('url(/assets/x-latin-ext-A.woff2)');
        expect(r?.css).not.toContain('cyrillic'); // file in linea nel bundle: la regola la porta il CSS del sito
        expect(r?.css.split('\n')).toHaveLength(2);
        // manca il file latin: niente voce, meglio di un URL rotto
        expect(rewriteFontCss(css, () => null)).toBeNull();
    });
});
