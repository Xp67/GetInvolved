// Colori del tema della vetrina: stessa regola del server (#RRGGBB) e
// rapporto di contrasto WCAG per avvisare quando un abbinamento è poco leggibile.

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: unknown): value is string {
    return typeof value === 'string' && HEX_RE.test(value);
}

function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapporto di contrasto tra due colori #RRGGBB (1-21); 1 se uno non è valido. */
export function contrastRatio(a: string, b: string): number {
    if (!isHexColor(a) || !isHexColor(b)) return 1;
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** Nero o bianco, quello più leggibile sopra `hex` (come il sito pubblico). */
export function contrastColor(hex: string): string {
    if (!isHexColor(hex)) return '#000000';
    return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#FFFFFF') ? '#000000' : '#FFFFFF';
}

export interface ThemeColors {
    background_color: string;
    surface_color: string;
    text_color: string;
    primary_color: string;
    accent_color: string;
}

/** Avvisi di leggibilità (WCAG AA, 4.5:1 per il testo normale). */
export function contrastWarnings(c: ThemeColors, min = 4.5): string[] {
    const out: string[] = [];
    const check = (fg: string, bg: string, label: string) => {
        const ratio = contrastRatio(fg, bg);
        if (ratio < min) out.push(`${label}: contrasto ${ratio.toFixed(1)}:1, sotto ${min}:1`);
    };
    check(c.text_color, c.background_color, 'Testo sullo sfondo');
    check(c.text_color, c.surface_color, 'Testo sui riquadri');
    check(contrastColor(c.primary_color), c.primary_color, 'Testo sui pulsanti');
    return out;
}
