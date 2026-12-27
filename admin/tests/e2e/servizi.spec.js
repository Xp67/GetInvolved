// Sezione "Servizi ELEFIX" del pannello con API simulate: add-on (stato, cosa
// sbloccano, fallback, link al portale), servizi inclusi, PageSpeed e Google Business.
import { test, expect } from '@playwright/test';

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

const ADMIN = {
    id: 9, username: 'marta', email: 'marta@esempio.it', first_name: 'Marta', last_name: 'Ferri',
    is_super_admin: true, is_staff_member: true, all_permissions: [],
};

const addon = (slug, nome, stato, over = {}) => ({
    slug, nome, descrizione: '', sezione_guida: '§21', gruppo: 'integrations', gruppo_label: 'Integrazioni esterne',
    stato, stato_elefix: null, stato_env: stato === 'attivo' ? 'active' : 'locked', in_sospeso: false,
    in_attesa_riavvio: false, visibile: true, sblocca: `Sblocca ${nome}`, fallback: `Senza ${nome}`, dove: '',
    solo_team: false, conosciuto: true, link: `https://elefix.test/client/billing/${slug}`,
    link_label: stato === 'attivo' ? 'Gestisci su ELEFIX' : 'Attiva su ELEFIX', dettagli: {}, ...over,
});

const SERVIZI = {
    elefix_configurato: true, listing_disponibile: true, portale_url: 'https://elefix.test/client/billing',
    addons: [
        addon('google_business', 'Google Business Profile', 'attivo'),
        addon('booking_subscription', 'Abbonamento Booking', 'non_attivo', { gruppo_label: 'Pagamenti' }),
        addon('open_banking', 'Open Banking', 'non_attivo', { gruppo_label: 'Pagamenti', solo_team: true, link_label: "Chiedi l'attivazione su ELEFIX" }),
        addon('whatsapp', 'WhatsApp Business', 'attivo', { gruppo_label: 'Notifiche', visibile: false, in_sospeso: true }),
    ],
    servizi_inclusi: [
        { chiave: 'pagespeed', nome: 'PageSpeed Insights', sezione_guida: '§23', stato: 'usato', nota: 'Punteggi della home.' },
        { chiave: 'social_login', nome: 'Login con Google', sezione_guida: '§29', stato: 'da_decidere', nota: 'Broker SSO.' },
    ],
};

const PAGESPEED = {
    available: true, days: 30, url: 'https://busthorror.com',
    latest: {
        mobile: { strategy: 'mobile', run_at: '2026-12-20T02:00:00Z', performance_score: 81, accessibility_score: 97,
            best_practices_score: 100, seo_score: 92, lcp_ms: 2600, fcp_ms: 1200, cls: 0.02, tbt_ms: 120, speed_index_ms: 2100,
            ttfb_ms: 300, inp_ms: null, error: '', url: 'https://busthorror.com' },
        desktop: null,
    },
    trend: { mobile: [{ run_at: 'a', performance_score: 75 }, { run_at: 'b', performance_score: 81 }], desktop: [] },
};

const gbpStato = (over = {}) => ({
    attivo: true, visibile: true, stato: 'attivo', in_sospeso: false, link_portale: 'https://elefix.test/client/billing',
    fallback: 'Sezione nascosta', connect_url: 'https://elefix.test/api/v1/integrations/google-business/oauth/init/?instance_slug=bt&return_to=x',
    collegato: true,
    sede: { account_id: 'accounts/7', location_id: 'locations/42', titolo: 'Bus Thorror', verificata: 'VERIFIED',
        ultimo_pull: '2026-12-27T08:00:00Z', ultimo_push: null, errore: '' },
    scheda: { nome: 'Bus Thorror', descrizione: 'Feste horror', telefono: '+39 011 1234', sito: 'https://busthorror.com', ultimo_conflitto: null },
    recensioni: { totale: 1, media: 4, senza_risposta: 1 },
    ...over,
});

async function setup(page, { gbp = gbpStato(), servizi = SERVIZI } = {}) {
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    const calls = [];
    await page.route('**/api/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        calls.push(`${req.method()} ${url.pathname}`);
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/user/profile/') return json(ADMIN);
        if (url.pathname === '/api/vetrina/') return json({ event: null, theme: null, preview: false });
        if (url.pathname === '/api/elefix/servizi/') return json(servizi);
        if (url.pathname === '/api/elefix/pagespeed/') return json(PAGESPEED);
        if (url.pathname === '/api/elefix/google-business/stato/') return json(gbp);
        if (url.pathname === '/api/elefix/google-business/recensioni/') {
            return json({ recensioni: [{ id: 5, autore: 'Anna', voto: 4, testo: 'Festa top', creata_at: '2026-11-01T20:00:00Z', risposta: '', risposta_at: null }] });
        }
        if (url.pathname === '/api/elefix/google-business/recensioni/5/risposta/') {
            return json({ id: 5, autore: 'Anna', voto: 4, testo: 'Festa top', creata_at: null, risposta: req.postDataJSON().testo, risposta_at: null });
        }
        if (url.pathname === '/api/elefix/google-business/scheda/') {
            return json({ ...gbp, scheda: { ...gbp.scheda, ...req.postDataJSON() }, esito: { salvati: ['contatti'], spinti: ['contatti'] } });
        }
        return json([]);
    });
    return calls;
}

test('add-on, servizi inclusi e PageSpeed', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setup(page, { gbp: gbpStato({ attivo: false }) });
    await page.goto('/gestione/dashboard?section=servizi');
    await expect(page.getByRole('heading', { name: 'Servizi ELEFIX' })).toBeVisible();
    await expect(page.getByTestId('addon-stato-google_business')).toHaveText('Attivo');
    await expect(page.getByTestId('addon-stato-booking_subscription')).toHaveText('Non attivo');
    const booking = page.getByTestId('addon-booking_subscription');
    await expect(booking).toContainText('Ora, senza add-on: Senza Abbonamento Booking');
    await expect(booking.getByRole('link', { name: 'Attiva su ELEFIX' }))
        .toHaveAttribute('href', 'https://elefix.test/client/billing/booking_subscription');
    await expect(page.getByTestId('addon-open_banking')).toContainText('lo attiva il team ELEFIX');
    const wa = page.getByTestId('addon-whatsapp');
    await expect(wa).toContainText('Nascosto dal portale');
    await expect(wa).toContainText('Pagamento in sospeso');
    await expect(wa.getByRole('link', { name: 'Gestisci su ELEFIX' })).toBeVisible();
    await expect(page.getByText('Login con Google')).toBeVisible();
    await expect(page.getByTestId('pagespeed-mobile')).toContainText('81');
    await expect(page.getByText('Prestazioni da telefono negli ultimi 30 giorni: 75 → 81')).toBeVisible();
    // Google Business senza add-on: nessuna scheda (fallback del §21)
    await expect(page.getByRole('region', { name: 'Google Business Profile' })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/servizi/desktop.png', fullPage: true });
});

test('Google Business: scheda, salvataggio e risposta a una recensione', async ({ page }) => {
    const calls = await setup(page);
    await page.goto('/gestione/dashboard?section=servizi');
    const gbp = page.getByRole('region', { name: 'Google Business Profile' });
    await expect(gbp.getByTestId('gbp-verifica')).toHaveText('Verificata');
    await gbp.getByLabel('Telefono').fill('+39 333 000');
    await gbp.getByRole('button', { name: 'Salva la scheda' }).click();
    await expect(gbp.getByText('Salvato e inviato a Google.')).toBeVisible();
    await gbp.getByTestId('recensione-5').getByRole('button', { name: 'Rispondi' }).click();
    await gbp.getByLabel('Risposta').fill('Grazie Anna!');
    await gbp.getByRole('button', { name: 'Pubblica su Google' }).click();
    await expect(gbp.getByText('Grazie Anna!')).toBeVisible();
    expect(calls).toContain('PUT /api/elefix/google-business/scheda/');
    expect(calls).toContain('POST /api/elefix/google-business/recensioni/5/risposta/');
});

test('Google Business non collegato: pulsante verso il bridge OAuth di ELEFIX', async ({ page }) => {
    await setup(page, { gbp: gbpStato({ collegato: false, sede: null }) });
    await page.goto('/gestione/dashboard?section=servizi');
    const gbp = page.getByRole('region', { name: 'Google Business Profile' });
    await expect(gbp.getByRole('button', { name: 'Connetti con Google' })).toBeEnabled();
});

test('Google Business nascosto dal portale (ui-flags): nessuna scheda', async ({ page }) => {
    await setup(page, { gbp: gbpStato({ visibile: false }) });
    await page.goto('/gestione/dashboard?section=servizi');
    await expect(page.getByTestId('addon-google_business')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Google Business Profile' })).toHaveCount(0);
});
