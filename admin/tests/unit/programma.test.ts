// Programma della serata nell'editor dell'evento: ordine, righe, validazione, dati
// inviati. `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    PROGRAM_MAX_ITEMS, addRow, isDirty, moveRow, removeRow, rowsFromProgram, toPayload, updateRow, validateRows,
    type ProgramItem,
} from '../../src/eventi/program.ts';

const item = (id: number, order: number, time = '22:00', title = `T${id}`): ProgramItem => ({ id, order, time, title, text: '' });

test('dal server: ordine per order poi id, ora senza secondi', () => {
    const rows = rowsFromProgram([item(3, 1), item(2, 0, '23:00:00'), item(1, 1)]);
    assert.deepEqual(rows.map((r) => r.title), ['T2', 'T1', 'T3']);
    assert.equal(rows[0].time, '23:00');
    assert.deepEqual(rowsFromProgram(null), []);
});

test('aggiungi, sposta, elimina', () => {
    let rows = rowsFromProgram([item(1, 0), item(2, 1), item(3, 2)]);
    rows = moveRow(rows, 2, -1);
    assert.deepEqual(rows.map((r) => r.title), ['T1', 'T3', 'T2']);
    assert.equal(moveRow(rows, 0, -1), rows, 'oltre il bordo non cambia');
    assert.equal(moveRow(rows, 2, 1), rows);
    rows = removeRow(rows, 0);
    assert.deepEqual(rows.map((r) => r.title), ['T3', 'T2']);
    rows = addRow(rows);
    assert.equal(rows.length, 3);
    assert.notEqual(rows[2].key, rows[1].key);
    assert.equal(new Set(addRow(rows).map((r) => r.key)).size, 4);
    let full = rows;
    for (let i = 0; i < 40; i++) full = addRow(full);
    assert.equal(full.length, PROGRAM_MAX_ITEMS);
});

test('validazione come il server', () => {
    const rows = updateRow(addRow([]), 0, { time: '25:00', title: '  ' });
    const e = validateRows(rows)[rows[0].key];
    assert.ok(e.time && e.title);
    const ok = updateRow(rows, 0, { time: '01:30', title: 'Concorso' });
    assert.deepEqual(validateRows(ok), {});
    const long = updateRow(ok, 0, { text: 'x'.repeat(501) });
    assert.ok(validateRows(long)[ok[0].key].text);
});

test('dati inviati e modifiche non salvate', () => {
    const saved = [item(1, 0, '22:00:00', 'Apertura')];
    let rows = rowsFromProgram(saved);
    assert.equal(isDirty(rows, saved), false);
    rows = updateRow(rows, 0, { title: ' Apertura cancelli ', text: ' Con il QR ' });
    assert.equal(isDirty(rows, saved), true);
    assert.deepEqual(toPayload(rows), { program: [{ time: '22:00', title: 'Apertura cancelli', text: 'Con il QR' }] });
});
