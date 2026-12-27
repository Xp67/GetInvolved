import { describe, expect, it } from 'vitest';
import { pollOrderUntilFinal } from './polling';
import type { Order, OrderStatus } from './types';

const order = (status: OrderStatus) => ({ id: 'o1', status } as Order);

/** orologio finto: sleep fa avanzare il tempo senza aspettare */
function fakeClock() {
    let t = 0;
    return {
        now: () => t,
        sleep: async (ms: number) => { t += ms; },
    };
}

describe('pollOrderUntilFinal', () => {
    it('si ferma appena l’ordine risulta pagato', async () => {
        const seq: OrderStatus[] = ['pending', 'pending', 'paid'];
        let calls = 0;
        const clock = fakeClock();
        const updates: string[] = [];
        const r = await pollOrderUntilFinal(async () => order(seq[calls++]), {
            ...clock, onUpdate: (o) => updates.push(o.status),
        });
        expect(r.outcome).toBe('final');
        expect(r.order?.status).toBe('paid');
        expect(calls).toBe(3);
        expect(updates).toEqual(['pending', 'pending', 'paid']);
    });

    it('anche needs_refund e failed sono finali', async () => {
        for (const s of ['needs_refund', 'failed', 'expired', 'cancelled'] as OrderStatus[]) {
            const r = await pollOrderUntilFinal(async () => order(s), fakeClock());
            expect(r).toEqual({ outcome: 'final', order: order(s) });
        }
    });

    it('dopo 60 s ancora pending: timeout con l’ultimo ordine', async () => {
        let calls = 0;
        const r = await pollOrderUntilFinal(async () => { calls++; return order('pending'); },
            { ...fakeClock(), intervalMs: 2000, timeoutMs: 60000 });
        expect(r.outcome).toBe('timeout');
        expect(r.order?.status).toBe('pending');
        expect(calls).toBe(31); // t = 0, 2, ..., 60 s
    });

    it('gli errori di rete non fermano l’attesa', async () => {
        let calls = 0;
        const r = await pollOrderUntilFinal(async () => {
            calls++;
            if (calls < 3) throw new Error('rete');
            return order('paid');
        }, fakeClock());
        expect(r.outcome).toBe('final');
        expect(calls).toBe(3);
    });

    it('stopWhen: pagamento rifiutato, l’ordine resta pending con l’errore', async () => {
        let calls = 0;
        const r = await pollOrderUntilFinal(async () => {
            calls++;
            return { ...order('pending'), last_payment_error: calls >= 2 ? 'Carta rifiutata' : '' } as Order;
        }, { ...fakeClock(), stopWhen: (o) => !!o.last_payment_error });
        expect(r.outcome).toBe('stopped');
        expect(calls).toBe(2);
    });

    it('si interrompe con AbortSignal', async () => {
        const ctrl = new AbortController();
        let calls = 0;
        const r = await pollOrderUntilFinal(async () => {
            calls++;
            if (calls === 2) ctrl.abort();
            return order('pending');
        }, { ...fakeClock(), signal: ctrl.signal });
        expect(r.outcome).toBe('aborted');
        expect(calls).toBe(2);
    });
});
