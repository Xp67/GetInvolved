import { DEFAULT_BODY_FONT, DEFAULT_HEADING_FONT, bodyFontFamily, headingFontFamily, isBodyFont, isHeadingFont } from '@shared/vetrina/fonts';
import { validDescriptor, type FontDescriptor } from '@shared/vetrina/fontDescriptor';

export { bodyFontFamily, headingFontFamily } from '@shared/vetrina/fonts';
export { loadBodyFont, loadHeadingFont, loadThemeFonts } from './fonts';

// Tema della vetrina: i colori e le immagini dell'evento in vetrina diventano
// variabili CSS (--v-*) sul contenitore della pagina. Il CSS in vetrina.css le
// usa; niente Material UI sulle pagine della vetrina.
//
// Font: --v-heading-font (titoli) e --v-body-font (testo), dalle liste chiuse
// di shared/src/vetrina/fonts.ts; i file si caricano con loadThemeFonts (fonts.ts).
// Se il tema porta un font scaricato (`fonts.heading`/`fonts.body`, ospitato nei
// media) vince la sua famiglia, che ha già i ripieghi del sistema.
//
// Il server valida già i colori e i font (#RRGGBB): qui ogni valore non valido torna al
// predefinito, così un tema rotto non rende la pagina illeggibile.

export interface ShowcaseTheme {
    background_color: string;
    surface_color: string;
    text_color: string;
    primary_color: string;
    on_primary_color?: string;
    accent_color: string;
    on_accent_color?: string;
    heading_font: string;
    body_font?: string;
    /** Font scaricati nei media (descrittori di backend/vetrina/font_caricati.py); null = chiave in bundle. */
    fonts?: { heading?: FontDescriptor | null; body?: FontDescriptor | null } | null;
    background_image: string | null;
    hero_image: string | null;
    poster_image: string | null;
    logo: string | null;
    og_image: string | null;
    updated_at?: string | null;
}

export const DEFAULT_THEME: ShowcaseTheme = {
    background_color: '#FFFFFF',
    surface_color: '#FFFFFF',
    text_color: '#111827',
    primary_color: '#7C3AED',
    accent_color: '#F59E0B',
    heading_font: DEFAULT_HEADING_FONT,
    body_font: DEFAULT_BODY_FONT,
    background_image: null,
    hero_image: null,
    poster_image: null,
    logo: null,
    og_image: null,
};

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: unknown): value is string {
    return typeof value === 'string' && HEX_RE.test(value);
}

function channels(hex: string): [number, number, number] {
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** Luminanza relativa WCAG di un colore #RRGGBB. */
export function luminance(hex: string): number {
    const [r, g, b] = channels(hex).map((c) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapporto di contrasto WCAG tra due colori (1-21). */
export function contrastRatio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** Nero o bianco, quello più leggibile sopra `hex`. */
export function contrastColor(hex: string): string {
    if (!isHexColor(hex)) return '#000000';
    return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#FFFFFF') ? '#000000' : '#FFFFFF';
}

function rgba(hex: string, alpha: number): string {
    const [r, g, b] = channels(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** URL di un'immagine del tema: relativo (/media/...) va sulla base delle API. */
export function resolveMediaUrl(url: string | null | undefined, apiBase = ''): string | null {
    if (!url) return null;
    if (/^(https?:)?\/\//.test(url) || url.startsWith('data:')) return url;
    return `${apiBase.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`;
}

function cssUrl(url: string | null): string {
    return url ? `url("${url.replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")` : 'none';
}

/** Il tema pulito: colori non validi e font sconosciuti tornano ai predefiniti. */
export function normalizeTheme(theme: Partial<ShowcaseTheme> | null | undefined): ShowcaseTheme {
    const t = { ...DEFAULT_THEME, ...(theme ?? {}) } as ShowcaseTheme;
    const color = (key: keyof ShowcaseTheme) =>
        isHexColor(t[key]) ? (t[key] as string).toUpperCase() : (DEFAULT_THEME[key] as string);
    return {
        ...t,
        background_color: color('background_color'),
        surface_color: color('surface_color'),
        text_color: color('text_color'),
        primary_color: color('primary_color'),
        accent_color: color('accent_color'),
        heading_font: isHeadingFont(t.heading_font) ? t.heading_font : DEFAULT_HEADING_FONT,
        body_font: isBodyFont(t.body_font) ? t.body_font : DEFAULT_BODY_FONT,
        fonts: { heading: validDescriptor(t.fonts?.heading), body: validDescriptor(t.fonts?.body) },
    };
}

/** Le variabili CSS del tema, da mettere nello `style` del contenitore della vetrina. */
export function themeToCssVars(theme: Partial<ShowcaseTheme> | null | undefined, apiBase = ''): Record<string, string> {
    const t = normalizeTheme(theme);
    return {
        '--v-bg': t.background_color,
        '--v-surface': t.surface_color,
        '--v-text': t.text_color,
        '--v-text-muted': rgba(t.text_color, 0.72),
        '--v-border': rgba(t.text_color, 0.16),
        '--v-primary': t.primary_color,
        '--v-on-primary': contrastColor(t.primary_color),
        '--v-accent': t.accent_color,
        '--v-on-accent': contrastColor(t.accent_color),
        '--v-on-surface': t.text_color,
        '--v-heading-font': t.fonts?.heading?.family ?? headingFontFamily(t.heading_font),
        '--v-body-font': t.fonts?.body?.family ?? bodyFontFamily(t.body_font),
        // numeri tabellari nel testo solo con Archivo in bundle: in altri font (Lora,
        // Inter, quelli scaricati…) la variante tabellare allarga anche gli spazi
        '--v-body-numeric': t.body_font === DEFAULT_BODY_FONT && !t.fonts?.body ? 'tabular-nums' : 'normal',
        '--v-bg-image': cssUrl(resolveMediaUrl(t.background_image, apiBase)),
        '--v-hero-image': cssUrl(resolveMediaUrl(t.hero_image, apiBase)),
    };
}

/** Applica il tema a un elemento (per esempio `document.documentElement`). */
export function applyTheme(
    el: { style: { setProperty(name: string, value: string): void } },
    theme: Partial<ShowcaseTheme> | null | undefined,
    apiBase = '',
): void {
    for (const [name, value] of Object.entries(themeToCssVars(theme, apiBase))) {
        el.style.setProperty(name, value);
    }
}

/** `?anteprima=<id>`: l'id dell'evento da vedere in anteprima, se valido. */
export function readPreviewId(search: string): string | null {
    const value = new URLSearchParams(search).get('anteprima');
    return value && /^\d+$/.test(value) ? value : null;
}
