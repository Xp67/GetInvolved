import { describe, expect, it } from 'vitest';
import { localDeadlineMs, reservationOpen, withLocalDeadline } from './clock';
import type { Order } from './types';

const base = { expires_at: '2027-10-31T20:30:00+01:00' } as Order;

describe('scadenza con l’orologio del server', () => {
    it('conta expires_in_seconds dal momento della risposta, non da expires_at', () => {
        // telefono avanti di un'ora: expires_at sembrerebbe già passato
        const received = new Date('2027-10-31T21:00:00+01:00').getTime();
        expect(localDeadlineMs({ ...base, expires_in_seconds: 600 }, received)).toBe(received + 600_000);
    });
    it('mai negativo', () => {
        expect(localDeadlineMs({ ...base, expires_in_seconds: -5 }, 1000)).toBe(1000);
    });
    it('senza expires_in_seconds ripiega su expires_at', () => {
        expect(localDeadlineMs(base, 0)).toBe(new Date(base.expires_at!).getTime());
        expect(localDeadlineMs({ ...base, expires_at: null }, 0)).toBeNull();
    });
    it('withLocalDeadline e reservationOpen', () => {
        const o = withLocalDeadline({ ...base, expires_in_seconds: 60 } as Order, 1_000);
        expect(o.local_expires_ms).toBe(61_000);
        expect(reservationOpen(o, 60_000)).toBe(true);
        expect(reservationOpen(o, 61_000)).toBe(false);
    });
});
