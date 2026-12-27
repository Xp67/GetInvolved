// Chiamate alle API della biglietteria. Gli URL sono relativi: la base
// (`API_BASE_URL` di @shared/env) la mette il client axios condiviso.

import api from '../api';
import { salvaConPonte, scaricaPdfNellApp } from '@shared/elefixApp/file';
import { withLocalDeadline } from './clock';
import type {
    BiglietteriaConfig, CheckoutRequest, CheckoutResponse, MyTicket, Offer, Order, PrValidation, WalletLink,
} from './types';

const BASE = '/api/biglietteria';

let configPromise: Promise<BiglietteriaConfig> | null = null;

export function getConfig(): Promise<BiglietteriaConfig> {
    if (!configPromise) {
        const p: Promise<BiglietteriaConfig> = api
            .get(`${BASE}/config/`)
            .then((r: { data: BiglietteriaConfig }) => r.data);
        p.catch(() => { configPromise = null; });
        configPromise = p;
        return p;
    }
    return configPromise;
}

export async function getOffer(eventId: number | string): Promise<Offer> {
    return (await api.get<Offer>(`${BASE}/events/${eventId}/offer/`)).data;
}

export async function checkout(body: CheckoutRequest): Promise<CheckoutResponse> {
    const data = (await api.post<CheckoutResponse>(`${BASE}/checkout/`, body)).data;
    return data?.order ? { ...data, order: withLocalDeadline(data.order) } : data;
}

export async function getMyOrders(): Promise<Order[]> {
    const data = (await api.get<Order[]>(`${BASE}/orders/`)).data;
    const now = Date.now();
    return Array.isArray(data) ? data.map((o) => withLocalDeadline(o, now)) : [];
}

export async function getOrder(orderId: string): Promise<Order> {
    return withLocalDeadline((await api.get<Order>(`${BASE}/orders/${orderId}/`)).data);
}

export async function resumePayment(orderId: string): Promise<CheckoutResponse> {
    const data = (await api.post<CheckoutResponse>(`${BASE}/orders/${orderId}/payment/`, {})).data;
    return data?.order ? { ...data, order: withLocalDeadline(data.order) } : data;
}

export async function cancelOrder(orderId: string): Promise<Order> {
    return withLocalDeadline((await api.post<Order>(`${BASE}/orders/${orderId}/cancel/`, {})).data);
}

export async function resendOrderEmail(orderId: string): Promise<void> {
    await api.post(`${BASE}/orders/${orderId}/resend-email/`, {});
}

function saveBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // lasciare il tempo a Safari di aprire il file prima di liberarlo
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function downloadOrderPdf(order: Pick<Order, 'id' | 'reference'>): Promise<void> {
    // App Android e Windows (backend/comunicazione/file_app.py): lì un Blob non si scarica
    if (await scaricaPdfNellApp({ ordine: String(order.id) })) return;
    const res = await api.get(`${BASE}/orders/${order.id}/pdf/`, { params: { download: 1 }, responseType: 'blob' });
    const blob = new Blob([res.data], { type: 'application/pdf' });
    const nome = `Biglietti_${order.reference || order.id}.pdf`;
    if (!(await salvaConPonte(nome, blob))) saveBlob(blob, nome);
}

/** PDF di un solo biglietto (endpoint esistente, vale anche per i biglietti senza ordine). */
export async function downloadTicketPdf(ticket: Pick<MyTicket, 'id' | 'ticket_code'>): Promise<void> {
    if (await scaricaPdfNellApp({ biglietto: Number(ticket.id) })) return;
    const res = await api.get(`/api/tickets/${ticket.id}/download/pdf/`, { responseType: 'blob' });
    const blob = new Blob([res.data], { type: 'application/pdf' });
    const nome = `Biglietto_${(ticket.ticket_code || String(ticket.id)).slice(0, 8)}.pdf`;
    if (!(await salvaConPonte(nome, blob))) saveBlob(blob, nome);
}

export async function getMyTickets(): Promise<MyTicket[]> {
    const data = (await api.get<MyTicket[]>('/api/tickets/my/')).data;
    return Array.isArray(data) ? data : [];
}

/** Interpreta la risposta di GET tickets/<code>/wallet/ (sezione 5.7). */
export function parseWalletResponse(status: number, data: unknown): WalletLink {
    const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
    if (status === 200 && typeof d.save_url === 'string' && d.save_url.startsWith('https://')) {
        return { kind: 'available', saveUrl: d.save_url };
    }
    if (status === 503) {
        return { kind: 'unavailable', detail: typeof d.detail === 'string' ? d.detail : '' };
    }
    return { kind: 'hidden' };
}

const walletCache = new Map<string, Promise<WalletLink>>();

export function getWalletLink(ticketCode: string): Promise<WalletLink> {
    const cached = walletCache.get(ticketCode);
    if (cached) return cached;
    const p = api
        .get(`${BASE}/tickets/${ticketCode}/wallet/`)
        .then((r: { status: number; data: unknown }) => parseWalletResponse(r.status, r.data))
        .catch((err: unknown) => {
            const res = (err as { response?: { status: number; data: unknown } }).response;
            const link = res ? parseWalletResponse(res.status, res.data) : ({ kind: 'hidden' } as WalletLink);
            // 503 o rete: non tenere in cache, così "Riprova" richiama davvero
            if (!res || link.kind === 'unavailable') walletCache.delete(ticketCode);
            return link;
        });
    walletCache.set(ticketCode, p);
    return p;
}

export function forgetWalletLink(ticketCode: string): void {
    walletCache.delete(ticketCode);
}

/**
 * Anteprima dello sconto PR (endpoint del programma PR). `null` = nessuna
 * anteprima possibile (endpoint non ancora presente, rete, errore): il codice
 * si manda comunque al checkout e decide il server.
 */
export async function validatePrCode(code: string, eventId: number, signal?: AbortSignal): Promise<PrValidation | null> {
    try {
        const res = await api.get(`${BASE}/pr-codes/validate/`, { params: { code, event: eventId }, signal });
        const d = res.data as Record<string, unknown>;
        if (d && d.valid === true && typeof d.discount === 'object' && d.discount) {
            return d as unknown as PrValidation;
        }
        if (d && d.valid === false) {
            return { valid: false, reason: typeof d.reason === 'string' ? d.reason : 'not_found' };
        }
        return null;
    } catch {
        return null;
    }
}

export const PR_REASON_MESSAGES: Record<string, string> = {
    not_found: 'Codice PR non trovato. Controlla di averlo scritto bene.',
    inactive: 'Questo codice PR non è più attivo.',
    not_applicable: 'Questo codice PR non vale per questo evento.',
    own_code: 'Non puoi usare il tuo codice PR personale.',
};
