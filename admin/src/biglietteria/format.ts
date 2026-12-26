// Formati comuni: le API danno date ISO con fuso e importi in centesimi.

const TZ = 'Europe/Rome';

export function formatTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

export function formatDateTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

export function formatEuro(cents: number | null | undefined, currency = 'eur'): string {
    const value = (cents ?? 0) / 100;
    return value.toLocaleString('it-IT', { style: 'currency', currency: currency.toUpperCase() });
}

/** "12,50" o "12.50" -> 1250; null se non è un importo valido. */
export function parseEuroToCents(text: string): number | null {
    const clean = String(text || '').trim().replace(/\s|€/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
    return Math.round(parseFloat(clean) * 100);
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
    pending: 'In attesa di pagamento',
    paid: 'Pagato',
    failed: 'Non riuscito',
    expired: 'Scaduto',
    cancelled: 'Annullato',
    refunded: 'Rimborsato',
    partially_refunded: 'Rimborsato in parte',
    needs_refund: 'Da rimborsare',
};

export const TICKET_STATUS_LABELS: Record<string, string> = {
    valid: 'Valido',
    used: 'Entrato',
    void: 'Annullato',
    refunded: 'Rimborsato',
};
