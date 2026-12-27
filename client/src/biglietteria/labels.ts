import type { OrderStatus, TicketStatus } from './types';

type ChipColor = 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning';

export const TICKET_STATUS: Record<TicketStatus, { label: string; color: ChipColor }> = {
    valid: { label: 'Valido', color: 'success' },
    used: { label: 'Usato', color: 'default' },
    void: { label: 'Annullato', color: 'error' },
    refunded: { label: 'Rimborsato', color: 'warning' },
};

/** Biglietti vecchi senza `status`: si ricava da `is_checked_in`. */
export function ticketStatusOf(t: { status?: TicketStatus; is_checked_in?: boolean }): TicketStatus {
    if (t.status && t.status in TICKET_STATUS) return t.status;
    return t.is_checked_in ? 'used' : 'valid';
}

export const ORDER_STATUS: Record<OrderStatus, { label: string; color: ChipColor }> = {
    pending: { label: 'In attesa di pagamento', color: 'warning' },
    paid: { label: 'Pagato', color: 'success' },
    failed: { label: 'Pagamento non riuscito', color: 'error' },
    expired: { label: 'Prenotazione scaduta', color: 'default' },
    cancelled: { label: 'Annullato', color: 'default' },
    refunded: { label: 'Rimborsato', color: 'info' },
    partially_refunded: { label: 'Rimborsato in parte', color: 'info' },
    needs_refund: { label: 'Da rimborsare', color: 'warning' },
    booked: { label: 'Da pagare all’ingresso', color: 'info' },
};
