// Caricamento dei font dell'allestimento: solo quelli che il tema usa, con un
// import dinamico per font (file nel bundle, nessun servizio esterno). Si carica
// il sottoinsieme latin (basta per l'italiano, accentate comprese) o, per i font
// variabili, il file con unicode-range: il browser scarica solo il latin.
// Le chiavi sono quelle di shared/src/vetrina/fonts.ts.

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

/** I due font di un tema. */
export function loadThemeFonts(theme: { heading_font?: string | null; body_font?: string | null } | null | undefined): Promise<unknown> {
    return Promise.all([loadHeadingFont(theme?.heading_font), loadBodyFont(theme?.body_font)]);
}
