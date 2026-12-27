// Dall'offerta della biglietteria al riassunto del biglietto nella pagina Evento.

import { formatCents } from '../biglietteria/format';
import { isBuyable } from '../biglietteria/selection';
import type { Offer } from '../biglietteria/types';
import type { TicketTeaser } from './ShowcaseView';

/** Fascia più economica in vendita, oppure perché non si compra. */
export function teaserFromOffer(offer: Offer, currency?: string): TicketTeaser {
    if (!offer.sales_open) return { kind: 'closed' };
    const buyable = offer.categories.filter(isBuyable);
    if (buyable.length === 0) {
        if (offer.sold_out || offer.categories.every((c) => c.state === 'sold_out' || c.state === 'ended')) {
            return { kind: 'sold-out' };
        }
        return { kind: 'not-open' };
    }
    const cheapest = buyable.reduce((a, b) => (b.price_cents < a.price_cents ? b : a));
    return {
        kind: 'on-sale',
        tierName: cheapest.name,
        priceFrom: formatCents(cheapest.price_cents, currency),
        lastFew: cheapest.remaining <= 10,
        remaining: cheapest.remaining,
    };
}
