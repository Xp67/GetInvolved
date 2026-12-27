// Caricamento dei font dell'allestimento: solo quelli che il tema usa, con un
// import dinamico per font (file nel bundle, nessun servizio esterno). Si carica
// il sottoinsieme latin (basta per l'italiano, accentate comprese) o, per i font
// variabili, il file con unicode-range: il browser scarica solo il latin.
// Le chiavi sono quelle di shared/src/vetrina/fonts.ts.
//
// Font scaricati dall'admin (Google Fonts o un indirizzo, docs/VETRINA.md): il
// tema porta in `fonts.heading`/`fonts.body` un descrittore con i file nei media
// del sito; qui diventano regole @font-face in uno <style> nella pagina (mai
// richieste a Google: gli URL sono quelli dei media). Vincono sulla chiave.

import { descriptorCss, validDescriptor } from '@shared/vetrina/fontDescriptor';

type Loader = () => Promise<unknown>;

export const HEADING_FONT_LOADERS: Record<string, Loader | null> = {
    sistema: null, // del sistema
    serif: null, // del sistema
    roboto: () => Promise.all([import('@fontsource/roboto/latin-400.css'), import('@fontsource/roboto/latin-700.css')]),
    creepster: () => import('@fontsource/creepster/latin-400.css'),
    nosifer: () => import('@fontsource/nosifer/latin-400.css'),
    butcherman: () => import('@fontsource/butcherman/latin-400.css'),
    'metal-mania': () => import('@fontsource/metal-mania/latin-400.css'),
    unifraktur: () => import('@fontsource/unifrakturmaguntia/latin-400.css'),
    'bebas-neue': () => import('@fontsource/bebas-neue/latin-400.css'),
    oswald: () => import('@fontsource/oswald/latin-600.css'),
    anton: () => import('@fontsource/anton/latin-400.css'),
    'abril-fatface': () => import('@fontsource/abril-fatface/latin-400.css'),
    playfair: () => import('@fontsource-variable/playfair-display/wght.css'),
    'permanent-marker': () => import('@fontsource/permanent-marker/latin-400.css'),
    'special-elite': () => import('@fontsource/special-elite/latin-400.css'),
};

export const BODY_FONT_LOADERS: Record<string, Loader | null> = {
    archivo: null, // già caricato da main.tsx (è il font del sito)
    inter: () => import('@fontsource-variable/inter/wght.css'),
    'work-sans': () => import('@fontsource-variable/work-sans/wght.css'),
    'ibm-plex-sans': () => import('@fontsource-variable/ibm-plex-sans/wght.css'),
    'merriweather-sans': () => import('@fontsource-variable/merriweather-sans/wght.css'),
    lora: () => import('@fontsource-variable/lora/wght.css'),
};

const loaded = new Map<string, Promise<unknown>>();

function load(table: Record<string, Loader | null>, prefix: string, key: string | null | undefined): Promise<unknown> {
    const loader = key && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
    if (!loader) return Promise.resolve();
    const id = `${prefix}:${key}`;
    let p = loaded.get(id);
    if (!p) {
        p = loader().catch((err) => { loaded.delete(id); throw err; });
        loaded.set(id, p);
    }
    return p;
}

/** Carica il font dei titoli solo se il tema lo usa. */
export function loadHeadingFont(key: string | null | undefined): Promise<unknown> {
    return load(HEADING_FONT_LOADERS, 'titoli', key);
}

/** Carica il font del testo solo se il tema lo usa (Archivo c'è già). */
export function loadBodyFont(key: string | null | undefined): Promise<unknown> {
    return load(BODY_FONT_LOADERS, 'testo', key);
}

export const CUSTOM_FONT_STYLE_IDS = { heading: 'vetrina-font-titoli', body: 'vetrina-font-testo' } as const;

interface StyleDoc {
    getElementById(id: string): { textContent: string | null; remove?: () => void } | null;
    createElement(tag: 'style'): { id: string; textContent: string | null };
    head: { appendChild(node: unknown): unknown };
}

/** Mette (o toglie, se `descriptor` non c'è) le @font-face di un font scaricato. */
export function applyCustomFont(
    kind: 'heading' | 'body', descriptor: unknown, apiBase = '',
    doc: StyleDoc | undefined = typeof document === 'undefined' ? undefined : (document as unknown as StyleDoc),
): boolean {
    if (!doc) return false;
    const id = CUSTOM_FONT_STYLE_IDS[kind];
    const css = descriptorCss(descriptor, apiBase);
    const current = doc.getElementById(id);
    if (!css) {
        current?.remove?.();
        return false;
    }
    if (current) {
        if (current.textContent !== css) current.textContent = css;
        return true;
    }
    const style = doc.createElement('style');
    style.id = id;
    style.textContent = css;
    doc.head.appendChild(style);
    return true;
}

type ThemeFonts = {
    heading_font?: string | null;
    body_font?: string | null;
    fonts?: { heading?: unknown; body?: unknown } | null;
};

/** I due font di un tema: scaricati (stile nella pagina) o in bundle (import). */
export function loadThemeFonts(theme: ThemeFonts | null | undefined, apiBase = ''): Promise<unknown> {
    const heading = validDescriptor(theme?.fonts?.heading);
    const body = validDescriptor(theme?.fonts?.body);
    applyCustomFont('heading', heading, apiBase);
    applyCustomFont('body', body, apiBase);
    return Promise.all([
        heading ? Promise.resolve() : loadHeadingFont(theme?.heading_font),
        body ? Promise.resolve() : loadBodyFont(theme?.body_font),
    ]);
}
