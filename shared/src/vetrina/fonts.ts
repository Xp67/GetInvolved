// Font dell'allestimento (docs/VETRINA.md): le liste chiuse di vetrina.EventTheme
// (HEADING_FONT_CHOICES, BODY_FONT_CHOICES), con la famiglia CSS di ogni chiave.
// Stesse chiavi, stesso ordine del server (lo controlla un test del backend).
// I file dei font sono nel bundle (@fontsource): i caricatori sono nel sito
// (client/src/vetrina/fonts.ts) e nel pannello (admin/src/vetrina/fontLoader.ts).
// Licenze: OFL-1.1, tranne Permanent Marker e Special Elite (Apache-2.0).

export interface FontOption {
    key: string;
    label: string;
    /** Valore di `font-family`, con i ripieghi. */
    family: string;
}

const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export const HEADING_FONTS: FontOption[] = [
    { key: 'sistema', label: 'Sistema', family: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` },
    { key: 'roboto', label: 'Roboto', family: `Roboto, ${SANS}` },
    { key: 'serif', label: 'Serif classico', family: 'Georgia, "Times New Roman", serif' },
    { key: 'creepster', label: 'Creepster', family: `Creepster, Impact, ${SANS}` },
    { key: 'nosifer', label: 'Nosifer', family: `Nosifer, Impact, ${SANS}` },
    { key: 'butcherman', label: 'Butcherman', family: `Butcherman, Impact, ${SANS}` },
    { key: 'metal-mania', label: 'Metal Mania', family: `"Metal Mania", Impact, ${SANS}` },
    { key: 'unifraktur', label: 'UnifrakturMaguntia', family: 'UnifrakturMaguntia, "Old English Text MT", Georgia, serif' },
    { key: 'bebas-neue', label: 'Bebas Neue', family: `"Bebas Neue", "Arial Narrow", ${SANS}` },
    { key: 'oswald', label: 'Oswald', family: `Oswald, "Arial Narrow", ${SANS}` },
    { key: 'anton', label: 'Anton', family: `Anton, Impact, "Arial Narrow", ${SANS}` },
    { key: 'abril-fatface', label: 'Abril Fatface', family: '"Abril Fatface", Georgia, serif' },
    { key: 'playfair', label: 'Playfair Display', family: '"Playfair Display Variable", "Playfair Display", Georgia, serif' },
    { key: 'permanent-marker', label: 'Permanent Marker', family: `"Permanent Marker", "Comic Sans MS", ${SANS}` },
    { key: 'special-elite', label: 'Special Elite', family: '"Special Elite", "Courier New", monospace' },
];

export const BODY_FONTS: FontOption[] = [
    { key: 'archivo', label: 'Archivo', family: `"Archivo Variable", "Archivo", ${SANS}` },
    { key: 'inter', label: 'Inter', family: `"Inter Variable", Inter, ${SANS}` },
    { key: 'work-sans', label: 'Work Sans', family: `"Work Sans Variable", "Work Sans", ${SANS}` },
    { key: 'ibm-plex-sans', label: 'IBM Plex Sans', family: `"IBM Plex Sans Variable", "IBM Plex Sans", ${SANS}` },
    { key: 'merriweather-sans', label: 'Merriweather Sans', family: `"Merriweather Sans Variable", "Merriweather Sans", ${SANS}` },
    { key: 'lora', label: 'Lora', family: '"Lora Variable", Lora, Georgia, serif' },
];

export const DEFAULT_HEADING_FONT = 'sistema';
export const DEFAULT_BODY_FONT = 'archivo';

const byKey = (list: FontOption[]) => Object.fromEntries(list.map((f) => [f.key, f]));
const HEADING_BY_KEY: Record<string, FontOption> = byKey(HEADING_FONTS);
const BODY_BY_KEY: Record<string, FontOption> = byKey(BODY_FONTS);

export function isHeadingFont(key: unknown): key is string {
    return typeof key === 'string' && Object.prototype.hasOwnProperty.call(HEADING_BY_KEY, key);
}

export function isBodyFont(key: unknown): key is string {
    return typeof key === 'string' && Object.prototype.hasOwnProperty.call(BODY_BY_KEY, key);
}

/** Famiglia CSS dei titoli; chiavi sconosciute tornano al predefinito. */
export function headingFontFamily(key: string | null | undefined): string {
    return (isHeadingFont(key) ? HEADING_BY_KEY[key] : HEADING_BY_KEY[DEFAULT_HEADING_FONT]).family;
}

/** Famiglia CSS del testo; chiavi sconosciute tornano ad Archivo. */
export function bodyFontFamily(key: string | null | undefined): string {
    return (isBodyFont(key) ? BODY_BY_KEY[key] : BODY_BY_KEY[DEFAULT_BODY_FONT]).family;
}
