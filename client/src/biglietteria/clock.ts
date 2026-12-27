// Scadenza della prenotazione misurata con l'orologio del server.
//
// L'orologio del telefono può essere avanti o indietro di minuti: il conto
// alla rovescia parte da `expires_in_seconds` (calcolato dal server) nel
// momento in cui arriva la risposta, e lo tiene come istante locale in
// `local_expires_ms`. Se il server non lo manda si ripiega su `expires_at`.

import type { Order } from './types';

export function localDeadlineMs(
    order: Pick<Order, 'expires_at'> & { expires_in_seconds?: number | null },
    receivedAt: number = Date.now(),
): number | null {
    const seconds = order.expires_in_seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
        return receivedAt + Math.max(0, seconds) * 1000;
    }
    if (order.expires_at) {
        const ms = new Date(order.expires_at).getTime();
        return Number.isFinite(ms) ? ms : null;
    }
    return null;
}

/** Aggiunge `local_expires_ms` a un ordine appena ricevuto dal server. */
export function withLocalDeadline<T extends Order>(order: T, receivedAt: number = Date.now()): T {
    if (!order || typeof order !== 'object') return order;
    return { ...order, local_expires_ms: localDeadlineMs(order, receivedAt) };
}

/** Prenotazione ancora valida per l'orologio locale corretto. */
export function reservationOpen(order: Order, now: number = Date.now()): boolean {
    const deadline = order.local_expires_ms ?? localDeadlineMs(order, now);
    return deadline === null || deadline > now;
}
