// Giochi dell'evento nel pannello: modulo degli obiettivi di comunità (dal server al modulo e
// ritorno, validazione), giochi del catalogo da aggiungere, messaggi d'errore.
// `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    aCampoData, aggiungiTraguardo, avanzamento, cambiaTraguardo, daAggiungere, daCampoData, messaggioErrore, moduloDa,
    moduloVuoto, payloadDa, togliTraguardo, validaObiettivo, type GiocoEvento, type ObiettivoApi, type ObiettivoForm,
    type VoceCatalogo,
} from '../../src/giochi/obiettivi.ts';

const obiettivo: ObiettivoApi = {
    id: 3, evento: 7, titolo: 'Il cesto', descrizione: '', gioco: null, metrica: 'caramelle', soglia: 1000,
    inizio: '2027-09-01T10:00:00Z', fine: '2027-10-31T22:00:00Z', premio: 'Shot', premio_nascosto: true, attivo: true, ordine: 0,
    traguardi: [{ soglia: 750, premio: 'B', premio_nascosto: true }, { soglia: 250, premio: 'A', premio_nascosto: false }],
    valore: 412,
};

const valido = (over: Partial<ObiettivoForm> = {}): ObiettivoForm => ({ ...moduloDa(obiettivo), ...over });

test('date: dal server al campo datetime-local e ritorno', () => {
    const campo = aCampoData('2027-10-31T22:00:00Z');
    assert.match(campo, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    assert.equal(daCampoData(campo), '2027-10-31T22:00:00.000Z');
    assert.equal(aCampoData(null), '');
    assert.equal(aCampoData('non una data'), '');
    assert.equal(daCampoData(''), '');
});

test('modulo vuoto: parte adesso e finisce la sera della festa', () => {
    const f = moduloVuoto('2027-10-31', new Date('2027-09-01T10:00:00'));
    assert.equal(f.inizio, '2027-09-01T10:00');
    assert.equal(f.fine, '2027-10-31T23:59');
    assert.equal(f.metrica, 'caramelle');
    assert.equal(f.gioco, '');
    // Festa già passata o senza data: 30 giorni.
    assert.equal(moduloVuoto(null, new Date('2027-09-01T10:00:00')).fine, '2027-10-01T10:00');
    assert.equal(moduloVuoto('2020-01-01', new Date('2027-09-01T10:00:00')).fine, '2027-10-01T10:00');
});

test('dal server al modulo e ritorno: traguardi in ordine di soglia', () => {
    const f = moduloDa(obiettivo);
    assert.deepEqual(f.traguardi.map((t) => t.soglia), ['250', '750']);
    assert.notEqual(f.traguardi[0].key, f.traguardi[1].key);
    assert.deepEqual(validaObiettivo(f), {});
    const p = payloadDa({ ...f, gioco: '4', ordine: '' });
    assert.equal(p.gioco, 4);
    assert.equal(p.ordine, 0);
    assert.equal(p.soglia, 1000);
    assert.equal(p.inizio, '2027-09-01T10:00:00.000Z');
    assert.deepEqual(p.traguardi, [{ soglia: 250, premio: 'A', premio_nascosto: false }, { soglia: 750, premio: 'B', premio_nascosto: true }]);
    assert.equal(payloadDa(f).gioco, null);
});

test('validazione: campi obbligatori, date, soglie dei traguardi', () => {
    const e = validaObiettivo(valido({ titolo: ' ', soglia: '0', premio: '', fine: '' }));
    assert.deepEqual(Object.keys(e).sort(), ['fine', 'premio', 'soglia', 'titolo']);
    assert.ok(validaObiettivo(valido({ fine: valido().inizio })).fine?.includes("dopo l'inizio"));
    assert.ok(validaObiettivo(valido({ titolo: 'x'.repeat(121) })).titolo);
    let f = aggiungiTraguardo(valido());
    assert.match(validaObiettivo(f).traguardi ?? '', /soglia/);
    f = cambiaTraguardo(f, 2, { soglia: '250', premio: 'C' });
    assert.match(validaObiettivo(f).traguardi ?? '', /stessa soglia/);
    f = cambiaTraguardo(f, 2, { soglia: '1000' });
    assert.match(validaObiettivo(f).traguardi ?? '', /sotto la soglia/);
    f = cambiaTraguardo(f, 2, { soglia: '500', premio: '' });
    assert.match(validaObiettivo(f).traguardi ?? '', /premio/);
    f = togliTraguardo(f, 2);
    assert.deepEqual(validaObiettivo(f), {});
});

test('giochi da aggiungere: quelli del catalogo che l\'evento non ha', () => {
    const voce = (slug: string): VoceCatalogo => ({ slug, nome: slug, descrizione: '', sul_sito: 'giocabile', attivo_alla_creazione: true });
    const gioco = { slug: 'zucco' } as GiocoEvento;
    assert.deepEqual(daAggiungere([voce('zucco'), voce('escape-room')], [gioco]).map((v) => v.slug), ['escape-room']);
    assert.deepEqual(daAggiungere([voce('zucco')], [gioco]), []);
});

test('avanzamento e messaggi d\'errore', () => {
    assert.equal(avanzamento(obiettivo), '412 di 1000 caramelle (41%)'.replace('1000', new Intl.NumberFormat('it-IT').format(1000)));
    assert.match(avanzamento({ ...obiettivo, valore: 5000 }), /\(100%\)$/);
    assert.equal(messaggioErrore({ response: { data: { codice: 'gia_presente', errore: "Il gioco c'è già." } } }, 'x'), "Il gioco c'è già.");
    assert.equal(messaggioErrore({ response: { data: { detail: 'Serve il permesso.' } } }, 'x'), 'Serve il permesso.');
    assert.equal(messaggioErrore({ response: { data: { fine: ["L'obiettivo deve finire dopo l'inizio."] } } }, 'x'), "L'obiettivo deve finire dopo l'inizio.");
    assert.equal(messaggioErrore({ isAxiosError: true }, 'x'), 'Rete non disponibile. Riprova.');
    assert.equal(messaggioErrore(new Error('boh'), 'Ripiego.'), 'Ripiego.');
});
