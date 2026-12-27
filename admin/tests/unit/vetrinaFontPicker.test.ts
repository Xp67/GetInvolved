// Selettore dei font dell'allestimento: anteprime di Google Fonts, indirizzo,
// fonte del font scelto, campi da salvare. `npm run test:unit`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CATEGORY_CHIPS, checkFontUrl, currentChoice, fontFields, formatSize, initialTab, previewCssUrl, previewFamily,
    previewWeight, uniqueChars,
} from '../../src/vetrina/fontPicker.ts';

test('anteprima di Google: solo le lettere del campione, peso regolare o il più vicino', () => {
    assert.equal(uniqueChars('Halloween 2027'), 'Halowen 207');
    const url = previewCssUrl({ family: 'Rubik Glitch', weights: [400], wght: null }, 'Halloween');
    assert.equal(url, 'https://fonts.googleapis.com/css2?family=Rubik+Glitch:wght@400&text=Halowen&display=swap');
    assert.equal(previewWeight({ family: 'X', weights: [300, 700], wght: null }), 700);
    assert.equal(previewWeight({ family: 'X', weights: [100, 300], wght: null }), 300);
    assert.equal(previewWeight({ family: 'X', weights: [], wght: [500, 900] }), 500);
    assert.equal(previewWeight({ family: 'X', weights: [], wght: [100, 900] }), 400);
    // caratteri speciali del titolo codificati
    assert.match(previewCssUrl({ family: 'X', weights: [400], wght: null }, 'È & ?'), /text=%C3%88%20%26%3F&/);
});

test('famiglia di anteprima senza caratteri che rompono lo stile', () => {
    assert.equal(previewFamily('Creepster', 'heading'), '"Creepster", Impact, system-ui, sans-serif');
    assert.equal(previewFamily('A"; } b', 'body'), '"A  b", system-ui, sans-serif');
});

test('indirizzo: solo https, niente credenziali', () => {
    assert.equal(checkFontUrl('https://cdn.esempio.it/font.woff2'), null);
    assert.equal(checkFontUrl('https://fonts.googleapis.com/css2?family=Creepster'), null);
    assert.match(checkFontUrl('') ?? '', /Scrivi/);
    assert.match(checkFontUrl('http://cdn.esempio.it/a.woff2') ?? '', /https/);
    assert.match(checkFontUrl('ftp://x/a') ?? '', /https/);
    assert.match(checkFontUrl('non un url') ?? '', /non valido/);
    assert.match(checkFontUrl('https://a:b@cdn.esempio.it/x') ?? '', /password/);
});

test('fonte del font scelto e scheda iniziale', () => {
    assert.deepEqual(currentChoice('creepster', 'Creepster (horror)', null),
        { name: 'Creepster (horror)', source: 'bundle', sourceLabel: 'Consigliati', license: '' });
    const google = { id: 4, family: 'Rubik Glitch', source: 'google', license: 'OFL' };
    assert.deepEqual(currentChoice('creepster', 'Creepster', google),
        { name: 'Rubik Glitch', source: 'google', sourceLabel: 'Google Fonts', license: 'OFL' });
    assert.equal(currentChoice('x', undefined, { id: 5, family: 'Strega', source: 'indirizzo' }).sourceLabel, 'Da indirizzo');
    assert.equal(currentChoice('sistema', undefined, null).name, 'sistema');
    assert.equal(initialTab(null), 'consigliati');
    assert.equal(initialTab(google), 'google');
    assert.equal(initialTab({ id: 5, family: 'S', source: 'indirizzo' }), 'indirizzo');
});

test('campi da salvare: il font scaricato vince, stringa vuota per toglierlo', () => {
    assert.deepEqual(fontFields('heading', 'creepster', { id: 7, family: 'X', source: 'google' }),
        { heading_font: 'creepster', heading_font_custom: 7 });
    assert.deepEqual(fontFields('body', 'lora', null), { body_font: 'lora', body_font_custom: '' });
});

test('categorie e dimensioni', () => {
    assert.deepEqual(CATEGORY_CHIPS.map((c) => c.value), ['', 'display', 'serif', 'sans-serif', 'handwriting', 'monospace']);
    assert.equal(formatSize(0), '');
    assert.equal(formatSize(500), '1 kB');
    assert.equal(formatSize(245_000), '239 kB');
    assert.equal(formatSize(1_300_000), '1,2 MB');
});
