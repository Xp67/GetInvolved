import { expect, test } from '@playwright/test';
import { ORDER_ID, fakeJwt, json, login, mockBaseApi, order, paidTickets } from './mocks';

// Add-on di comunicazione ELEFIX con le API simulate: accesso con Google (§29), consenso
// WhatsApp (§18), avvisi sul sito (fallback senza add-on), gate dell'app Android (§26.12).

const GOOGLE_ON = {
    enabled: true, base_url: 'https://elefix.example.test/api/v1/auth/social/', providers: ['google'], slug: 'bh',
    policy: 'jit', app_handoff: false,
};

test.describe('accedi con Google', () => {
    test('il pulsante compare solo se ELEFIX lo accende', async ({ page }) => {
        await mockBaseApi(page);
        await page.goto('/login');
        await expect(page.getByRole('button', { name: 'Accedi' })).toBeVisible();
        await expect(page.getByTestId('accedi-google')).toHaveCount(0);

        await page.route('**/api/v1/auth/social/config/', (r) => json(r, 200, GOOGLE_ON));
        await page.goto('/login?redirect=/biglietti');
        const link = page.getByRole('link', { name: 'Accedi con Google' });
        await expect(link).toBeVisible();
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        const href = new URL((await link.getAttribute('href'))!);
        expect(href.origin + href.pathname).toBe('https://elefix.example.test/api/v1/auth/social/google/init/');
        expect(href.searchParams.get('next')).toBe('/biglietti');
        expect(href.searchParams.get('slug')).toBe('bh');
        // la password resta
        await expect(page.getByLabel('Password')).toBeVisible();

        await page.goto('/register');
        await expect(page.getByRole('link', { name: 'Continua con Google' })).toBeVisible();
    });

    test('dal codice monouso ai token, poi dove si stava andando', async ({ page }) => {
        await mockBaseApi(page);
        const scambi: unknown[] = [];
        await page.route('**/api/v1/auth/social/exchange/', (r) => {
            scambi.push(r.request().postDataJSON());
            return json(r, 200, { access: fakeJwt(), refresh: fakeJwt(), next: '/biglietti', nuovo: false, password_annullata: false });
        });
        await page.goto('/accesso-google#codice=abc123');
        await expect(page).toHaveURL(/\/biglietti$/);
        expect(scambi).toEqual([{ codice: 'abc123' }]);
        expect(await page.evaluate(() => localStorage.getItem('access'))).toBeTruthy();
    });

    test('account protetto: lo dice prima di entrare', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/v1/auth/social/exchange/', (r) => json(r, 200, {
            access: fakeJwt(), refresh: fakeJwt(), next: '/', nuovo: false, password_annullata: true,
        }));
        await page.goto('/accesso-google#codice=abc123');
        await expect(page.getByText('la password che c\'era su questo account non vale più')).toBeVisible();
        await page.getByRole('button', { name: 'Continua' }).click();
        await expect(page).toHaveURL(/\/profile$/);
    });

    test('errore dal broker: messaggio sulla pagina di accesso', async ({ page }) => {
        await mockBaseApi(page);
        await page.goto('/login?social_error=no_account');
        await expect(page.getByRole('alert')).toContainText('non c\'è ancora un account');
        await page.route('**/api/v1/auth/social/exchange/', (r) => json(r, 400, { code: 'codice_scaduto' }));
        await page.goto('/accesso-google#codice=vecchio');
        await expect(page.getByRole('heading', { name: 'Accesso non riuscito' })).toBeVisible();
    });
});

test.describe('WhatsApp e avvisi', () => {
    const paid = order({ status: 'paid', status_label: 'Pagato', paid_at: new Date().toISOString(), tickets: paidTickets });

    test('senza add-on la pagina d\'ordine non chiede niente', async ({ page }) => {
        await mockBaseApi(page);
        await login(page);
        await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, paid));
        await page.route('**/api/comunicazione/whatsapp/', (r) => json(r, 200, { disponibile: false, attivo: false, numero: '', consenso_il: null, testo_consenso: '', numero_evento: '' }));
        await page.goto(`/ordini/${ORDER_ID}`);
        await expect(page.getByText('Pagamento confermato')).toBeVisible();
        await expect(page.getByTestId('whatsapp-consenso')).toHaveCount(0);
    });

    test('consenso dalla pagina d\'ordine: casella vuota finché non la spunti', async ({ page }) => {
        await mockBaseApi(page);
        await login(page);
        await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, paid));
        const salvati: unknown[] = [];
        const base = { disponibile: true, consenso_il: null, testo_consenso: 'Voglio ricevere su WhatsApp la conferma…', numero_evento: '+390211234567' };
        await page.route('**/api/comunicazione/whatsapp/', (r) => {
            if (r.request().method() === 'PUT') {
                salvati.push(r.request().postDataJSON());
                return json(r, 200, { ...base, attivo: true, numero: '+393331112222' });
            }
            return json(r, 200, { ...base, attivo: false, numero: '' });
        });
        await page.goto(`/ordini/${ORDER_ID}`);
        const box = page.getByTestId('whatsapp-consenso');
        await expect(box).toBeVisible();
        await box.getByLabel('Numero di cellulare').fill('333 111 2222');
        await box.getByRole('button', { name: 'Ricevi su WhatsApp' }).click();
        await expect(box.getByRole('alert')).toContainText('Spunta la casella');
        expect(salvati).toEqual([]);
        await box.getByRole('checkbox').check();
        await box.getByRole('button', { name: 'Ricevi su WhatsApp' }).click();
        await expect(page.getByTestId('whatsapp-attivo')).toContainText('+393331112222');
        expect(salvati).toEqual([{ numero: '333 111 2222', consenso: true, origine: 'ordine' }]);
    });

    test('gli avvisi dello staff in cima alla pagina dell\'evento', async ({ page }) => {
        await mockBaseApi(page);
        await page.route(/\/api\/comunicazione\/avvisi\/(\?.*)?$/, (r) => json(r, 200, { avvisi: [
            { id: 1, evento: 3, tipo: 'ingresso', titolo: 'Si entra dal cancello B', testo: 'Lato parcheggio', creato_il: new Date().toISOString() },
        ] }));
        await page.goto('/');
        const avvisi = page.getByTestId('avvisi-evento');
        await expect(avvisi).toContainText("Cambio d'ingresso");
        await expect(avvisi).toContainText('Si entra dal cancello B');
    });
});

test.describe('app Android', () => {
    test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 ElefixApp/12' });

    const APP = {
        elefix_public_base_url: 'https://elefix.example.test', slug: 'bh',
        android: { stato: 'locked', push: false, app_id: 'it.elefix.getinvolved.bh', versione: '' },
        desktop: { stato: 'locked', attivo: false, app_id: '', versione: '' }, whatsapp: { attivo: false },
    };

    test('add-on revocato: l\'app installata si ferma, con il motivo', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/comunicazione/app/', (r) => json(r, 200, APP));
        await page.route('https://elefix.example.test/api/v1/push/instances/bh/app-active/', (r) => json(r, 200, {
            active: false, reason: 'addon_inactive', status: 'locked', latest_version_code: 0, apk_url: '',
        }));
        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'App disattivata' })).toBeVisible();
        await expect(page.getByTestId('vetrina')).toHaveCount(0);
    });

    test('APK più nuovo pubblicato: propone l\'aggiornamento, senza rete passa', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/comunicazione/app/', (r) => json(r, 200, APP));
        await page.route('https://elefix.example.test/api/v1/push/instances/bh/app-active/', (r) => json(r, 200, {
            active: true, reason: '', status: 'active', latest_version_code: 13, apk_url: 'https://elefix.example.test/api/v1/push/apks/bh/latest.apk',
        }));
        await page.goto('/');
        await expect(page.getByRole('heading', { name: "C'è una nuova versione dell'app" })).toBeVisible();
        await expect(page.getByText('latest.apk')).toBeVisible();
    });

    test('primo avvio senza ELEFIX: dice quale indirizzo non risponde', async ({ page }) => {
        await mockBaseApi(page);
        await page.route('**/api/comunicazione/app/', (r) => json(r, 200, APP));
        await page.route('https://elefix.example.test/**', (r) => r.abort('connectionrefused'));
        await page.goto('/');
        await expect(page.getByRole('heading', { name: "Impossibile verificare l'app" })).toBeVisible();
        await expect(page.getByText('https://elefix.example.test/api/v1/push/instances/bh/app-active/')).toBeVisible();
    });
});
