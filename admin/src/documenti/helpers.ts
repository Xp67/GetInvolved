// Funzioni pure delle sezioni "documenti" del pannello (fatture, bonifici,
// liberatorie, spese): importi, date, toni degli stati. Testate in tests/unit/documenti.test.ts.

export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral';

/** "23,40", "23.4", "€ 1.234,50" -> centesimi; null se non è un importo positivo valido. */
export function euroToCents(text: string): number | null {
    let s = String(text ?? '').trim().replace(/\s|€/g, '');
    if (!s) return null;
    // con la virgola decimale i punti sono migliaia (1.234,50)
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const cents = Math.round(parseFloat(s) * 100);
    return cents > 0 ? cents : null;
}

/** Centesimi -> "23,40" per un campo di testo. */
export function centsToInput(cents: number | null | undefined): string {
    if (cents === null || cents === undefined) return '';
    return (cents / 100).toFixed(2).replace('.', ',');
}

export function formatEuro(cents: number | null | undefined, currency = 'EUR'): string {
    return ((cents ?? 0) / 100).toLocaleString('it-IT', { style: 'currency', currency: (currency || 'EUR').toUpperCase() });
}

export function formatDate(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' });
}

/** Giorni interi da oggi a `iso` (negativi se passato); null se manca. */
export function daysUntil(iso: string | null | undefined, now: Date = new Date()): number | null {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return Math.floor((d.getTime() - now.getTime()) / 86_400_000);
}

const FATTURA_TONE: Record<string, Tone> = {
    richiesta: 'warn', inviata: 'info', consegnata: 'ok', scartata: 'danger', emessa_fuori: 'ok', annullata: 'neutral',
};
const MOVIMENTO_TONE: Record<string, Tone> = {
    abbinato: 'ok', da_verificare: 'danger', non_trovato: 'warn', ignorato: 'neutral',
};
const LIBERATORIA_TONE: Record<string, Tone> = {
    da_firmare: 'warn', inviata: 'info', caricata: 'warn', firmata: 'ok', rifiutata: 'danger',
};
const ORDINE_TONE: Record<string, Tone> = {
    pending: 'warn', expired: 'neutral', paid: 'ok', needs_refund: 'danger', cancelled: 'neutral', failed: 'neutral',
};

export function toneFattura(stato: string): Tone { return FATTURA_TONE[stato] ?? 'neutral'; }
export function toneMovimento(esito: string): Tone { return MOVIMENTO_TONE[esito] ?? 'neutral'; }
export function toneLiberatoria(stato: string | null | undefined): Tone { return stato ? LIBERATORIA_TONE[stato] ?? 'neutral' : 'danger'; }
export function toneOrdine(stato: string): Tone { return ORDINE_TONE[stato] ?? 'neutral'; }

/** IBAN leggibile a gruppi di 4. */
export function formatIban(iban: string | null | undefined): string {
    return String(iban ?? '').replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

/** P.IVA o codice fiscale, quello che c'è. */
export function idFiscale(r: { partita_iva?: string; codice_fiscale?: string }): string {
    if (r.partita_iva) return `P.IVA ${r.partita_iva}`;
    if (r.codice_fiscale) return `CF ${r.codice_fiscale}`;
    return '';
}
