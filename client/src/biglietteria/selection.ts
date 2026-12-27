// Selezione dei biglietti nella pagina evento: quantità per fascia, nomi dei
// titolari, codice PR. Logica pura, così si prova senza browser.

import type { CheckoutRequest, Offer, OfferCategory } from './types';

export const HOLDER_NAME_MAX = 120;

export interface Selection {
    /** quantità per id di categoria */
    quantities: Record<number, number>;
    /** nomi dei titolari per id di categoria, uno per biglietto */
    names: Record<number, string[]>;
    codicePr: string;
}

export const emptySelection = (codicePr = ''): Selection => ({ quantities: {}, names: {}, codicePr });

export function totalQuantity(sel: Selection): number {
    return Object.values(sel.quantities).reduce((a, b) => a + (b > 0 ? b : 0), 0);
}

export function subtotalCents(sel: Selection, offer: Offer): number {
    return offer.categories.reduce((sum, c) => sum + (sel.quantities[c.id] ?? 0) * c.price_cents, 0);
}

export function isBuyable(cat: OfferCategory): boolean {
    return cat.on_sale && cat.state === 'on_sale' && cat.remaining > 0;
}

/** Quanti biglietti di `cat` si possono ancora scegliere, dati gli altri già scelti. */
export function maxSelectable(cat: OfferCategory, sel: Selection, offer: Offer): number {
    if (!isBuyable(cat) || !offer.sales_open) return 0;
    const others = totalQuantity(sel) - (sel.quantities[cat.id] ?? 0);
    const perOrder = offer.max_tickets_per_order > 0 ? offer.max_tickets_per_order : Infinity;
    return Math.max(0, Math.min(cat.remaining, perOrder - others));
}

export function setQuantity(sel: Selection, catId: number, qty: number): Selection {
    const q = Math.max(0, Math.floor(qty));
    const names = [...(sel.names[catId] ?? [])];
    while (names.length < q) names.push('');
    names.length = q;
    const quantities = { ...sel.quantities };
    const allNames = { ...sel.names };
    if (q === 0) {
        delete quantities[catId];
        delete allNames[catId];
    } else {
        quantities[catId] = q;
        allNames[catId] = names;
    }
    return { ...sel, quantities, names: allNames };
}

export function setHolderName(sel: Selection, catId: number, index: number, value: string): Selection {
    const names = [...(sel.names[catId] ?? [])];
    names[index] = value;
    return { ...sel, names: { ...sel.names, [catId]: names } };
}

/** Sposta quantità e nomi su un'altra fascia (risposta `tier_changed`). */
export function moveCategory(sel: Selection, fromId: number, toId: number): Selection {
    if (fromId === toId) return sel;
    const qFrom = sel.quantities[fromId] ?? 0;
    const qTo = sel.quantities[toId] ?? 0;
    const quantities = { ...sel.quantities };
    const names = { ...sel.names };
    delete quantities[fromId];
    delete names[fromId];
    if (qFrom + qTo > 0) {
        quantities[toId] = qFrom + qTo;
        names[toId] = [...(sel.names[toId] ?? []), ...(sel.names[fromId] ?? [])];
    }
    return { ...sel, quantities, names };
}

/** Toglie dalla selezione ciò che l'offerta nuova non permette più (fasce chiuse, posti scesi). */
export function clampToOffer(sel: Selection, offer: Offer): Selection {
    let next: Selection = { ...sel, quantities: {}, names: {} };
    for (const cat of offer.categories) {
        const wanted = sel.quantities[cat.id] ?? 0;
        if (wanted <= 0) continue;
        const allowed = Math.min(wanted, maxSelectable(cat, next, offer));
        if (allowed > 0) {
            next = { ...next, names: { ...next.names, [cat.id]: sel.names[cat.id] ?? [] } };
            next = setQuantity(next, cat.id, allowed); // tiene i nomi già scritti, taglia o aggiunge vuoti
        }
    }
    return next;
}

export interface SelectionErrors {
    general?: string;
    /** chiave `${catId}:${index}` */
    names: Record<string, string>;
}

export function nameKey(catId: number, index: number): string {
    return `${catId}:${index}`;
}

export function validateSelection(sel: Selection, offer: Offer): SelectionErrors {
    const errors: SelectionErrors = { names: {} };
    const total = totalQuantity(sel);
    if (total === 0) {
        errors.general = 'Scegli almeno un biglietto.';
        return errors;
    }
    if (offer.max_tickets_per_order > 0 && total > offer.max_tickets_per_order) {
        errors.general = `Puoi comprare al massimo ${offer.max_tickets_per_order} biglietti per ordine.`;
    }
    for (const [idStr, qty] of Object.entries(sel.quantities)) {
        const catId = Number(idStr);
        const names = sel.names[catId] ?? [];
        for (let i = 0; i < qty; i++) {
            const n = (names[i] ?? '').trim();
            if (!n) errors.names[nameKey(catId, i)] = 'Scrivi nome e cognome del titolare.';
            else if (n.length > HOLDER_NAME_MAX) errors.names[nameKey(catId, i)] = `Massimo ${HOLDER_NAME_MAX} caratteri.`;
        }
    }
    return errors;
}

export function hasErrors(e: SelectionErrors): boolean {
    return !!e.general || Object.keys(e.names).length > 0;
}

export function buildCheckoutRequest(eventId: number, sel: Selection, idempotencyKey: string): CheckoutRequest {
    const items = Object.entries(sel.quantities)
        .filter(([, q]) => q > 0)
        .map(([idStr, quantity]) => {
            const category = Number(idStr);
            return {
                category,
                quantity,
                holder_names: (sel.names[category] ?? []).slice(0, quantity).map((n) => n.trim()),
            };
        });
    return { event: eventId, items, idempotency_key: idempotencyKey, codice_pr: sel.codicePr.trim().toUpperCase() };
}

// --- Bozza della selezione, per tornare dalla pagina di login senza perderla ---

const DRAFT_PREFIX = 'gi_checkout_draft:';
export const DRAFT_MAX_AGE_MS = 2 * 60 * 60 * 1000;

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function safeSessionStorage(): KV | null {
    try {
        if (typeof window === 'undefined' || !window.sessionStorage) return null;
        const probe = '__gi_probe__';
        window.sessionStorage.setItem(probe, '1');
        window.sessionStorage.removeItem(probe);
        return window.sessionStorage;
    } catch {
        return null;
    }
}

export function saveDraft(eventId: number, sel: Selection, storage: KV | null, now = Date.now()): void {
    if (!storage) return;
    try {
        storage.setItem(DRAFT_PREFIX + eventId, JSON.stringify({ ts: now, sel }));
    } catch {
        // spazio pieno o storage bloccato: pazienza, si riparte da zero
    }
}

export function loadDraft(eventId: number, storage: KV | null, now = Date.now()): Selection | null {
    if (!storage) return null;
    try {
        const raw = storage.getItem(DRAFT_PREFIX + eventId);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { ts?: number; sel?: Selection };
        if (!parsed.sel || typeof parsed.ts !== 'number' || now - parsed.ts > DRAFT_MAX_AGE_MS) {
            storage.removeItem(DRAFT_PREFIX + eventId);
            return null;
        }
        const s = parsed.sel;
        return {
            quantities: typeof s.quantities === 'object' && s.quantities ? s.quantities : {},
            names: typeof s.names === 'object' && s.names ? s.names : {},
            codicePr: typeof s.codicePr === 'string' ? s.codicePr : '',
        };
    } catch {
        return null;
    }
}

export function clearDraft(eventId: number, storage: KV | null): void {
    try {
        storage?.removeItem(DRAFT_PREFIX + eventId);
    } catch {
        // ignorato
    }
}
