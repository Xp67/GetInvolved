// GET /api/chi-siamo/ (pubblica): la storia del gruppo, modificabile dal pannello.

import api from '../api';
import { isPreviewWindow } from '../vetrina/anteprimaReload';
import type { ChiSiamo, Tappa } from './types';

export async function fetchChiSiamo(): Promise<ChiSiamo> {
    // Nella finestra dell'anteprima del pannello niente cache del browser
    // (max-age=15): dopo un salvataggio la pagina si ricarica e deve vedere la modifica.
    const params = isPreviewWindow() ? { _: Date.now() } : undefined;
    const res = await api.get<ChiSiamo>('/api/chi-siamo/', { params });
    return normalizeChiSiamo(res.data);
}

/** Risposta pulita: campi mancanti a vuoto, tappe in ordine cronologico. */
export function normalizeChiSiamo(raw: Partial<ChiSiamo> | null | undefined): ChiSiamo {
    const intro = raw?.intro;
    const tappe = Array.isArray(raw?.tappe) ? raw!.tappe : [];
    return {
        intro: {
            titolo: intro?.titolo ?? '',
            testo: intro?.testo ?? '',
            immagine: intro?.immagine || null,
        },
        tappe: tappe
            .filter((t): t is Tappa => !!t && typeof t.id === 'number' && typeof t.anno === 'number')
            .map((t) => ({ ...t, tipo: t.tipo === 'brand' ? 'brand' : 'evento', titolo: t.titolo ?? '', testo: t.testo ?? '', luogo: t.luogo ?? '' }) as Tappa)
            .sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.id - b.id),
    };
}

function sortKey(t: Tappa): string {
    return t.data && /^\d{4}-\d{2}-\d{2}$/.test(t.data) ? t.data : `${String(t.anno).padStart(4, '0')}-00-00`;
}

/** Le tappe raggruppate per anno, nell'ordine in cui arrivano. */
export function groupByYear(tappe: Tappa[]): { anno: number; tappe: Tappa[] }[] {
    const groups: { anno: number; tappe: Tappa[] }[] = [];
    for (const t of tappe) {
        const last = groups[groups.length - 1];
        if (last && last.anno === t.anno) last.tappe.push(t);
        else groups.push({ anno: t.anno, tappe: [t] });
    }
    return groups;
}

/** Testo con paragrafi separati da una riga vuota. */
export function paragraphs(text: string): string[] {
    return text.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
}

/** "2024-10-31" -> "31 ottobre 2024". */
export function formatTappaDate(date: string | null): string {
    const m = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}
