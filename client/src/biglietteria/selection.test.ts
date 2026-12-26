import { describe, expect, it } from 'vitest';
import {
    buildCheckoutRequest, clampToOffer, emptySelection, hasErrors, loadDraft, maxSelectable, moveCategory,
    saveDraft, setHolderName, setQuantity, subtotalCents, totalQuantity, validateSelection, DRAFT_MAX_AGE_MS,
} from './selection';
import type { Offer, OfferCategory } from './types';

const cat = (id: number, over: Partial<OfferCategory> = {}): OfferCategory => ({
    id, name: `Cat ${id}`, description: '', price_cents: 1500, tier_group: 'ingresso', sort_order: id,
    on_sale: true, state: 'on_sale', remaining: 10, ...over,
});

const offer = (cats: OfferCategory[], max = 4): Offer => ({
    event: { id: 3, title: 'Halloween 2027', location: '', start: null, end: null },
    sales_open: true, max_tickets_per_order: max, sold_out: false, categories: cats,
});

describe('selezione dei biglietti', () => {
    it('limite per ordine condiviso tra le fasce e limite dei posti rimasti', () => {
        const o = offer([cat(10, { remaining: 2 }), cat(13, { tier_group: '', price_cents: 5000 })], 4);
        let s = setQuantity(emptySelection(), 10, 2);
        expect(maxSelectable(o.categories[0], s, o)).toBe(2);
        expect(maxSelectable(o.categories[1], s, o)).toBe(2);
        s = setQuantity(s, 13, 2);
        expect(totalQuantity(s)).toBe(4);
        expect(subtotalCents(s, o)).toBe(2 * 1500 + 2 * 5000);
        expect(maxSelectable(o.categories[1], s, o)).toBe(2);
    });
    it('fasce non in vendita: zero', () => {
        const o = offer([cat(11, { on_sale: false, state: 'waiting' }), cat(12, { state: 'sold_out', remaining: 0, on_sale: false })]);
        expect(maxSelectable(o.categories[0], emptySelection(), o)).toBe(0);
        expect(maxSelectable(o.categories[1], emptySelection(), o)).toBe(0);
    });
    it('un nome per ogni biglietto, non vuoto e non oltre 120 caratteri', () => {
        const o = offer([cat(10)]);
        let s = setQuantity(emptySelection(), 10, 2);
        s = setHolderName(s, 10, 0, 'Mario Rossi');
        let e = validateSelection(s, o);
        expect(e.names).toEqual({ '10:1': expect.any(String) });
        s = setHolderName(s, 10, 1, 'x'.repeat(121));
        e = validateSelection(s, o);
        expect(e.names['10:1']).toMatch(/120/);
        s = setHolderName(s, 10, 1, ' Anna Bianchi ');
        expect(hasErrors(validateSelection(s, o))).toBe(false);
        expect(validateSelection(emptySelection(), o).general).toBeTruthy();
    });
    it('richiesta di checkout come da documentazione', () => {
        let s = setQuantity(emptySelection('mario10'), 10, 2);
        s = setHolderName(setHolderName(s, 10, 0, ' Mario Rossi'), 10, 1, 'Anna Bianchi');
        expect(buildCheckoutRequest(3, s, 'k-1')).toEqual({
            event: 3, idempotency_key: 'k-1', codice_pr: 'MARIO10',
            items: [{ category: 10, quantity: 2, holder_names: ['Mario Rossi', 'Anna Bianchi'] }],
        });
    });
    it('ridurre la quantità tiene i primi nomi', () => {
        let s = setQuantity(emptySelection(), 10, 3);
        s = setHolderName(setHolderName(s, 10, 0, 'A'), 10, 1, 'B');
        s = setQuantity(s, 10, 1);
        expect(s.names[10]).toEqual(['A']);
        s = setQuantity(s, 10, 0);
        expect(s.quantities[10]).toBeUndefined();
    });
    it('tier_changed: quantità e nomi passano alla nuova fascia', () => {
        let s = setQuantity(emptySelection(), 10, 2);
        s = setHolderName(setHolderName(s, 10, 0, 'A'), 10, 1, 'B');
        s = moveCategory(s, 10, 11);
        expect(s.quantities).toEqual({ 11: 2 });
        expect(s.names).toEqual({ 11: ['A', 'B'] });
    });
    it('offerta aggiornata: la selezione si adatta ai posti rimasti', () => {
        let s = setQuantity(emptySelection(), 10, 3);
        s = setHolderName(s, 10, 0, 'A');
        s = setQuantity(s, 13, 1);
        const o = offer([cat(10, { remaining: 2 }), cat(13, { state: 'ended', on_sale: false })]);
        const c = clampToOffer(s, o);
        expect(c.quantities).toEqual({ 10: 2 });
        expect(c.names[10]).toEqual(['A', '']);
    });
});

describe('bozza per il login', () => {
    const mem = () => {
        const m = new Map<string, string>();
        return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    };
    it('si ritrova uguale e scade dopo 2 ore', () => {
        const st = mem();
        const s = setHolderName(setQuantity(emptySelection('PR1'), 10, 1), 10, 0, 'Mario');
        saveDraft(3, s, st, 0);
        expect(loadDraft(3, st, 1000)).toEqual(s);
        expect(loadDraft(4, st, 1000)).toBeNull();
        expect(loadDraft(3, st, DRAFT_MAX_AGE_MS + 1)).toBeNull();
    });
    it('storage assente: nessun errore', () => {
        expect(() => saveDraft(3, emptySelection(), null)).not.toThrow();
        expect(loadDraft(3, null)).toBeNull();
    });
});
