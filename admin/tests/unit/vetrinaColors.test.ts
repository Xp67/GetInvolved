// Colori dell'allestimento nel pannello: validazione e avvisi di contrasto.
// `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrastColor, contrastRatio, contrastWarnings, isHexColor } from '../../src/vetrina/colors.ts';

test('solo #RRGGBB è un colore valido (come il server)', () => {
    assert.ok(isHexColor('#FF6600'));
    assert.ok(isHexColor('#ff6600'));
    for (const bad of ['#FFF', 'FF6600', 'red', '#GG0000', '', '#FF66001', null]) assert.equal(isHexColor(bad), false, String(bad));
});

test('contrasto WCAG', () => {
    assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF')), 21);
    assert.equal(contrastRatio('#123456', 'boh'), 1);
    assert.equal(contrastColor('#FFFFFF'), '#000000');
    assert.equal(contrastColor('#7C3AED'), '#FFFFFF');
});

test('avvisi quando il testo non si legge', () => {
    const ok = { background_color: '#0B0B0B', surface_color: '#1A1A1A', text_color: '#F5F5F5', primary_color: '#FF6600', accent_color: '#7A00CC' };
    assert.deepEqual(contrastWarnings(ok), []);
    const bad = { ...ok, text_color: '#222222' };
    const warnings = contrastWarnings(bad);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /^Testo sullo sfondo/);
});
