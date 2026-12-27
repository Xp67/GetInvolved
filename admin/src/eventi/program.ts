// Programma della serata nell'editor dell'evento (docs/VETRINA.md, "Programma della
// serata"): righe ora/titolo/testo, ordinate a mano. Logica pura, testata in
// tests/unit/programma.test.ts. Si salva con PUT /api/event/<id>/program/, che
// riscrive l'intera lista nell'ordine inviato.

/** Come arriva dal server (campo `program` dell'evento). */
export interface ProgramItem {
    id: number;
    time: string;
    title: string;
    text: string;
    order: number;
}

/** Riga del modulo: `key` stabile per React anche per le righe nuove. */
export interface ProgramRow {
    key: string;
    time: string;
    title: string;
    text: string;
}

export const PROGRAM_MAX_ITEMS = 30;
export const PROGRAM_TITLE_MAX = 120;
export const PROGRAM_TEXT_MAX = 500;

let seq = 0;
const newKey = () => `nuova-${++seq}`;

export function rowsFromProgram(items: ProgramItem[] | null | undefined): ProgramRow[] {
    return [...(items ?? [])]
        .sort((a, b) => a.order - b.order || a.id - b.id)
        .map((i) => ({ key: `riga-${i.id}`, time: (i.time ?? '').slice(0, 5), title: i.title ?? '', text: i.text ?? '' }));
}

export function addRow(rows: ProgramRow[]): ProgramRow[] {
    if (rows.length >= PROGRAM_MAX_ITEMS) return rows;
    return [...rows, { key: newKey(), time: '', title: '', text: '' }];
}

export function removeRow(rows: ProgramRow[], index: number): ProgramRow[] {
    return rows.filter((_, i) => i !== index);
}

/** Sposta la riga `index` di `delta` posizioni (-1 su, +1 giù); fuori dai bordi non fa niente. */
export function moveRow(rows: ProgramRow[], index: number, delta: number): ProgramRow[] {
    const to = index + delta;
    if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows;
    const next = [...rows];
    const [row] = next.splice(index, 1);
    next.splice(to, 0, row);
    return next;
}

export function updateRow(rows: ProgramRow[], index: number, patch: Partial<Omit<ProgramRow, 'key'>>): ProgramRow[] {
    return rows.map((r, i) => (i === index ? { ...r, ...patch } : r));
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Errori per riga (stesse regole del server): mappa key -> campo -> messaggio. */
export function validateRows(rows: ProgramRow[]): Record<string, Partial<Record<'time' | 'title' | 'text', string>>> {
    const errors: Record<string, Partial<Record<'time' | 'title' | 'text', string>>> = {};
    for (const r of rows) {
        const e: Partial<Record<'time' | 'title' | 'text', string>> = {};
        if (!TIME_RE.test(r.time)) e.time = "Scrivi l'ora come 22:00.";
        if (!r.title.trim()) e.title = 'Il titolo è obbligatorio.';
        else if (r.title.trim().length > PROGRAM_TITLE_MAX) e.title = `Al massimo ${PROGRAM_TITLE_MAX} caratteri.`;
        if (r.text.trim().length > PROGRAM_TEXT_MAX) e.text = `Al massimo ${PROGRAM_TEXT_MAX} caratteri.`;
        if (Object.keys(e).length) errors[r.key] = e;
    }
    return errors;
}

export function toPayload(rows: ProgramRow[]): { program: { time: string; title: string; text: string }[] } {
    return { program: rows.map((r) => ({ time: r.time, title: r.title.trim(), text: r.text.trim() })) };
}

/** Il modulo è diverso da quanto salvato? */
export function isDirty(rows: ProgramRow[], saved: ProgramItem[] | null | undefined): boolean {
    return JSON.stringify(toPayload(rows)) !== JSON.stringify(toPayload(rowsFromProgram(saved)));
}
