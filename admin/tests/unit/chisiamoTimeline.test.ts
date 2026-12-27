// Linea del tempo di "Chi siamo": ordine (uguale al server), validazione del modulo, immagini.
// `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareTappe, imageProblem, quandoLabel, sortTappe, validateTappa, type TappaForm } from '../../src/chisiamo/timeline.ts';

const t = (id: number, anno: number, data: string | null = null, ordine = 0) => ({ id, anno, data, ordine });

test('ordine cronologico: anno, senza data prima, data, ordine manuale, id', () => {
    const sorted = sortTappe([
        t(1, 2024, '2024-10-31'), t(2, 2022), t(3, 2024), t(4, 2024, '2024-10-31', 5), t(5, 2024, '2024-03-01'), t(6, 2024, '2024-10-31'),
    ]);
    assert.deepEqual(sorted.map((x) => x.id), [2, 3, 5, 1, 6, 4]);
    assert.equal(compareTappe(t(1, 2020), t(1, 2020)), 0);
});

test('etichetta: data in italiano o solo anno', () => {
    assert.equal(quandoLabel(t(1, 2023)), '2023');
    assert.match(quandoLabel(t(1, 2024, '2024-10-31')), /31 ottobre 2024/);
});

const form = (over: Partial<TappaForm> = {}): TappaForm => ({
    anno: '2024', data: '', titolo: 'Festa', testo: '', tipo: 'evento', luogo: '', pubblicata: true, ordine: '0', ...over,
});

test('validazione come il server', () => {
    assert.deepEqual(validateTappa(form()), {});
    assert.ok(validateTappa(form({ titolo: '  ' })).titolo);
    assert.ok(validateTappa(form({ anno: '' })).anno);
    assert.deepEqual(validateTappa(form({ anno: '', data: '2021-05-01' })), {});
    assert.ok(validateTappa(form({ anno: '1800' })).anno);
    assert.match(validateTappa(form({ anno: '2020', data: '2021-05-01' })).data ?? '', /2021/);
    assert.ok(validateTappa(form({ ordine: '-1' })).ordine);
});

test('immagini: formato e peso', () => {
    assert.equal(imageProblem({ size: 1000, type: 'image/png' }), null);
    assert.match(imageProblem({ size: 1000, type: 'image/bmp' }) ?? '', /Formato/);
    assert.match(imageProblem({ size: 6 * 1024 * 1024, type: 'image/jpeg' }) ?? '', /5 MB/);
});
