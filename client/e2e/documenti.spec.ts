import { expect, test } from '@playwright/test';
import { ORDER_ID, config, json, login, mockBaseApi, order, paidTickets } from './mocks';

// Add-on documenti lato sito: bonifico e fattura al checkout, fattura e liberatorie dalla pagina d'ordine.

const bonificoInfo = {
    provider: 'bonifico', flow: 'bonifico', intestatario: 'Bus Thorror APS', iban: 'IT60X0542811101000000123456', banca: '',
    causale: 'BIGLIETTI K4YASXMR', amount_cents: 1500, currency: 'eur',
    expires_at: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(),
};

test('checkout con bonifico e fattura: IBAN e causale nella pagina d’ordine', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.route('**/api/biglietteria/config/', (r) => json(r, 200, { ...config, bonifico_available: true, bonifico_days: 3 }));
    const bodies: Array<Record<string, unknown>> = [];
    const pending = order({ payment_provider: 'bonifico', total_cents: 1500, subtotal_cents: 1500,
        expires_at: bonificoInfo.expires_at, expires_in_seconds: 3 * 24 * 3600 });
    await page.route('**/api/biglietteria/checkout/', (r) => {
        bodies.push(r.request().postDataJSON());
        if (bodies.length === 1) {
            return json(r, 400, { code: 'fattura_non_valida', detail: 'Controlla i dati per la fattura.',
                fattura: { codice_destinatario: ['Codice destinatario sconosciuto.'] } });
        }
        return json(r, 201, { order: pending, payment: bonificoInfo });
    });
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, pending));

    await page.goto('/biglietti');
    await page.getByRole('button', { name: 'Aggiungi un biglietto Early bird' }).click();
    await page.getByLabel(/Bonifico bancario/).check();
    await page.getByLabel('Mi serve la fattura').check();
    const form = page.getByTestId('fattura-form');
    await form.getByLabel('Ragione sociale').fill('Zucche Srl');
    await form.getByRole('textbox', { name: 'Partita IVA' }).fill('123');
    await page.getByRole('button', { name: 'Prenota e paga con bonifico' }).first().click();
    // controllo nel sito: nessuna chiamata con una P.IVA sbagliata
    await expect(form.getByText('La partita IVA italiana ha 11 cifre.')).toBeVisible();
    expect(bodies).toHaveLength(0);

    await form.getByRole('textbox', { name: 'Partita IVA' }).fill('01234567890');
    await form.getByLabel('Codice destinatario (SDI)').fill('ABC1234');
    await form.getByLabel('Indirizzo (via e numero)').fill('Via Roma 1');
    await form.getByLabel('CAP').fill('10100');
    await form.getByLabel('Comune').fill('Torino');
    await form.getByLabel('Provincia').fill('to');
    await page.getByRole('button', { name: 'Prenota e paga con bonifico' }).first().click();
    // errore del server sul campo
    await expect(form.getByText('Codice destinatario sconosciuto.')).toBeVisible();
    await page.getByRole('button', { name: 'Prenota e paga con bonifico' }).first().click();

    await expect(page).toHaveURL(new RegExp(`/ordini/${ORDER_ID}$`));
    expect(bodies[1].metodo).toBe('bonifico');
    expect(bodies[1].fattura).toMatchObject({ tipo: 'azienda', partita_iva: '01234567890', provincia: 'TO' });
    const panel = page.getByTestId('bonifico-panel');
    await expect(panel).toContainText('IT60 X054 2811 1010 0000 0123 456');
    await expect(panel).toContainText('BIGLIETTI K4YASXMR');
    await expect(panel).toContainText('15,00');
    await expect(page.getByRole('button', { name: /Paga/ })).toHaveCount(0);
});

test('senza bonifico attivo il checkout non lo propone', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    await page.goto('/biglietti');
    await page.getByRole('button', { name: 'Aggiungi un biglietto Early bird' }).click();
    await expect(page.getByText('Mi serve la fattura')).toBeVisible();
    await expect(page.getByLabel(/Bonifico bancario/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Vai al pagamento' }).first()).toBeVisible();
});

test('fattura chiesta dopo dalla pagina d’ordine', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    const paid = order({ status: 'paid', status_label: 'Pagato', tickets: paidTickets, paid_at: new Date().toISOString() });
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, paid));
    let saved: Record<string, unknown> | null = null;
    await page.route(`**/api/fatture/ordini/${ORDER_ID}/`, (r) => {
        if (r.request().method() === 'PUT') {
            saved = r.request().postDataJSON();
            return json(r, 200, { ...saved, stato: 'richiesta', stato_label: 'Da emettere', numero: '', richiesta_il: '', emessa_il: null, pdf_disponibile: false });
        }
        return json(r, 404, { code: 'nessuna_richiesta', fatturabile: true });
    });
    await page.goto(`/ordini/${ORDER_ID}`);
    const sezione = page.getByTestId('fattura-section');
    await sezione.getByRole('button', { name: 'Chiedi la fattura' }).click();
    await sezione.getByLabel('Privato').check();
    await sezione.getByLabel('Nome e cognome').fill('Mario Rossi');
    await sezione.getByLabel('Codice fiscale').fill('rssmra80a01l219x');
    await sezione.getByLabel('Indirizzo (via e numero)').fill('Via Po 2');
    await sezione.getByLabel('CAP').fill('10123');
    await sezione.getByLabel('Comune').fill('Torino');
    await sezione.getByLabel('Provincia').fill('TO');
    await sezione.getByRole('button', { name: 'Chiedi la fattura' }).click();
    await expect(sezione.getByText('Fattura richiesta')).toBeVisible();
    await expect(sezione.getByRole('button', { name: 'Scarica il documento di cortesia' })).toBeVisible();
    expect(saved).toMatchObject({ tipo: 'privato', codice_fiscale: 'RSSMRA80A01L219X', partita_iva: '' });
});

test('liberatoria senza firma online: PDF, firma a mano, copia caricata', async ({ page }) => {
    await login(page);
    await mockBaseApi(page);
    const paid = order({ status: 'paid', status_label: 'Pagato', tickets: [paidTickets[0]], paid_at: new Date().toISOString() });
    await page.route(`**/api/biglietteria/orders/${ORDER_ID}/`, (r) => json(r, 200, paid));
    const code = paidTickets[0].ticket_code;
    let lib: Record<string, unknown> | null = null;
    await page.route(`**/api/liberatorie/biglietti/${code}/`, (r) => json(r, 200, {
        ticket_code: code, firma_online: false,
        richieste: [{ tipo: 'foto_video', titolo: 'Liberatoria foto e video', obbligatoria: true, liberatoria: lib }],
    }));
    let prepared: Record<string, unknown> | null = null;
    await page.route(`**/api/liberatorie/biglietti/${code}/foto_video/`, (r) => {
        prepared = r.request().postDataJSON();
        lib = { id: 'a3b2c1d0-0000-4000-8000-000000000001', tipo: 'foto_video', stato: 'da_firmare', metodo: 'manuale',
            signer_url: '', ha_firmato: false, nota_verifica: '' };
        return json(r, 201, { liberatoria: lib, avviso: '' });
    });
    let uploaded = false;
    await page.route('**/api/liberatorie/*/carica/', (r) => {
        uploaded = true;
        lib = { ...lib, stato: 'caricata' };
        return json(r, 200, lib);
    });

    await page.goto(`/ordini/${ORDER_ID}`);
    const blocco = page.getByTestId(`liberatorie-${code}`);
    await blocco.getByRole('button', { name: 'Compila e firma' }).click();
    const dialog = page.getByRole('dialog', { name: 'Liberatoria foto e video' });
    await expect(dialog.getByLabel('Nome', { exact: true })).toHaveValue('Mario');
    await expect(dialog.getByLabel('Cognome', { exact: true })).toHaveValue('Rossi');
    await dialog.getByRole('button', { name: 'Prepara il documento' }).click();
    await expect(blocco.getByRole('button', { name: 'Scarica il PDF da firmare' })).toBeVisible();
    expect(prepared).toMatchObject({ nome: 'Mario', cognome: 'Rossi', email: 'mario@example.com' });

    await blocco.locator('input[type=file]').setInputFiles({ name: 'firmata.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) });
    await expect(blocco.getByText('Copia caricata: la controlliamo noi')).toBeVisible();
    await expect(blocco.getByText('In verifica')).toBeVisible();
    expect(uploaded).toBe(true);
});
