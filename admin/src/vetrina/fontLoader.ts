// Font dell'allestimento nel pannello: servono solo ai campioni dell'editor
// (ThemeEditor), quindi si caricano quando l'editor si apre, tutti insieme.
// Stesse chiavi di shared/src/vetrina/fonts.ts e dei caricatori del sito
// (client/src/vetrina/fonts.ts). Il resto del pannello resta in Archivo.

const LOADERS: Record<string, () => Promise<unknown>> = {
    roboto: () => import('@fontsource/roboto/latin-700.css'),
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
    inter: () => import('@fontsource-variable/inter/wght.css'),
    'work-sans': () => import('@fontsource-variable/work-sans/wght.css'),
    'ibm-plex-sans': () => import('@fontsource-variable/ibm-plex-sans/wght.css'),
    'merriweather-sans': () => import('@fontsource-variable/merriweather-sans/wght.css'),
    lora: () => import('@fontsource-variable/lora/wght.css'),
};

let all: Promise<unknown> | null = null;

/** Carica una volta i font dei campioni (gli errori non bloccano l'editor). */
export function loadEditorFonts(): Promise<unknown> {
    if (!all) all = Promise.all(Object.values(LOADERS).map((l) => l().catch(() => undefined)));
    return all;
}
