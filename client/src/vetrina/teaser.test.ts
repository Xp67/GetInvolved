import { describe, expect, it } from 'vitest';
import type { Offer, OfferCategory } from '../biglietteria/types';
import { teaserFromOffer } from './teaser';

const cat = (over: Partial<OfferCategory>): OfferCategory => ({
    id: 1, name: 'Early bird', description: '', price_cents: 1500, tier_group: 'ingresso', sort_order: 0,
    on_sale: true, state: 'on_sale', remaining: 50, ...over,
});
const offer = (categories: OfferCategory[], over: Partial<Offer> = {}): Offer => ({
    event: {} as Offer['event'], sales_open: true, max_tickets_per_order: 4, sold_out: false, categories, ...over,
});

describe('teaserFromOffer', () => {
    it('fascia in vendita più economica', () => {
        const t = teaserFromOffer(offer([
            cat({ id: 1, name: 'Super early', price_cents: 1000, on_sale: false, state: 'sold_out', remaining: 0 }),
            cat({ id: 2, name: 'Early bird', price_cents: 1500, remaining: 3 }),
            cat({ id: 3, name: 'Privé', price_cents: 5000, tier_group: '' }),
        ]));
        expect(t).toEqual({ kind: 'on-sale', tierName: 'Early bird', priceFrom: expect.stringContaining('15,00'), lastFew: true, remaining: 3 });
    });
    it('vendite chiuse, esaurito, non ancora aperto', () => {
        expect(teaserFromOffer(offer([cat({})], { sales_open: false })).kind).toBe('closed');
        expect(teaserFromOffer(offer([cat({ on_sale: false, state: 'sold_out', remaining: 0 })])).kind).toBe('sold-out');
        expect(teaserFromOffer(offer([cat({ on_sale: false, state: 'not_started' })])).kind).toBe('not-open');
    });
});
