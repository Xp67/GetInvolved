// Errori delle API della biglietteria: `{"code", "detail", ...extra}` (sezione 2).
// Il frontend decide sul `code` e mostra `detail`.

export interface ApiProblem {
    /** Stato HTTP, 0 se la richiesta non ha avuto risposta (rete). */
    status: number;
    /** `code` dell'API, o un codice locale (`network`, `unauthorized`, `validation`, `unknown`). */
    code: string;
    /** Messaggio da mostrare all'utente, in italiano. */
    message: string;
    /** Corpo della risposta, per i campi extra (`current_category`, `available`, ...). */
    data: Record<string, unknown>;
}

const FALLBACK_MESSAGES: Record<string, string> = {
    network: 'Connessione assente o instabile. Controlla la rete e riprova.',
    unauthorized: 'La sessione è scaduta. Accedi di nuovo per continuare.',
    forbidden: 'Non hai il permesso per questa operazione.',
    not_found: 'Non trovato.',
    holder_names_required: 'Scrivi il nome del titolare per ogni biglietto.',
    holder_name_too_long: 'Un nome del titolare è troppo lungo (massimo 120 caratteri).',
    invalid_quantity: 'Quantità non valida.',
    max_per_order: 'Hai scelto più biglietti di quanti se ne possono comprare in un solo ordine.',
    codice_pr_invalid: 'Il codice PR non è valido. Correggilo o cancellalo.',
    idempotency_key_required: 'Errore interno della pagina. Ricarica e riprova.',
    event_not_found: 'Evento non trovato.',
    category_not_found: 'Questo tipo di biglietto non esiste più.',
    sales_closed: 'Le vendite per questo evento sono chiuse.',
    tier_changed: 'La fascia di prezzo è cambiata mentre sceglievi.',
    sold_out: 'Biglietti esauriti.',
    not_on_sale: 'Questo biglietto non è in vendita in questo momento.',
    not_enough_left: 'Non restano abbastanza biglietti.',
    capacity_reached: 'È stata raggiunta la capienza dell’evento.',
    too_many_pending: 'Hai già un ordine in attesa di pagamento per questo evento: completalo o annullalo.',
    idempotency_mismatch: 'Il carrello è cambiato rispetto al tentativo precedente. Premi di nuovo per continuare.',
    payment_unavailable: 'Il servizio di pagamento non risponde. Riprova tra qualche istante.',
    not_pending: 'Questo ordine non è più in attesa di pagamento.',
    no_tickets: 'Questo ordine non ha biglietti validi.',
    mixed_payment_modes: 'I biglietti da pagare all’ingresso si prenotano in un ordine a parte.',
    too_many_bookings: 'Hai già prenotato il massimo dei biglietti da pagare all’ingresso.',
    already_used: 'Un biglietto della prenotazione è già entrato: chiedi all’organizzatore.',
    validation: 'Alcuni dati non sono validi. Controlla e riprova.',
    server: 'Errore del server. Riprova tra qualche istante.',
    unknown: 'Qualcosa è andato storto. Riprova.',
};

export function fallbackMessage(code: string): string {
    return FALLBACK_MESSAGES[code] ?? FALLBACK_MESSAGES.unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Messaggi di validazione DRF `{"campo": ["messaggio"]}` in una riga. */
function flattenDrfErrors(data: Record<string, unknown>): string {
    const parts: string[] = [];
    const walk = (v: unknown) => {
        if (typeof v === 'string') parts.push(v);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (isRecord(v)) Object.values(v).forEach(walk);
    };
    walk(data);
    return parts.join(' ');
}

/** Converte un errore di axios (o qualsiasi cosa) in un ApiProblem. */
export function toApiProblem(err: unknown): ApiProblem {
    const e = err as { response?: { status?: number; data?: unknown }; request?: unknown; message?: string };
    const response = e?.response;
    if (!response) {
        return { status: 0, code: 'network', message: fallbackMessage('network'), data: {} };
    }
    const status = response.status ?? 0;
    const data = isRecord(response.data) ? response.data : {};
    const apiCode = typeof data.code === 'string' ? data.code : '';
    const detail = typeof data.detail === 'string' ? data.detail : '';

    if (apiCode) {
        return { status, code: apiCode, message: detail || fallbackMessage(apiCode), data };
    }
    if (status === 401) return { status, code: 'unauthorized', message: fallbackMessage('unauthorized'), data };
    if (status === 403) return { status, code: 'forbidden', message: detail || fallbackMessage('forbidden'), data };
    if (status === 404) return { status, code: 'not_found', message: detail || fallbackMessage('not_found'), data };
    if (status === 400) {
        const flat = flattenDrfErrors(data);
        return { status, code: 'validation', message: flat || fallbackMessage('validation'), data };
    }
    if (status >= 500) return { status, code: 'server', message: fallbackMessage('server'), data };
    return { status, code: 'unknown', message: detail || fallbackMessage('unknown'), data };
}

export interface TierChange {
    category: number;
    current: { id: number; name: string; price_cents: number };
}

export function getTierChange(p: ApiProblem): TierChange | null {
    if (p.code !== 'tier_changed') return null;
    const cur = p.data.current_category;
    if (!isRecord(cur) || typeof cur.id !== 'number') return null;
    return {
        category: Number(p.data.category),
        current: {
            id: cur.id,
            name: typeof cur.name === 'string' ? cur.name : 'Nuova fascia',
            price_cents: typeof cur.price_cents === 'number' ? cur.price_cents : 0,
        },
    };
}

/** Errori del checkout per cui ha senso ricaricare l'offerta (posti o fasce cambiati). */
export const OFFER_STALE_CODES = new Set([
    'tier_changed', 'sold_out', 'not_on_sale', 'not_enough_left', 'capacity_reached', 'category_not_found', 'sales_closed',
]);

/**
 * La stessa chiave di idempotenza si riusa solo se la richiesta non ha avuto
 * risposta (rete caduta, timeout): il server potrebbe aver creato l'ordine.
 * Dopo una risposta d'errore il tentativo è chiuso e ne serve una nuova
 * (per `payment_unavailable` la documentazione lo chiede esplicitamente).
 */
export function shouldKeepIdempotencyKey(p: ApiProblem): boolean {
    if (p.status === 0) return true;
    // 5xx generico (proxy, timeout): l'ordine potrebbe esistere, riprovare con la stessa chiave è sicuro.
    return p.status >= 500 && p.code !== 'payment_unavailable';
}
