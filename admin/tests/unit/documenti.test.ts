// Funzioni pure delle sezioni fatture, bonifici, liberatorie, spese.
// `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    centsToInput, daysUntil, euroToCents, formatIban, idFiscale, toneFattura, toneLiberatoria, toneMovimento,
} from '../../src/documenti/helpers.ts';

test('importi scritti a mano -> centesimi', () => {
    assert.equal(euroToCents('23,40'), 2340);
    assert.equal(euroToCents('23.4'), 2340);
    assert.equal(euroToCents('€ 1.234,50'), 123450);
    assert.equal(euroToCents(' 7 '), 700);
    for (const bad of ['', 'abc', '0', '0,00', '-5', '1,234', '12,345']) assert.equal(euroToCents(bad), null, bad);
});

test('centesimi -> campo di testo e ritorno', () => {
    assert.equal(centsToInput(2340), '23,40');
    assert.equal(centsToInput(null), '');
    assert.equal(euroToCents(centsToInput(123456)), 123456);
});

test('giorni alla scadenza del consenso', () => {
    const now = new Date('2027-10-01T12:00:00Z');
    assert.equal(daysUntil('2027-10-15T12:00:00Z', now), 14);
    assert.equal(daysUntil('2027-09-30T12:00:00Z', now), -1);
    assert.equal(daysUntil(null, now), null);
    assert.equal(daysUntil('boh', now), null);
});

test('toni degli stati', () => {
    assert.equal(toneFattura('consegnata'), 'ok');
    assert.equal(toneFattura('scartata'), 'danger');
    assert.equal(toneFattura('sconosciuto'), 'neutral');
    assert.equal(toneMovimento('da_verificare'), 'danger');
    assert.equal(toneLiberatoria('firmata'), 'ok');
    assert.equal(toneLiberatoria(null), 'danger');
});

test('IBAN a gruppi e identificativo fiscale', () => {
    assert.equal(formatIban('it60x0542811101000000123456'), 'IT60 X054 2811 1010 0000 0123 456');
    assert.equal(idFiscale({ partita_iva: '01234567890', codice_fiscale: '' }), 'P.IVA 01234567890');
    assert.equal(idFiscale({ partita_iva: '', codice_fiscale: 'RSSMRA80A01L219X' }), 'CF RSSMRA80A01L219X');
    assert.equal(idFiscale({}), '');
});
