// Font scaricati dall'admin (Google Fonts o un indirizzo) e ospitati nei media
// del sito: il tema li porta in `theme.fonts.heading` / `theme.fonts.body` come
// *descrittori* (backend/vetrina/font_caricati.py → descriptor, head.py).
// Qui le stesse regole @font-face che il server mette in <head> (_face_css di
// head.py, controllate da backend e Vitest su shared/fixtures/vetrina-tema-font.json),
// per il sito (dopo che toglie lo stile del server) e per l'anteprima del pannello.

export interface FontFile {
    url: string;
    weight?: string;
    style?: string;
    format?: string;
    unicode_range?: string;
    preload?: boolean;
}

export interface FontDescriptor {
    /** Valore di `font-family`, con i ripieghi del sistema. */
    family: string;
    /** Nome nelle @font-face. */
    name: string;
    /** Nome da mostrare (la famiglia originale). */
    label?: string;
    source?: 'google' | 'indirizzo' | string;
    license?: string;
    files: FontFile[];
}

const SAFE_URL_RE = /^(\/(?!\/)|https:\/\/)[^"'<>()\s\\]+$/;
const SAFE_TOKEN_RE = /^[\p{L}\p{N}_ ,.+\-%?]*$/u;
const SAFE_NAME_RE = /^[\p{L}\p{N}_ .\-]+$/u;
const SAFE_FAMILY_RE = /^[^;{}<>\\]+$/;

/** Il descrittore, se ha la forma giusta (nome e famiglia sicuri, almeno un file). */
export function validDescriptor(value: unknown): FontDescriptor | null {
    if (!value || typeof value !== 'object') return null;
    const d = value as Record<string, unknown>;
    if (typeof d.family !== 'string' || !SAFE_FAMILY_RE.test(d.family)) return null;
    if (typeof d.name !== 'string' || !SAFE_NAME_RE.test(d.name)) return null;
    if (!Array.isArray(d.files) || d.files.length === 0) return null;
    return d as unknown as FontDescriptor;
}

/** Una regola @font-face (come `_face_css` di head.py), o null se un valore non è sicuro. */
export function faceCss(name: string, face: FontFile, apiBase = ''): string | null {
    const raw = typeof face?.url === 'string' && SAFE_URL_RE.test(face.url) ? face.url : null;
    if (!raw || !SAFE_NAME_RE.test(name)) return null;
    const fmt = face.format || (raw.endsWith('.woff2') ? 'woff2' : raw.endsWith('.woff') ? 'woff' : '');
    const weight = String(face.weight || '400');
    const style = String(face.style || 'normal');
    const range = face.unicode_range || '';
    if (![fmt, weight, style, range].every((x) => SAFE_TOKEN_RE.test(x))) return null;
    const url = raw.startsWith('/') && apiBase ? `${apiBase.replace(/\/+$/, '')}${raw}` : raw;
    if (/["'()\s\\<>]/.test(url)) return null;
    const parts = [
        `font-family: '${name}'`, `font-style: ${style}`, 'font-display: swap', `font-weight: ${weight}`,
        `src: url(${url})` + (fmt ? ` format('${fmt}')` : ''),
    ];
    if (range) parts.push(`unicode-range: ${range}`);
    return `@font-face { ${parts.join('; ')}; }`;
}

/** Tutte le @font-face di un descrittore, una per riga ('' se non è valido). */
export function descriptorCss(descriptor: unknown, apiBase = ''): string {
    const d = validDescriptor(descriptor);
    if (!d) return '';
    return d.files.map((f) => faceCss(d.name, f, apiBase)).filter((x): x is string => !!x).join('\n');
}
