// Tipi delle API della biglietteria (docs/API_BIGLIETTERIA.md, sezioni 7-8)
// e del collegamento Stripe Connect (backend/biglietteria/connect.py).

export type TicketStatus = 'valid' | 'used' | 'void' | 'refunded';
export type FiscalStatus = 'to_print' | 'printed' | 'pending' | 'issued' | 'error' | 'cancelled' | null;
export type ScanResult =
    | 'ok' | 'already_used' | 'conflict' | 'void' | 'refunded' | 'wrong_event' | 'not_found';

/** Biglietto nel formato dello scanner (8.1). */
export interface ScannerTicket {
    ticket_code: string;
    holder_name: string;
    category: string;
    category_id: number;
    status: TicketStatus;
    checked_in_at: string | null;
    order_reference: string;
    fiscal_status: FiscalStatus;
    fiscal_printed_at: string | null;
    /** Abbonamento Booking: prenotato senza pagamento online, si incassa all'ingresso. */
    pagamento_ingresso?: boolean;
    da_pagare_cents?: number;
}

export interface ScannerListResponse {
    event: { id: number; title: string };
    server_time: string;
    titolo_fiscale_mode: 'registratore' | 'provider';
    tickets: ScannerTicket[];
}

export interface CheckinResponse {
    result: ScanResult;
    ok: boolean;
    ticket?: ScannerTicket;
    first_checked_in_at?: string | null;
    replay?: boolean;
}

export interface SyncScan {
    ticket_code: string;
    scanned_at: string;
    client_scan_id: string;
}

export interface SyncResultItem extends CheckinResponse {
    client_scan_id: string;
    ticket_code: string;
}

export interface SyncResponse {
    results: SyncResultItem[];
    summary: Record<string, number>;
    server_time: string;
}

export interface FiscalInfo {
    mode: string;
    status: string;
    printed_at: string | null;
    printed_by: { id: number; name: string } | null;
}

export interface ScannerStats {
    sold: number;
    checked_in: number;
    not_checked_in: number;
    fiscal_printed: number;
    fiscal_to_print: number;
    checked_in_without_fiscal: number;
}

// --- Ordini (7.1-7.5) ----------------------------------------------------------

export type OrderStatus =
    | 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled' | 'refunded' | 'partially_refunded' | 'needs_refund';

export interface OrderLine {
    category: number;
    category_name: string;
    quantity: number;
    unit_price_cents: number;
    holder_names: string[];
}

export interface OrderTicket {
    id: number;
    ticket_code: string;
    holder_name: string;
    category: number;
    category_name: string;
    status: TicketStatus;
    unit_price_cents: number;
    checked_in_at: string | null;
}

export interface OrderPayment {
    id: number;
    provider: string;
    payment_intent_id: string;
    amount_cents: number;
    refunded_cents: number;
    kind: 'primary' | 'duplicate' | 'late';
    needs_refund: boolean;
    created_at: string;
}

export interface OrderRefund {
    id: number;
    amount_cents: number;
    status: string;
    source: string;
    reason: string;
    tickets: string[];
    error: string;
    created_at: string;
    completed_at: string | null;
}

export interface OrganizerOrder {
    id: string;
    reference: string;
    status: OrderStatus;
    status_label: string;
    buyer: { id: number; email: string; name: string } | null;
    buyer_email: string;
    currency: string;
    subtotal_cents?: number;
    discount_cents?: number;
    total_cents: number;
    refunded_cents: number;
    payment_provider: string;
    pr_reference: string;
    lines: OrderLine[];
    tickets: OrderTicket[];
    payments: OrderPayment[];
    refunds: OrderRefund[];
    paid_at?: string | null;
    created_at?: string;
}

export interface Paginated<T> {
    count: number;
    next: string | null;
    previous: string | null;
    results: T[];
}

// --- Statistiche (7.6) ---------------------------------------------------------

export interface CategoryStats {
    id: number;
    name: string;
    tier_group: string;
    sort_order: number;
    price_cents: number;
    total_quantity: number;
    sold: number;
    reserved: number;
    remaining: number;
    checked_in: number;
    refunded: number;
    void: number;
    revenue_cents: number;
}

export interface PaymentIssue {
    payment_id: number;
    order_id: string;
    order_reference: string;
    kind: 'duplicate' | 'late';
    amount_cents: number;
    refunded_cents: number;
}

export interface EventStats {
    event: { id: number; title: string; legal_capacity: number };
    categories: CategoryStats[];
    totals: {
        sold: number; checked_in: number; not_checked_in: number; refunded_tickets: number; void_tickets: number;
        reserved: number; capacity_remaining: number | null; orders_paid: number;
        gross_cents: number; refunded_cents: number; net_cents: number;
        fiscal_printed: number; fiscal_to_print: number; fiscal_issued: number; fiscal_errors: number;
        checked_in_without_fiscal: number;
    };
    orders_by_status: Record<string, number>;
    payment_issues: PaymentIssue[];
}

// --- Pagamenti (Stripe Connect via ELEFIX) ------------------------------------

export type PaymentsState = 'connected' | 'incomplete' | 'not_connected' | 'unavailable';

export interface PaymentsStatus {
    available: boolean;
    state: PaymentsState;
    reason?: string;
    detail?: string;
    connected?: boolean;
    /** L'istanza incassa sull'account Stripe di ELEFIX: niente da collegare. */
    platform_account?: boolean;
    stripe_account_id?: string | null;
    charges_enabled?: boolean;
    payouts_enabled?: boolean;
    details_submitted?: boolean;
    requirements?: { currently_due: string[]; past_due: string[]; disabled_reason: string };
    active_alerts_count?: number;
    publishable_key: string;
}

export interface StripeAlert {
    id: number;
    kind: string;
    severity: 'info' | 'warning' | 'critical';
    title: string;
    body: string;
    stripe_surface: string;
    relay_url: string;
    created_at: string;
}
