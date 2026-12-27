// Logica della linea del tempo di "Chi siamo", senza React (test in tests/unit/chisiamoTimeline.test.ts).

export interface TappaLike {
    id: number;
    anno: number;
    data: string | null;
    ordine: number;
}

/** Stesso ordine del server: anno, tappe senza data prima di quelle datate, data, ordine manuale, id. */
export function compareTappe(a: TappaLike, b: TappaLike): number {
    if (a.anno !== b.anno) return a.anno - b.anno;
    if (a.data !== b.data) {
        if (a.data === null) return -1;
        if (b.data === null) return 1;
        return a.data < b.data ? -1 : 1;
    }
    if (a.ordine !== b.ordine) return a.ordine - b.ordine;
    return a.id - b.id;
}

export function sortTappe<T extends TappaLike>(tappe: T[]): T[] {
    return [...tappe].sort(compareTappe);
}

/** "31 ottobre 2024" se c'è la data, altrimenti solo l'anno. */
export function quandoLabel(t: { anno: number; data: string | null }): string {
    if (!t.data) return String(t.anno);
    const [y, m, d] = t.data.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

export interface TappaForm {
    anno: string;
    data: string;
    titolo: string;
    testo: string;
    tipo: 'evento' | 'brand';
    luogo: string;
    pubblicata: boolean;
    ordine: string;
}

/** Errori del modulo, per campo (vuoto = valido). Regole uguali a quelle del server. */
export function validateTappa(form: TappaForm): Partial<Record<keyof TappaForm, string>> {
    const errors: Partial<Record<keyof TappaForm, string>> = {};
    const anno = Number(form.anno);
    const dataYear = /^\d{4}-\d{2}-\d{2}$/.test(form.data) ? Number(form.data.slice(0, 4)) : null;
    if (form.data && dataYear === null) errors.data = 'Data non valida.';
    if (!form.anno.trim()) {
        if (dataYear === null) errors.anno = 'Indica l\'anno.';
    } else if (!Number.isInteger(anno) || anno < 1900 || anno > 2100) {
        errors.anno = 'Anno tra 1900 e 2100.';
    } else if (dataYear !== null && dataYear !== anno) {
        errors.data = `La data è del ${dataYear}, l'anno della tappa è ${anno}.`;
    }
    if (!form.titolo.trim()) errors.titolo = 'Il titolo serve.';
    if (form.ordine.trim() && !/^\d+$/.test(form.ordine.trim())) errors.ordine = 'Un numero da 0 in su.';
    return errors;
}

/** Il modulo come FormData per POST/PATCH multipart. */
export function toFormData(values: Record<string, unknown>): FormData {
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) {
        if (value === undefined) continue;
        if (value === null) { form.append(key, ''); continue; }
        form.append(key, value instanceof Blob ? value : String(value));
    }
    return form;
}

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Controllo dell'immagine prima dell'upload (il server ricontrolla). */
export function imageProblem(file: { size: number; type: string }): string | null {
    if (!IMAGE_TYPES.includes(file.type)) return 'Formato non ammesso: usa JPG, PNG, WebP o GIF.';
    if (file.size > IMAGE_MAX_BYTES) return 'Immagine troppo grande: al massimo 5 MB.';
    return null;
}
