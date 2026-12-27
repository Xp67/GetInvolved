import { describe, expect, it } from 'vitest';
import { getTierChange, shouldKeepIdempotencyKey, toApiProblem } from './errors';
import { parseWalletResponse } from './api';

const axiosErr = (status: number, data: unknown) => ({ response: { status, data } });

describe('toApiProblem', () => {
    it('usa code e detail dell’API', () => {
        const p = toApiProblem(axiosErr(409, { code: 'sold_out', detail: 'Early bird esaurito.', category: 10, available: 0 }));
        expect(p).toMatchObject({ status: 409, code: 'sold_out', message: 'Early bird esaurito.' });
        expect(p.data.available).toBe(0);
    });
    it('detail mancante: messaggio italiano di riserva', () => {
        expect(toApiProblem(axiosErr(400, { code: 'codice_pr_invalid' })).message).toMatch(/codice PR/);
    });
    it('errori di validazione DRF in una riga', () => {
        const p = toApiProblem(axiosErr(400, { items: [{ holder_names: ['Campo obbligatorio.'] }] }));
        expect(p.code).toBe('validation');
        expect(p.message).toBe('Campo obbligatorio.');
    });
    it('rete assente', () => {
        expect(toApiProblem(new Error('Network Error'))).toMatchObject({ status: 0, code: 'network' });
    });
    it('401 e 500 senza corpo', () => {
        expect(toApiProblem(axiosErr(401, {})).code).toBe('unauthorized');
        expect(toApiProblem(axiosErr(504, '<html>')).code).toBe('server');
    });
});

describe('tier_changed', () => {
    it('estrae la nuova fascia e il nuovo prezzo', () => {
        const p = toApiProblem(axiosErr(409, {
            code: 'tier_changed', detail: 'La fascia è cambiata.', category: 10,
            current_category: { id: 11, name: 'Prevendita 1', price_cents: 2000 },
        }));
        expect(getTierChange(p)).toEqual({ category: 10, current: { id: 11, name: 'Prevendita 1', price_cents: 2000 } });
    });
    it('null per altri errori o corpo incompleto', () => {
        expect(getTierChange(toApiProblem(axiosErr(409, { code: 'sold_out' })))).toBeNull();
        expect(getTierChange(toApiProblem(axiosErr(409, { code: 'tier_changed' })))).toBeNull();
    });
});

describe('chiave di idempotenza', () => {
    it('si tiene solo se la risposta non è arrivata o per 5xx generici', () => {
        expect(shouldKeepIdempotencyKey(toApiProblem(new Error('x')))).toBe(true);
        expect(shouldKeepIdempotencyKey(toApiProblem(axiosErr(504, '')))).toBe(true);
        expect(shouldKeepIdempotencyKey(toApiProblem(axiosErr(502, { code: 'payment_unavailable' })))).toBe(false);
        expect(shouldKeepIdempotencyKey(toApiProblem(axiosErr(409, { code: 'tier_changed' })))).toBe(false);
        expect(shouldKeepIdempotencyKey(toApiProblem(axiosErr(400, { code: 'max_per_order' })))).toBe(false);
    });
});

describe('parseWalletResponse', () => {
    it('pulsante solo con un save_url https', () => {
        expect(parseWalletResponse(200, { available: true, save_url: 'https://pay.google.com/gp/v/save/abc' }))
            .toEqual({ kind: 'available', saveUrl: 'https://pay.google.com/gp/v/save/abc' });
        expect(parseWalletResponse(200, { available: true })).toEqual({ kind: 'hidden' });
        expect(parseWalletResponse(200, { save_url: 'javascript:alert(1)' })).toEqual({ kind: 'hidden' });
    });
    it('403 add-on inattivo: niente pulsante', () => {
        expect(parseWalletResponse(403, { available: false, code: 'addon_inactive' })).toEqual({ kind: 'hidden' });
    });
    it('503: temporaneamente non disponibile', () => {
        expect(parseWalletResponse(503, { available: true, code: 'wallet_unavailable', detail: 'Riprova' }))
            .toEqual({ kind: 'unavailable', detail: 'Riprova' });
    });
});
