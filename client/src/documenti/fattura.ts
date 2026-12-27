// Dati per la fattura (app fatture del backend): stessi controlli del server
// (fatture/services.py, DatiFatturaSerializer), qui per dare l'errore subito.

export type TipoFattura = 'azienda' | 'privato';

export interface DatiFattura {
    tipo: TipoFattura;
    denominazione: string;
    partita_iva: string;
    codice_fiscale: string;
    codice_destinatario: string;
    pec: string;
    indirizzo: string;
    cap: string;
    comune: string;
    provincia: string;
    nazione: string;
}

export type ErroriFattura = Partial<Record<keyof DatiFattura, string>>;

export function fatturaVuota(tipo: TipoFattura = 'azienda'): DatiFattura {
    return {
        tipo, denominazione: '', partita_iva: '', codice_fiscale: '', codice_destinatario: '', pec: '',
        indirizzo: '', cap: '', comune: '', provincia: '', nazione: 'IT',
    };
}

const compatto = (v: string) => v.replace(/\s+/g, '').toUpperCase();

/** I dati come li manda il sito: spazi tolti, maiuscole dove servono, "IT" davanti alla P.IVA tolto. */
export function normalizzaFattura(d: DatiFattura): DatiFattura {
    let piva = compatto(d.partita_iva);
    if (piva.startsWith('IT')) piva = piva.slice(2);
    return {
        ...d,
        denominazione: d.denominazione.split(/\s+/).filter(Boolean).join(' '),
        partita_iva: d.tipo === 'azienda' ? piva : '',
        codice_fiscale: compatto(d.codice_fiscale),
        codice_destinatario: d.tipo === 'azienda' ? compatto(d.codice_destinatario) : '',
        pec: d.tipo === 'azienda' ? d.pec.trim() : '',
        indirizzo: d.indirizzo.trim(),
        cap: d.cap.trim(),
        comune: d.comune.trim(),
        provincia: compatto(d.provincia),
        nazione: compatto(d.nazione) || 'IT',
    };
}

export function validaFattura(input: DatiFattura): ErroriFattura {
    const d = normalizzaFattura(input);
    const e: ErroriFattura = {};
    const italia = d.nazione === 'IT';
    if (!d.denominazione) e.denominazione = d.tipo === 'azienda' ? 'Scrivi la ragione sociale.' : 'Scrivi nome e cognome.';
    if (d.tipo === 'azienda') {
        if (!d.partita_iva) e.partita_iva = 'Serve la partita IVA.';
        else if (italia && !/^\d{11}$/.test(d.partita_iva)) e.partita_iva = 'La partita IVA italiana ha 11 cifre.';
        if (d.codice_destinatario && !/^[A-Z0-9]{7}$/.test(d.codice_destinatario)) {
            e.codice_destinatario = 'Il codice destinatario ha 7 caratteri (lettere e cifre).';
        } else if (italia && !d.codice_destinatario && !d.pec) {
            e.codice_destinatario = 'Serve il codice destinatario o la PEC.';
        }
        if (d.pec && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.pec)) e.pec = 'PEC non valida.';
    } else if (italia && !/^[A-Z0-9]{16}$/.test(d.codice_fiscale)) {
        e.codice_fiscale = 'Il codice fiscale ha 16 caratteri.';
    }
    if (!d.indirizzo) e.indirizzo = 'Scrivi l’indirizzo.';
    if (!d.comune) e.comune = 'Scrivi il comune.';
    if (italia && !/^\d{5}$/.test(d.cap)) e.cap = 'Il CAP ha 5 cifre.';
    if (italia && !/^[A-Z]{2}$/.test(d.provincia)) e.provincia = 'Sigla, 2 lettere (es. TO).';
    return e;
}

export const haErrori = (e: ErroriFattura) => Object.keys(e).length > 0;

/** Errori del server (400: {campo: ["msg"]}, anche dentro `fattura` al checkout) → per campo. */
export function erroriDalServer(data: unknown): ErroriFattura {
    const src = (data && typeof data === 'object' && 'fattura' in data ? (data as { fattura: unknown }).fattura : data) as
        Record<string, unknown> | null;
    const out: ErroriFattura = {};
    if (!src || typeof src !== 'object') return out;
    for (const [k, v] of Object.entries(src)) {
        const msg = Array.isArray(v) ? v[0] : v;
        if (typeof msg === 'string' && k in fatturaVuota()) out[k as keyof DatiFattura] = msg;
        if (k === 'non_field_errors' && typeof msg === 'string') out.denominazione = msg;
    }
    return out;
}

export const STATO_FATTURA: Record<string, { label: string; color: 'default' | 'success' | 'warning' | 'error' | 'info' }> = {
    richiesta: { label: 'Fattura richiesta', color: 'info' },
    inviata: { label: 'Fattura in invio', color: 'info' },
    consegnata: { label: 'Fattura emessa', color: 'success' },
    scartata: { label: 'Dati da correggere', color: 'error' },
    emessa_fuori: { label: 'Fattura emessa', color: 'success' },
    annullata: { label: 'Richiesta annullata', color: 'default' },
};
