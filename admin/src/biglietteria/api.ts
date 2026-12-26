// Chiamate alle API della biglietteria (docs/API_BIGLIETTERIA.md) con il client comune
// (`@shared/apiClient`: base da `@shared/env`, token JWT e refresh).

import type { AxiosError } from 'axios';
import api from '../api';
import type {
    CheckinResponse, EventStats, OrganizerOrder, Paginated, PaymentIssue, PaymentsStatus, ScannerListResponse, ScannerStats,
    ScannerTicket, StripeAlert, SyncResponse, SyncScan,
} from './types';
import { ScannerNetworkError, type HttpResult, type ScannerApi } from './scanner/engine';

const BASE = '/api/biglietteria';

/** Tempo massimo del check-in online prima di passare alla copia locale (8.2: ~3 s). */
export const CHECKIN_TIMEOUT_MS = 3000;

/** Messaggio da mostrare per un errore delle API (`detail` del backend se c'è). */
export function apiErrorMessage(err: unknown, fallback = 'Operazione non riuscita.'): string {
    const e = err as AxiosError<any>;
    const data = e?.response?.data;
    if (data && typeof data === 'object') {
        if (typeof data.detail === 'string' && data.detail) return data.detail;
        const first = Object.entries(data).find(([, v]) => Array.isArray(v) && v.length);
        if (first) return `${first[0]}: ${(first[1] as string[])[0]}`;
    }
    if (e?.response === undefined && e?.isAxiosError) return 'Rete non disponibile. Riprova.';
    return fallback;
}

export function apiErrorCode(err: unknown): string | undefined {
    return (err as AxiosError<any>)?.response?.data?.code;
}

// --- Scanner (8) ------------------------------------------------------------------

function isNetworkFailure(err: unknown): boolean {
    const e = err as AxiosError;
    if (!e?.isAxiosError) return false;
    if (!e.response) return true; // timeout, DNS, rete giù
    return e.response.status >= 500;
}

async function wrap<T>(p: Promise<{ data: T }>): Promise<T> {
    try {
        return (await p).data;
    } catch (err) {
        if (isNetworkFailure(err)) throw new ScannerNetworkError();
        throw err;
    }
}

/** Le risposte 4xx dello scanner sono esiti (rosso), non errori. */
async function wrapStatus<T>(p: Promise<{ status: number; data: T }>): Promise<HttpResult<T>> {
    try {
        const r = await p;
        return { status: r.status, data: r.data };
    } catch (err) {
        if (isNetworkFailure(err)) throw new ScannerNetworkError();
        const e = err as AxiosError<T>;
        if (e.response) return { status: e.response.status, data: e.response.data };
        throw err;
    }
}

export function createScannerApi(eventId: number | string): ScannerApi {
    const base = `${BASE}/scanner/events/${eventId}`;
    return {
        list: (since?: string) => wrap<ScannerListResponse>(api.get(`${base}/tickets/`, { params: since ? { since } : {}, timeout: 30000 })),
        checkin: (ticketCode: string, deviceId: string, clientScanId: string) =>
            wrapStatus<CheckinResponse>(api.post(`${base}/checkin/`,
                { ticket_code: ticketCode, device_id: deviceId, client_scan_id: clientScanId },
                { timeout: CHECKIN_TIMEOUT_MS })),
        sync: (deviceId: string, scans: SyncScan[]) =>
            wrap<SyncResponse>(api.post(`${base}/sync/`, { device_id: deviceId, scans }, { timeout: 30000 })),
        fiscal: (ticketCode: string) => wrapStatus(api.post(`${base}/fiscal/`, { ticket_code: ticketCode }, { timeout: CHECKIN_TIMEOUT_MS })),
        search: async (q: string) => (await wrap<{ results: ScannerTicket[] }>(api.get(`${base}/search/`, { params: { q }, timeout: 5000 }))).results,
        stats: () => wrap<ScannerStats>(api.get(`${base}/stats/`, { timeout: 5000 })),
    };
}

/** Contatori dello scanner (8.6), per la sezione del pannello. */
export async function getScannerStats(eventId: number | string): Promise<ScannerStats> {
    return (await api.get<ScannerStats>(`${BASE}/scanner/events/${eventId}/stats/`)).data;
}

// --- Ordini e rimborsi (7.1-7.5) --------------------------------------------------

export async function listOrders(eventId: number, params: { q?: string; status?: string; page?: number; page_size?: number }) {
    const clean: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') clean[k] = v;
    return (await api.get<Paginated<OrganizerOrder>>(`${BASE}/organizer/events/${eventId}/orders/`, { params: clean })).data;
}

export async function getOrder(orderId: string) {
    return (await api.get<OrganizerOrder>(`${BASE}/organizer/orders/${orderId}/`)).data;
}

export async function refundOrder(orderId: string, body: { ticket_codes?: string[]; amount_cents?: number | null; reason?: string }) {
    return (await api.post<{ refund: unknown; order: OrganizerOrder }>(`${BASE}/organizer/orders/${orderId}/refund/`, body)).data;
}

export async function refundPayment(paymentId: number, reason = '') {
    return (await api.post(`${BASE}/organizer/payments/${paymentId}/refund/`, { reason })).data;
}

export async function voidTicket(ticketCode: string, reason = '') {
    return (await api.post<ScannerTicket>(`${BASE}/organizer/tickets/${ticketCode}/void/`, { reason })).data;
}

export async function resendOrderEmail(orderId: string) {
    return (await api.post(`${BASE}/orders/${orderId}/resend-email/`)).data;
}

// --- Vendite (7.6) ------------------------------------------------------------------

/** Pagamenti doppi o tardivi da rimborsare: con `tickets.refund` o `tickets.sales_view`. */
export async function getPaymentIssues(eventId: number) {
    return (await api.get<{ payment_issues: PaymentIssue[] }>(`${BASE}/organizer/events/${eventId}/payment-issues/`)).data.payment_issues;
}

export async function getEventStats(eventId: number) {
    return (await api.get<EventStats>(`${BASE}/organizer/events/${eventId}/stats/`)).data;
}

// --- Pagamenti (Stripe Connect tramite ELEFIX) ------------------------------------

export async function getPaymentsStatus() {
    return (await api.get<PaymentsStatus>(`${BASE}/organizer/payments/status/`)).data;
}

export async function startPaymentsConnect() {
    return (await api.post<PaymentsStatus & { created: boolean }>(`${BASE}/organizer/payments/connect/`, {})).data;
}

export async function createAccountSession(components: string[]) {
    return (await api.post<{ client_secret: string; expires_at: number; publishable_key: string }>(
        `${BASE}/organizer/payments/account-session/`, { components })).data;
}

export async function getPaymentsAlerts() {
    return (await api.get<{ available: boolean; results: StripeAlert[] }>(`${BASE}/organizer/payments/alerts/`)).data;
}
