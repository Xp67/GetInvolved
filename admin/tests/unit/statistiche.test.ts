// Sezione "Statistiche" del pannello: dalla risposta di /api/elefix/analytics/ alla vista
// (stati non disponibile / vuota / dati, periodo, giorni mancanti, quote) e numeri dei giochi.
// `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    etichettaCanale, nomePagina, NOTA_CONSENSO, numeriGiochi, quota, serieGiorni, spiegaMotivo, vistaDa,
    type DashboardApi,
} from '../../src/statistiche/dati.ts';

const OGGI = new Date(2026, 11, 27, 15, 0); // 27 dicembre 2026, ora locale

const piena: DashboardApi = {
    available: true,
    measurement_id: 'G-TEST',
    summary_7d: { users: 40, sessions: 55, page_views: 120, events: 300, days: 7 },
    summary_30d: { users: 150, sessions: 210, page_views: 480, events: 1100, days: 30 },
    top_pages: [
        { path: '/biglietti', title: 'Biglietti', views: 30, users: 20 },
        { path: '/', title: '', views: 80, users: 35 },
    ],
    traffic_sources: [
        { channel: 'Organic Social', sessions: 15, users: 12 },
        { channel: 'Direct', sessions: 45, users: 30 },
    ],
    by_day: [
        { date: '2026-12-27', views: 10, users: 5 },
        { date: '2026-12-25', views: 7, users: 4 },
        { date: '2026-11-20', views: 99, users: 9 }, // fuori dai 30 giorni
    ],
    realtime_active_users: 3,
};

test('non disponibile: ogni motivo ha un testo chiaro', () => {
    for (const reason of ['elefix_not_configured', 'ga4_setup_pending', 'ga4_not_configured', 'elefix_unreachable', 'elefix_error', 'exception', 'boh']) {
        const v = vistaDa({ available: false, reason }, 7, OGGI);
        assert.equal(v.stato, 'non_disponibile');
        if (v.stato !== 'non_disponibile') return;
        assert.ok(v.titolo.length > 0 && v.testo.length > 0);
    }
    const pending = vistaDa({ available: false, reason: 'ga4_setup_pending', ga4_setup_status: 'provisioning' }, 7, OGGI);
    assert.ok(pending.stato === 'non_disponibile' && pending.testo.includes('banner del consenso'));
    assert.equal(pending.stato === 'non_disponibile' && pending.dettaglio, 'Stato: provisioning');
    assert.match(spiegaMotivo({ available: false, reason: 'ga4_not_configured' }).testo, /non è attivo/);
    assert.equal(spiegaMotivo({ available: false }).testo, NOTA_CONSENSO);
});

test('risposta assente o strana = non disponibile, mai un errore', () => {
    assert.equal(vistaDa(null, 7, OGGI).stato, 'non_disponibile');
    assert.equal(vistaDa({} as DashboardApi, 30, OGGI).stato, 'non_disponibile');
});

test('GA4 attivo ma tutto a zero = vuota (in attesa del consenso)', () => {
    const v = vistaDa({ available: true, measurement_id: 'G-X', summary_7d: { users: 0 }, summary_30d: {}, by_day: [], top_pages: [], realtime_active_users: 0 }, 7, OGGI);
    assert.deepEqual(v, { stato: 'vuota', measurementId: 'G-X' });
});

test('periodo 7 e 30: riepilogo giusto e giorni completi', () => {
    const v7 = vistaDa(piena, 7, OGGI);
    assert.equal(v7.stato, 'dati');
    if (v7.stato !== 'dati') return;
    assert.equal(v7.riepilogo.users, 40);
    assert.equal(v7.giorni.length, 7);
    assert.equal(v7.giorni[0].date, '2026-12-21');
    assert.deepEqual(v7.giorni.at(-1), { date: '2026-12-27', views: 10, users: 5 });
    assert.equal(v7.giorni.find((g) => g.date === '2026-12-26')?.views, 0);
    assert.equal(v7.oraSulSito, 3);

    const v30 = vistaDa(piena, 30, OGGI);
    assert.ok(v30.stato === 'dati');
    if (v30.stato !== 'dati') return;
    assert.equal(v30.riepilogo.page_views, 480);
    assert.equal(v30.giorni.length, 30);
    assert.equal(v30.giorni.reduce((t, g) => t + g.views, 0), 17); // il 20 novembre resta fuori
});

test('pagine e sorgenti ordinate, con quote ed etichette in italiano', () => {
    const v = vistaDa(piena, 7, OGGI);
    if (v.stato !== 'dati') throw new Error('attesi dati');
    assert.deepEqual(v.pagine.map((p) => p.path), ['/', '/biglietti']);
    assert.deepEqual(v.sorgenti.map((s) => [s.etichetta, s.quota]), [['Diretto (indirizzo o QR)', 75], ['Social', 25]]);
    assert.equal(v.dispositivi, null); // ELEFIX oggi non li manda
});

test('dispositivi, se un giorno arrivano', () => {
    const v = vistaDa({ ...piena, devices: [{ deviceCategory: 'desktop', users: 1 }, { deviceCategory: 'mobile', users: 3 }] } as DashboardApi, 7, OGGI);
    if (v.stato !== 'dati') throw new Error('attesi dati');
    assert.deepEqual(v.dispositivi?.map((d) => [d.etichetta, d.quota]), [['Telefono', 75], ['Computer', 25]]);
});

test('valori sporchi diventano zero', () => {
    const g = serieGiorni([{ date: '2026-12-27', views: -3, users: NaN }], 7, OGGI);
    assert.deepEqual(g.at(-1), { date: '2026-12-27', views: 0, users: 0 });
    assert.equal(quota(1, 0), 0);
    assert.equal(quota(1, 3), 33);
});

test('nomi di pagine e canali', () => {
    assert.equal(nomePagina({ path: '/', title: '' }), 'Home');
    assert.equal(nomePagina({ path: '/giochi', title: '(not set)' }), '/giochi');
    assert.equal(nomePagina({ path: '/giochi', title: 'Giochi' }), 'Giochi');
    assert.equal(etichettaCanale('Referral'), 'Link da altri siti');
    assert.equal(etichettaCanale('Cross-network'), 'Cross-network');
    assert.equal(etichettaCanale(''), 'Non attribuito');
});

test('numeri dei giochi: totale partite e ordine per giocatori', () => {
    const r = numeriGiochi([
        { nome: 'Zucco', giocatori: 4, partite_valide: 10, attivo: true },
        { nome: 'Escape', giocatori: 9, partite_valide: 12, attivo: true },
    ]);
    assert.equal(r.partite, 22);
    assert.deepEqual(r.righe.map((g) => g.nome), ['Escape', 'Zucco']);
});
