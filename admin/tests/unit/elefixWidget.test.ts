// Identità dell'utente per il widget feedback ELEFIX (guida ELEFIX §6.2).
// `npm run test:unit`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identifyWidgetUser, widgetUser, type WidgetHost, type WidgetUser } from '../../src/elefixWidget.ts';

const marco = { id: 7, email: 'marco@example.test', first_name: 'Marco', last_name: 'Rossi', username: 'marco' };

test('nome, email e id in forma di stringa', () => {
    assert.deepEqual(widgetUser(marco), { id: '7', email: 'marco@example.test', name: 'Marco Rossi' });
    assert.deepEqual(widgetUser({ id: 3, email: '', first_name: '', last_name: '', username: 'u3' }),
        { id: '3', email: undefined, name: 'u3' });
});

test('widget non ancora montato: identità in ELEFIX_CONFIG, senza perdere il resto', () => {
    const host: WidgetHost = { ELEFIX_CONFIG: { position: 'bottom-left' } };
    identifyWidgetUser(marco, host);
    assert.deepEqual(host.ELEFIX_CONFIG, { position: 'bottom-left', user: widgetUser(marco) });
});

test('widget già montato: identify', () => {
    const seen: WidgetUser[] = [];
    const host: WidgetHost = { ELEFIX: { identify: (u) => seen.push(u) } };
    identifyWidgetUser(marco, host);
    assert.deepEqual(seen, [widgetUser(marco)]);
});

test('senza utente o con un widget rotto non succede niente', () => {
    const host: WidgetHost = {};
    identifyWidgetUser(null, host);
    assert.equal(host.ELEFIX_CONFIG, undefined);
    const broken: WidgetHost = { ELEFIX: { identify: () => { throw new Error('rotto'); } } };
    assert.doesNotThrow(() => identifyWidgetUser(marco, broken));
});
