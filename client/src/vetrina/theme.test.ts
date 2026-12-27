import { describe, expect, it } from 'vitest';
import {
    DEFAULT_THEME, applyTheme, bodyFontFamily, contrastColor, contrastRatio, headingFontFamily, normalizeTheme, readPreviewId,
    resolveMediaUrl, themeToCssVars,
} from './theme';

const halloween = {
    ...DEFAULT_THEME,
    background_color: '#0b0b0b',
    surface_color: '#1A1A1A',
    text_color: '#F5F5F5',
    primary_color: '#FF6600',
    accent_color: '#7A00CC',
    heading_font: 'creepster',
    body_font: 'lora',
    background_image: '/media/vetrina/sfondi/nebbia.jpg',
    hero_image: 'https://cdn.example/hero.jpg',
};

describe('themeToCssVars', () => {
    it('trasforma il tema in variabili CSS', () => {
        const vars = themeToCssVars(halloween, 'http://localhost:8000');
        expect(vars['--v-bg']).toBe('#0B0B0B');
        expect(vars['--v-surface']).toBe('#1A1A1A');
        expect(vars['--v-text']).toBe('#F5F5F5');
        expect(vars['--v-primary']).toBe('#FF6600');
        expect(vars['--v-on-primary']).toBe('#000000');
        expect(vars['--v-accent']).toBe('#7A00CC');
        expect(vars['--v-on-accent']).toBe('#FFFFFF');
        expect(vars['--v-heading-font']).toContain('Creepster');
        expect(vars['--v-body-font']).toMatch(/^"Lora Variable"/);
        expect(vars['--v-body-numeric']).toBe('normal');
        expect(vars['--v-bg-image']).toBe('url("http://localhost:8000/media/vetrina/sfondi/nebbia.jpg")');
        expect(vars['--v-hero-image']).toBe('url("https://cdn.example/hero.jpg")');
        expect(vars['--v-text-muted']).toBe('rgba(245, 245, 245, 0.72)');
    });

    it('senza tema usa i colori predefiniti e nessuna immagine', () => {
        const vars = themeToCssVars(null);
        expect(vars['--v-bg']).toBe('#FFFFFF');
        expect(vars['--v-primary']).toBe(DEFAULT_THEME.primary_color);
        expect(vars['--v-bg-image']).toBe('none');
        expect(vars['--v-hero-image']).toBe('none');
        expect(vars['--v-body-font']).toMatch(/^"Archivo Variable"/);
        expect(vars['--v-body-numeric']).toBe('tabular-nums');
        expect(vars['--v-heading-font']).toBe(headingFontFamily('sistema'));
    });

    it('colori non validi e font sconosciuti tornano ai predefiniti', () => {
        const t = normalizeTheme({ primary_color: 'red', text_color: '#12', background_color: 'url(x)', heading_font: 'Comic Sans', body_font: 'creepster' });
        expect(t.primary_color).toBe(DEFAULT_THEME.primary_color);
        expect(t.text_color).toBe(DEFAULT_THEME.text_color);
        expect(t.background_color).toBe(DEFAULT_THEME.background_color);
        expect(t.heading_font).toBe('sistema');
        expect(t.body_font).toBe('archivo');
        expect(bodyFontFamily('toString')).toBe(bodyFontFamily('archivo'));
        expect(headingFontFamily('Comic Sans')).toBe(headingFontFamily('sistema'));
    });

    it('un URL con virgolette non esce da url("...")', () => {
        const vars = themeToCssVars({ background_image: '/media/a");background:red;("' });
        expect(vars['--v-bg-image']).toBe('url("/media/a%22);background:red;(%22")');
    });
});

describe('font dell’allestimento', () => {
    it('ogni chiave nuova ha la sua famiglia', () => {
        expect(headingFontFamily('unifraktur')).toMatch(/^UnifrakturMaguntia/);
        expect(headingFontFamily('bebas-neue')).toMatch(/^"Bebas Neue"/);
        expect(headingFontFamily('playfair')).toMatch(/^"Playfair Display Variable"/);
        expect(bodyFontFamily('ibm-plex-sans')).toMatch(/^"IBM Plex Sans Variable"/);
        expect(themeToCssVars({ heading_font: 'special-elite', body_font: 'inter' })['--v-body-font']).toMatch(/^"Inter Variable"/);
    });
});

describe('applyTheme', () => {
    it('scrive le variabili sullo style dell’elemento', () => {
        const set = new Map<string, string>();
        applyTheme({ style: { setProperty: (k, v) => set.set(k, v) } }, halloween);
        expect(set.get('--v-primary')).toBe('#FF6600');
        expect(set.get('--v-bg')).toBe('#0B0B0B');
        expect(set.size).toBe(Object.keys(themeToCssVars(halloween)).length);
    });
});

describe('contrasto', () => {
    it('nero o bianco sopra il colore', () => {
        expect(contrastColor('#FFFFFF')).toBe('#000000');
        expect(contrastColor('#000000')).toBe('#FFFFFF');
        expect(contrastColor('#7C3AED')).toBe('#FFFFFF');
        expect(contrastColor('#F59E0B')).toBe('#000000');
        expect(contrastColor('boh')).toBe('#000000');
    });
    it('rapporto WCAG', () => {
        expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
        expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
    });
});

describe('resolveMediaUrl e readPreviewId', () => {
    it('URL relativi sulla base delle API, assoluti invariati', () => {
        expect(resolveMediaUrl('/media/x.jpg', '')).toBe('/media/x.jpg');
        expect(resolveMediaUrl('/media/x.jpg', 'http://localhost:8000/')).toBe('http://localhost:8000/media/x.jpg');
        expect(resolveMediaUrl('https://a.b/x.jpg', 'http://localhost:8000')).toBe('https://a.b/x.jpg');
        expect(resolveMediaUrl(null)).toBeNull();
    });
    it('anteprima solo con un id numerico', () => {
        expect(readPreviewId('?anteprima=12')).toBe('12');
        expect(readPreviewId('?anteprima=abc')).toBeNull();
        expect(readPreviewId('?pr=X')).toBeNull();
        expect(readPreviewId('')).toBeNull();
    });
});
