import type { Page, Route } from '@playwright/test';

export const EVENT_ID = 3;
export const ORDER_ID = '606f60c6-44bb-462e-9670-609adeba602a';

/** JWT finto (solo la parte che legge jwt-decode): scade tra un'ora. */
export function fakeJwt(): string {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 7 })}.firma`;
}

export async function login(page: Page) {
    const token = fakeJwt();
    await page.addInitScript((t) => {
        localStorage.setItem('access', t);
        localStorage.setItem('refresh', t);
    }, token);
}

export const config = {
    payment_provider: 'stripe', payment_flow: 'elements', stripe_publishable_key: 'pk_test_finto',
    currency: 'eur', wallet_available: true, titolo_fiscale_mode: 'registratore', reservation_minutes: 30,
};

export const eventPublic = {
    id: EVENT_ID, title: 'Halloween 2027', location: 'Via dei Morti 13, Torino', date: '2027-10-30',
    start_time: '22:00:00', end_time: '05:00:00', description: 'La notte più paurosa.', organizer_name: 'Bus Thorror',
    ticket_categories: [], background_color: '#FFFFFF',
};

export function offer(over: Record<string, unknown> = {}) {
    return {
        event: { id: EVENT_ID, title: 'Halloween 2027', location: 'Via dei Morti 13, Torino', start: '2027-10-30T22:00:00+02:00', end: '2027-10-31T05:00:00+01:00' },
        sales_open: true, max_tickets_per_order: 4, sold_out: false,
        categories: [
            { id: 9, name: 'Super early', description: '', price_cents: 1000, tier_group: 'ingresso', sort_order: 0, on_sale: false, state: 'sold_out', remaining: 0 },
            { id: 10, name: 'Early bird', description: '', price_cents: 1500, tier_group: 'ingresso', sort_order: 1, on_sale: true, state: 'on_sale', remaining: 2 },
            { id: 11, name: 'Prevendita 1', description: '', price_cents: 2000, tier_group: 'ingresso', sort_order: 2, on_sale: false, state: 'waiting', remaining: 3 },
            { id: 13, name: 'Privé', description: 'Area riservata', price_cents: 5000, tier_group: '', sort_order: 10, on_sale: true, state: 'on_sale', remaining: 4 },
        ],
        ...over,
    };
}

export function order(over: Record<string, unknown> = {}) {
    return {
        id: ORDER_ID, reference: 'K4YASXMR', status: 'pending', status_label: 'In attesa di pagamento',
        event: { id: EVENT_ID, title: 'Halloween 2027', location: 'Via dei Morti 13, Torino', start: '2027-10-30T22:00:00+02:00', end: '2027-10-31T05:00:00+01:00' },
        buyer_email: 'mario@example.com', currency: 'eur', subtotal_cents: 4000, discount_cents: 0, total_cents: 4000,
        refunded_cents: 0, codice_pr: '',
        lines: [{ category: 11, category_name: 'Prevendita 1', quantity: 2, unit_price_cents: 2000, holder_names: ['Mario Rossi', 'Anna Bianchi'] }],
        tickets: [],
        expires_at: new Date(Date.now() + 29 * 60 * 1000).toISOString(),
        paid_at: null, created_at: new Date().toISOString(), last_payment_error: '',
        ...over,
    };
}

export const paidTickets = [
    { id: 41, ticket_code: '0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10', holder_name: 'Mario Rossi', category: 11, category_name: 'Prevendita 1', status: 'valid', unit_price_cents: 2000, checked_in_at: null },
    { id: 42, ticket_code: '1c0d4d2f-7b2e-4a74-8b62-6a4a3e2a0b21', holder_name: 'Anna Bianchi', category: 11, category_name: 'Prevendita 1', status: 'valid', unit_price_cents: 2000, checked_in_at: null },
];

export const payment = {
    provider: 'stripe', flow: 'elements', client_secret: 'pi_finto_secret_finto', payment_intent_id: 'pi_finto',
    publishable_key: 'pk_test_finto', connected_account_id: 'acct_finto', amount_cents: 4000,
};

export const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * API di base: config, evento, offerta, profilo, biglietti, validazione PR (404 = non ancora unita).
 * Le singole prove aggiungono o sovrascrivono le rotte (l'ultima registrata vince).
 */
export async function mockBaseApi(page: Page) {
    await page.route('**/api/**', (route) => json(route, 404, { detail: 'Non trovato (mock).' }));
    await page.route('**/api/biglietteria/config/', (r) => json(r, 200, config));
    await page.route(`**/api/event/public/${EVENT_ID}/`, (r) => json(r, 200, eventPublic));
    await page.route(`**/api/biglietteria/events/${EVENT_ID}/offer/`, (r) => json(r, 200, offer()));
    await page.route('**/api/user/profile/', (r) => json(r, 200, {
        username: 'mario', email: 'mario@example.com', first_name: 'Mario', last_name: 'Rossi', onboarding_completed: true, all_permissions: [],
    }));
    await page.route('**/api/tickets/my/', (r) => json(r, 200, []));
    await page.route('**/api/biglietteria/orders/', (r) => json(r, 200, []));
    await page.route('**/api/events/**', (r) => json(r, 200, []));
    // evento in vetrina: lo stesso evento, pubblicato, col tema predefinito
    await page.route(/\/api\/vetrina\/(\?.*)?$/, (r) => json(r, 200, { event: { ...eventPublic, status: 'PUBLISHED' }, theme: null, preview: false }));
}

/** Stripe.js finto servito al posto di js.stripe.com. Esito di confirmPayment in window.__fakeStripeOutcome. */
export async function mockStripe(page: Page) {
    // l'ultima rotta registrata vince: prima i domini generici, poi lo script
    await page.route('https://*.stripe.com/**', (route) => route.fulfill({ status: 204, body: '' }));
    await page.route('https://*.stripe.network/**', (route) => route.fulfill({ status: 204, body: '' }));
    await page.route('https://js.stripe.com/**', (route) => route.fulfill({
        status: 200, contentType: 'application/javascript', body: FAKE_STRIPE_JS,
    }));
}

const FAKE_STRIPE_JS = `
(function () {
  function makeElement(type) {
    var handlers = {};
    var el = {
      mount: function (node) {
        var target = typeof node === 'string' ? document.querySelector(node) : node;
        target.innerHTML = '<label>Carta (finta) <input aria-label="Numero carta finto" value="4242 4242 4242 4242"></label>';
        setTimeout(function () { (handlers.ready || []).forEach(function (h) { h({ elementType: type }); }); }, 50);
      },
      on: function (ev, h) { (handlers[ev] = handlers[ev] || []).push(h); return el; },
      off: function (ev, h) { handlers[ev] = (handlers[ev] || []).filter(function (x) { return x !== h; }); return el; },
      update: function () {}, destroy: function () {}, unmount: function () {}, focus: function () {}, blur: function () {}, clear: function () {}
    };
    return el;
  }
  function Stripe(pk, opts) {
    window.__fakeStripeInit = { pk: pk, opts: opts || null };
    return {
      elements: function (o) {
        window.__fakeStripeElementsOptions = o;
        return { create: function (t) { return makeElement(t); }, getElement: function () { return null; }, update: function () {}, fetchUpdates: function () { return Promise.resolve({}); }, submit: function () { return Promise.resolve({}); } };
      },
      confirmPayment: function (args) {
        window.__fakeStripeConfirm = { return_url: args.confirmParams && args.confirmParams.return_url, redirect: args.redirect };
        if (window.__fakeStripeOutcome === 'declined') {
          return Promise.resolve({ error: { type: 'card_error', message: 'La carta è stata rifiutata.' } });
        }
        return Promise.resolve({ paymentIntent: { id: 'pi_finto', status: 'succeeded' } });
      },
      createToken: function () {}, createPaymentMethod: function () {}, confirmCardPayment: function () {},
      registerAppInfo: function () {}, _registerWrapper: function () {}
    };
  }
  Stripe.version = 'endive';
  window.Stripe = Stripe;
})();
`;
