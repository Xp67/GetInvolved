// Mappa dei font dell'allestimento per Django (backend/vetrina/head.py).
//
// I font del tema si caricano con un import dinamico (src/vetrina/fonts.ts):
// senza aiuto il browser scopre il file .woff2 solo dopo il JavaScript, la
// risposta di /api/vetrina/ e il CSS del font. Questo plugin scrive in
// `dist/.vite/vetrina-font.json`, per ogni chiave di font, la famiglia CSS, le
// regole @font-face con gli URL dei file con hash e i .woff2 latin da
// precaricare. Django le mette nell'index.html della pagina (preload e stile in
// linea), così il font parte insieme al JavaScript. Ogni voce è un descrittore
// di font come quelli di backend/vetrina/head.py ({family, css, preload}).
//
// Le chiavi e i file CSS si leggono dai caricatori di src/vetrina/fonts.ts (una
// sola fonte): una riga `chiave: () => import('pacchetto/file.css')` per font.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { BODY_FONTS, HEADING_FONTS } from '../shared/src/vetrina/fonts.ts';

export const FONT_MAP_FILE = '.vite/vetrina-font.json';

// Archivo è il font del sito: lo importa main.tsx (è già nel CSS principale),
// quindi niente regole in linea, solo il preload.
const GIA_NEL_CSS = { body: { archivo: ['@fontsource-variable/archivo/wdth.css'] } };

/** Dal sorgente di fonts.ts: { heading: { chiave: [css...] }, body: {...} }. */
export function parseFontLoaders(source) {
    const tabelle = { heading: 'HEADING_FONT_LOADERS', body: 'BODY_FONT_LOADERS' };
    const out = {};
    for (const [tipo, nome] of Object.entries(tabelle)) {
        const inizio = source.indexOf(`export const ${nome}`);
        if (inizio < 0) throw new Error(`fonts.ts: manca ${nome}`);
        const fine = source.indexOf('\n};', inizio);
        const blocco = source.slice(inizio, fine);
        out[tipo] = {};
        for (const riga of blocco.split('\n')) {
            const m = riga.match(/^\s*'?([a-z0-9-]+)'?\s*:\s*(.*)$/);
            if (!m) continue;
            const file = [...m[2].matchAll(/import\('([^']+\.css)'\)/g)].map((x) => x[1]);
            if (file.length) out[tipo][m[1]] = file;
        }
    }
    return out;
}

const FACE_RE = /(?:\/\*[^*]*\*\/\s*)?@font-face\s*\{[^}]*\}/g;
const URL_RE = /url\((['"]?)\.\/files\/([^'")]+)\1\)/g;

/**
 * Le regole @font-face di un CSS di @fontsource con gli URL del bundle, e i
 * .woff2 latin da precaricare. `asset(nomeFile)` dà l'URL pubblico o null.
 * Una regola di un altro alfabeto con un file che manca (Vite mette in linea i
 * file piccoli) si salta: la aggiunge il CSS del font caricato dal sito. Null se
 * manca un file latin: meglio niente che un URL rotto.
 */
export function rewriteFontCss(css, asset) {
    let mancante = false;
    const preload = [];
    const regole = [];
    for (const regola of css.match(FACE_RE) ?? []) {
        let saltata = false;
        const latin = [];
        const pulita = regola.replace(/\/\*[^*]*\*\/\s*/, '').replace(URL_RE, (_, _q, file) => {
            const url = asset(file);
            if (!url) { saltata = true; return 'url()'; }
            // il sottoinsieme latin basta per l'italiano (accentate comprese)
            if (/\.woff2$/.test(file) && /-latin-/.test(file) && !/-latin-ext-/.test(file)) latin.push(url);
            return `url(${url})`;
        });
        if (saltata) {
            if (/-latin-/.test(regola) && !/-latin-ext-/.test(regola)) mancante = true;
            continue;
        }
        preload.push(...latin);
        regole.push(pulita.replace(/\s*\n\s*/g, ' '));
    }
    if (mancante || regole.length === 0) return null;
    return { css: regole.join('\n'), preload: [...new Set(preload)] };
}

/** Plugin Vite: scrive FONT_MAP_FILE alla fine della build. */
export default function vetrinaFontMap() {
    let base = '/';
    let root = '.';
    return {
        name: 'vetrina-font-map',
        apply: 'build',
        configResolved(config) {
            base = config.base || '/';
            root = config.root;
        },
        generateBundle(_options, bundle) {
            // file originale (node_modules/...) -> URL con hash
            const urls = new Map();
            for (const out of Object.values(bundle)) {
                if (out.type !== 'asset') continue;
                for (const orig of out.originalFileNames ?? []) {
                    urls.set(orig.replace(/\\/g, '/'), `${base}${out.fileName}`);
                }
            }
            const require = createRequire(path.join(root, 'package.json'));
            const loaders = parseFontLoaders(fs.readFileSync(path.join(root, 'src/vetrina/fonts.ts'), 'utf-8'));
            const famiglie = {
                heading: Object.fromEntries(HEADING_FONTS.map((f) => [f.key, f.family])),
                body: Object.fromEntries(BODY_FONTS.map((f) => [f.key, f.family])),
            };
            const mappa = { heading: {}, body: {} };
            for (const tipo of ['heading', 'body']) {
                for (const [chiave, family] of Object.entries(famiglie[tipo])) {
                    const voce = { family, css: '', preload: [] };
                    const daCaricare = loaders[tipo][chiave] ?? [];
                    const giaNelCss = GIA_NEL_CSS[tipo]?.[chiave] ?? [];
                    for (const modulo of [...daCaricare, ...giaNelCss]) {
                        const file = require.resolve(modulo);
                        const dir = path.relative(root, path.dirname(file)).replace(/\\/g, '/');
                        const r = rewriteFontCss(fs.readFileSync(file, 'utf-8'), (nome) => urls.get(`${dir}/files/${nome}`) ?? null);
                        if (!r) {
                            this.warn(`vetrina-font: file di ${modulo} non trovati nel bundle, ${chiave} senza preload`);
                            continue;
                        }
                        if (!giaNelCss.includes(modulo)) voce.css += (voce.css ? '\n' : '') + r.css;
                        voce.preload.push(...r.preload);
                    }
                    mappa[tipo][chiave] = voce;
                }
            }
            this.emitFile({ type: 'asset', fileName: FONT_MAP_FILE, source: JSON.stringify(mappa, null, 1) });
        },
    };
}
