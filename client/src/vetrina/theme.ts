// Tema della vetrina: i colori e le immagini dell'evento in vetrina diventano
// variabili CSS (--v-*) sul contenitore della pagina. Il CSS in vetrina.css le
// usa; niente Material UI sulle pagine della vetrina.
//
// Il server valida già i colori (#RRGGBB): qui ogni valore non valido torna al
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
    heading_font: 'sistema',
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

/** Famiglie CSS dei font dei titoli (lista chiusa, la stessa di vetrina.EventTheme). */
export const HEADING_FONTS: Record<string, string> = {
    sistema: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    roboto: 'Roboto, system-ui, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    oswald: 'Oswald, "Arial Narrow", system-ui, sans-serif',
    creepster: 'Creepster, Impact, system-ui, sans-serif',
};

export function headingFontFamily(key: string | null | undefined): string {
    return (key && HEADING_FONTS[key]) || HEADING_FONTS.sistema;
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
        heading_font: t.heading_font && HEADING_FONTS[t.heading_font] ? t.heading_font : 'sistema',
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
        '--v-heading-font': headingFontFamily(t.heading_font),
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

/** Carica il font dei titoli solo se il tema lo usa (i file sono nel bundle, nessun servizio esterno). */
export function loadHeadingFont(key: string | null | undefined): Promise<unknown> {
    switch (key) {
        case 'creepster':
            return import('@fontsource/creepster/latin-400.css');
        case 'oswald':
            return import('@fontsource/oswald/latin-600.css');
        default:
            // roboto è già caricato in main.tsx, sistema e serif sono del sistema
            return Promise.resolve();
    }
}

/** `?anteprima=<id>`: l'id dell'evento da vedere in anteprima, se valido. */
export function readPreviewId(search: string): string | null {
    const value = new URLSearchParams(search).get('anteprima');
    return value && /^\d+$/.test(value) ? value : null;
}
