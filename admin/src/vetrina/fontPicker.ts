// Logica del selettore dei font dell'allestimento (FontSourcePicker.tsx):
// fonti, testo e URL dell'anteprima di Google Fonts, controllo dell'indirizzo,
// campi da salvare. Niente React né import di @shared: la provano i test con
// `node --test` (tests/unit/vetrinaFontPicker.test.ts).
//
// Anteprime: il pannello è solo per lo staff, quindi qui (e solo qui) si chiede
// il CSS di anteprima a fonts.googleapis.com, con `text=` (pochi byte: solo le
// lettere del campione). Il sito pubblico non lo fa mai: usa i file che il
// server ha scaricato nei media.

export type FontKind = 'heading' | 'body';
export type FontSource = 'bundle' | 'google' | 'indirizzo';
export type PickerTab = 'consigliati' | 'google' | 'indirizzo';

export interface CatalogEntryLike {
    family: string;
    weights: number[];
    wght: [number, number] | null;
}

export interface CustomLike {
    id: number;
    family: string;
    source: 'google' | 'indirizzo' | string;
    license?: string;
}

export const GOOGLE_CSS2 = 'https://fonts.googleapis.com/css2';

export const CATEGORY_CHIPS: { value: string; label: string }[] = [
    { value: '', label: 'Tutte' },
    { value: 'display', label: 'Display e horror' },
    { value: 'serif', label: 'Serif' },
    { value: 'sans-serif', label: 'Sans serif' },
    { value: 'handwriting', label: 'Scritto a mano' },
    { value: 'monospace', label: 'Monospazio' },
];

export const SOURCE_LABELS: Record<FontSource, string> = {
    bundle: 'Consigliati',
    google: 'Google Fonts',
    indirizzo: 'Da indirizzo',
};

export const LICENSE_NOTE = 'Usa solo font di cui hai la licenza.';

/** Le lettere del campione, una volta sola (per `text=` di Google Fonts). */
export function uniqueChars(text: string): string {
    return [...new Set([...text])].join('');
}

/** Il peso dell'anteprima: 400 se c'è, poi 700, poi il più vicino a 400 (come il server). */
export function previewWeight(entry: CatalogEntryLike): number {
    const w = entry.weights ?? [];
    if (w.includes(400) || (entry.wght && entry.wght[0] <= 400 && 400 <= entry.wght[1])) return 400;
    if (w.includes(700)) return 700;
    if (w.length) return w.reduce((best, x) => (Math.abs(x - 400) < Math.abs(best - 400) ? x : best), w[0]);
    return entry.wght ? Math.max(entry.wght[0], Math.min(400, entry.wght[1])) : 400;
}

/** CSS di anteprima di una famiglia di Google Fonts, solo con le lettere di `text`. */
export function previewCssUrl(entry: CatalogEntryLike, text: string): string {
    const family = encodeURIComponent(entry.family).replace(/%20/g, '+');
    const chars = encodeURIComponent(uniqueChars(text));
    return `${GOOGLE_CSS2}?family=${family}:wght@${previewWeight(entry)}&text=${chars}&display=swap`;
}

/** La famiglia CSS per l'anteprima di Google (nome vero, ripiego secondo l'uso). */
export function previewFamily(family: string, kind: FontKind): string {
    const safe = family.replace(/["\\;{}<>]/g, '');
    return `"${safe}", ${kind === 'body' ? 'system-ui, sans-serif' : 'Impact, system-ui, sans-serif'}`;
}

/** Controllo rapido dell'indirizzo prima di mandarlo (il server rifà tutti i controlli). */
export function checkFontUrl(value: string): string | null {
    const url = value.trim();
    if (!url) return 'Scrivi l\'indirizzo del font o del CSS.';
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return 'Indirizzo non valido.';
    }
    if (parsed.protocol !== 'https:') return 'Serve un indirizzo https://.';
    if (parsed.username || parsed.password) return 'Niente nome utente o password nell\'indirizzo.';
    return null;
}

/** Che font è scelto e da dove viene, per la riga "Scelto: …". */
export function currentChoice(
    key: string, keyLabel: string | undefined, custom: CustomLike | null | undefined,
): { name: string; source: FontSource; sourceLabel: string; license: string } {
    if (custom) {
        const source: FontSource = custom.source === 'google' ? 'google' : 'indirizzo';
        return { name: custom.family, source, sourceLabel: SOURCE_LABELS[source], license: custom.license || '' };
    }
    return { name: keyLabel || key, source: 'bundle', sourceLabel: SOURCE_LABELS.bundle, license: '' };
}

/** La scheda da aprire: quella della fonte del font scelto. */
export function initialTab(custom: CustomLike | null | undefined): PickerTab {
    if (!custom) return 'consigliati';
    return custom.source === 'google' ? 'google' : 'indirizzo';
}

/** I campi del PATCH del tema per un uso: la chiave e il font scaricato ('' = nessuno). */
export function fontFields(kind: FontKind, key: string, custom: CustomLike | null | undefined): Record<string, string | number> {
    const prefix = kind === 'heading' ? 'heading_font' : 'body_font';
    return { [prefix]: key, [`${prefix}_custom`]: custom ? custom.id : '' };
}

/** "1,2 MB" / "240 kB" per la dimensione dei file scaricati. */
export function formatSize(bytes: number): string {
    if (!bytes || bytes < 0) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}
