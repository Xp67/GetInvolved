// Sezioni degli add-on documenti, headless con API simulate: spese con la lettura
// dello scontrino (add-on AI) e senza (fallback a mano), bonifici senza Open Banking.
import { test, expect } from '@playwright/test';

function fakeJwt() {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user_id: 9 })}.firma`;
}

const ADMIN = {
    id: 9, username: 'marta', email: 'marta@esempio.it', first_name: 'Marta', last_name: 'Ferri',
    is_super_admin: true, is_staff_member: true, all_permissions: [],
};
const EVENTO = { id: 3, title: 'Notte delle Zucche 2027', status: 'PUBLISHED', date: '2027-10-31' };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

async function setup(page, { aiAttiva }) {
    const state = { spese: [], creata: null };
    await page.addInitScript((token) => {
        localStorage.setItem('access', token);
        localStorage.setItem('refresh', 'refresh-finto');
    }, fakeJwt());
    await page.route('**/api/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/user/profile/') return json(ADMIN);
        if (url.pathname === '/api/vetrina/') return json({ event: EVENTO, theme: null, preview: false });
        if (url.pathname === '/api/event/') return json([EVENTO]);
        if (url.pathname === '/api/spese/' && req.method() === 'GET') {
            return json({ spese: state.spese, addon: { ai_attiva: aiAttiva, stato: aiAttiva ? 'active' : 'locked', subscribe_url: '' } });
        }
        if (url.pathname === '/api/spese/' && req.method() === 'POST') {
            const body = req.postData() || '';
            state.creata = body;
            const importo = Number(/name="importo_cents"\r\n\r\n(\d+)/.exec(body)?.[1] || 0);
            const letta = body.includes('name="proposta"');
            state.spese.push({ id: 1, evento: 3, descrizione: 'Zucche', categoria: 'allestimento', categoria_label: 'Allestimento e scenografia',
                importo_cents: importo, valuta: 'EUR', data: '2027-10-20', esercente: 'Ferramenta', ha_foto: true, letta_da_ai: letta,
                importo_proposto_cents: letta ? 2340 : null, confidenza: 0.9, creata_da: 'Marta', creata_il: '2027-10-20T10:00:00Z' });
            return json(state.spese.at(-1), 201);
        }
        if (url.pathname === '/api/spese/riepilogo/') {
            const tot = state.spese.reduce((a, s) => a + s.importo_cents, 0);
            return json({ evento: { id: 3, title: EVENTO.title }, spese_cents: tot, numero_spese: state.spese.length,
                per_categoria: [], incassi_netti_cents: 3000, margine_cents: 3000 - tot });
        }
        if (url.pathname === '/api/spese/analizza/') {
            return json({ importo_cents: 2340, valuta: 'EUR', esercente: 'Ferramenta', data: '2027-10-20', confidenza: 0.94, proposta: 'tok' });
        }
        if (url.pathname === '/api/bonifici/stato/') {
            return json({ addon_attivo: false, ambiente: 'sandbox', connessione: null, errore_connessione: null, da_verificare: 0,
                impostazioni: { attivo: true, intestatario: 'Bus Thorror APS', iban: 'IT60X0542811101000000123456', banca: '', giorni_per_pagare: 3, utilizzabile: true } });
        }
        if (url.pathname === '/api/bonifici/ordini/') {
            return json({ count: 1, next: null, previous: null, results: [{ id: 'a1b2', reference: 'AB3K9XZ2', status: 'pending', status_label: 'In attesa di pagamento',
                buyer_email: 'anna@esempio.it', buyer_name: 'Anna Bianchi', total_cents: 3000, currency: 'eur', quantity: 2,
                expires_at: '2027-10-04T10:00:00Z', created_at: '2027-10-01T10:00:00Z', paid_at: null, causale: 'BIGLIETTI AB3K9XZ2', event_id: 3 }] });
        }
        if (url.pathname === '/api/bonifici/movimenti/') return json({ count: 0, next: null, previous: null, results: [] });
        return json([]);
    });
    return state;
}

test('spese: l\'importo letto dallo scontrino si controlla e si salva', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const state = await setup(page, { aiAttiva: true });
    await page.goto('/gestione/dashboard?section=spese');
    await expect(page.getByTestId('spese-section')).toBeVisible();
    await expect(page.getByTestId('spese-fallback')).toHaveCount(0);
    await page.getByRole('button', { name: 'Aggiungi spesa' }).click();
    await page.getByTestId('foto-input').setInputFiles({ name: 'scontrino.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await expect(page.getByTestId('lettura-ok')).toBeVisible();
    await expect(page.getByTestId('importo')).toHaveValue('23,40');
    await page.getByLabel('Descrizione').fill('Zucche');
    await page.getByTestId('importo').fill('24');
    await page.getByRole('dialog').getByRole('button', { name: 'Aggiungi spesa' }).click();
    await expect(page.getByTestId('spesa-row')).toHaveCount(1);
    expect(state.creata).toContain('2400');
    expect(state.creata).toContain('name="proposta"');
    await expect(page.getByText('Letto dallo scontrino: 23,40 €')).toBeVisible();
    await expect(page.getByTestId('margine')).toHaveText('6,00 €');
});

test('spese senza add-on AI: importo a mano', async ({ page }) => {
    await setup(page, { aiAttiva: false });
    await page.goto('/gestione/dashboard?section=spese');
    await expect(page.getByTestId('spese-fallback')).toBeVisible();
    await page.getByRole('button', { name: 'Aggiungi spesa' }).click();
    await page.getByTestId('foto-input').setInputFiles({ name: 'scontrino.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await expect(page.getByTestId('lettura-ok')).toHaveCount(0);
    await expect(page.getByTestId('importo')).toHaveValue('');
});

test('bonifici senza Open Banking: segna come pagato', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(page, { aiAttiva: false });
    await page.goto('/gestione/dashboard?section=bonifici');
    await expect(page.getByTestId('bonifici-fallback')).toBeVisible();
    await expect(page.getByTestId('ordine-bonifico')).toContainText('BIGLIETTI AB3K9XZ2');
    await page.getByTestId('segna-pagato').click();
    await expect(page.getByRole('dialog')).toContainText('Hai ricevuto il bonifico?');
});
