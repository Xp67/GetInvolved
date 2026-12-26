// Attesa della conferma del pagamento lato server (sezione 4.3):
// polling di GET orders/<id>/ finché lo stato non è finale.
// Il ritorno dalla pagina di pagamento NON vale come conferma.

import type { Order, OrderStatus } from './types';

export const FINAL_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
    'paid', 'failed', 'expired', 'cancelled', 'refunded', 'partially_refunded', 'needs_refund',
]);

export function isFinalStatus(status: OrderStatus): boolean {
    return FINAL_STATUSES.has(status);
}

export interface PollOptions {
    intervalMs?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    onUpdate?: (order: Order) => void;
    /** Ferma l'attesa anche senza stato finale (es. pagamento rifiutato: l'ordine resta `pending` con `last_payment_error`). */
    stopWhen?: (order: Order) => boolean;
    /** Per i test. */
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    now?: () => number;
}

export type PollResult =
    | { outcome: 'final'; order: Order }
    /** Ancora `pending` allo scadere del tempo: "pagamento in verifica". */
    | { outcome: 'timeout'; order: Order | null }
    /** `stopWhen` ha detto basta. */
    | { outcome: 'stopped'; order: Order }
    | { outcome: 'aborted'; order: Order | null };

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
}

/**
 * Chiama `fetchOrder` ogni `intervalMs` (default 2 s) per al massimo
 * `timeoutMs` (default 60 s). Gli errori di rete singoli non interrompono
 * l'attesa: si riprova al giro dopo.
 */
export async function pollOrderUntilFinal(
    fetchOrder: () => Promise<Order>,
    opts: PollOptions = {},
): Promise<PollResult> {
    const intervalMs = opts.intervalMs ?? 2000;
    const timeoutMs = opts.timeoutMs ?? 60000;
    const sleep = opts.sleep ?? defaultSleep;
    const now = opts.now ?? Date.now;
    const deadline = now() + timeoutMs;
    let last: Order | null = null;

    for (;;) {
        if (opts.signal?.aborted) return { outcome: 'aborted', order: last };
        try {
            const order = await fetchOrder();
            last = order;
            if (opts.signal?.aborted) return { outcome: 'aborted', order: last };
            opts.onUpdate?.(order);
            if (isFinalStatus(order.status)) return { outcome: 'final', order };
            if (opts.stopWhen?.(order)) return { outcome: 'stopped', order };
        } catch {
            // errore temporaneo: si riprova
        }
        if (now() + intervalMs > deadline) return { outcome: 'timeout', order: last };
        await sleep(intervalMs, opts.signal);
    }
}
