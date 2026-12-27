// Tipi delle API della biglietteria (docs/API_BIGLIETTERIA.md, sezioni 4 e 5).

export interface BiglietteriaConfig {
    payment_provider: string;
    payment_flow: string;
    stripe_publishable_key: string;
    currency: string;
    wallet_available: boolean;
    titolo_fiscale_mode: string;
    reservation_minutes: number;
    /** Abbonamento Booking ELEFIX attivo: esistono fasce "paga all'ingresso". */
    booking_attivo?: boolean;
    /** Bonifico al checkout (app bonifici): giorni per pagare. */
    bonifico_available?: boolean;
    bonifico_days?: number | null;
}

export interface OfferEvent {
    id: number;
    title: string;
    location: string;
    start: string | null;
    end: string | null;
}

export type CategoryState = 'on_sale' | 'waiting' | 'sold_out' | 'not_started' | 'ended';

export interface OfferCategory {
    id: number;
    name: string;
    description: string;
    price_cents: number;
    tier_group: string;
    sort_order: number;
    on_sale: boolean;
    state: CategoryState;
    remaining: number;
    /** Solo per `not_started`: quando apre la vendita (ISO con offset). */
    sale_start?: string | null;
    /** 'door' = prenoti ora e paghi all'ingresso (Abbonamento Booking ELEFIX). */
    payment_mode?: 'online' | 'door';
}

export interface Offer {
    event: OfferEvent;
    sales_open: boolean;
    max_tickets_per_order: number;
    sold_out: boolean;
    categories: OfferCategory[];
}

export type OrderStatus =
    | 'pending'
    | 'paid'
    | 'failed'
    | 'expired'
    | 'cancelled'
    | 'refunded'
    | 'partially_refunded'
    | 'needs_refund'
    | 'booked';

export type TicketStatus = 'valid' | 'used' | 'void' | 'refunded';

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

export interface OrderLine {
    category: number;
    category_name: string;
    quantity: number;
    unit_price_cents: number;
    holder_names: string[];
}

export interface Order {
    id: string;
    reference: string;
    status: OrderStatus;
    status_label: string;
    event: OfferEvent;
    buyer_email: string;
    currency: string;
    subtotal_cents: number;
    discount_cents: number;
    total_cents: number;
    refunded_cents: number;
    codice_pr: string;
    lines: OrderLine[];
    tickets: OrderTicket[];
    expires_at: string | null;
    /** Secondi alla scadenza della prenotazione, calcolati dal server (null se non in attesa). */
    expires_in_seconds?: number | null;
    server_time?: string;
    /** Solo client: istante locale della scadenza (clock.ts), da expires_in_seconds. */
    local_expires_ms?: number | null;
    paid_at: string | null;
    created_at: string;
    last_payment_error: string;
    /** 'bonifico' = si paga con un bonifico (istruzioni in PaymentInfo con flow 'bonifico'). */
    payment_provider?: string;
}

export interface PaymentInfo {
    provider: string;
    flow: string;
    client_secret: string;
    payment_intent_id: string;
    publishable_key: string;
    connected_account_id: string | null;
    amount_cents: number;
}

/** Istruzioni per il bonifico (flow 'bonifico'). */
export interface BonificoInfo {
    provider: 'bonifico';
    flow: 'bonifico';
    intestatario: string;
    iban: string;
    banca: string;
    causale: string;
    amount_cents: number;
    currency: string;
    expires_at: string;
}

export interface CheckoutResponse {
    order: Order;
    payment: PaymentInfo | BonificoInfo | null;
}

export interface CheckoutItem {
    category: number;
    quantity: number;
    holder_names: string[];
}

export interface CheckoutRequest {
    event: number;
    items: CheckoutItem[];
    idempotency_key: string;
    codice_pr: string;
    /** Solo per il bonifico (default del server: carta). */
    metodo?: 'carta' | 'bonifico';
    /** Dati per la fattura, se chiesta al checkout (app fatture). */
    fattura?: import('../documenti/fattura').DatiFattura;
}

/** Biglietto di GET /api/tickets/my/ (sezione 5.8). */
export interface MyTicket {
    id: number;
    category: number;
    category_name: string;
    event_id: number;
    event_title: string;
    event_date: string | null;
    event_start_time: string | null;
    event_location: string;
    ticket_code: string;
    is_checked_in: boolean;
    checked_in_at: string | null;
    purchase_date: string | null;
    holder_name: string;
    status?: TicketStatus;
    unit_price_cents?: number | null;
    order_id: string | null;
    order_reference: string | null;
}

export type PrDiscount = { type: 'percent' | 'fixed'; value: string; label: string };

export type PrValidation =
    | { valid: true; discount: PrDiscount }
    | { valid: false; reason: 'not_found' | 'inactive' | 'not_applicable' | 'own_code' | string };

export type WalletLink =
    | { kind: 'available'; saveUrl: string }
    | { kind: 'hidden' }
    | { kind: 'unavailable'; detail: string };
