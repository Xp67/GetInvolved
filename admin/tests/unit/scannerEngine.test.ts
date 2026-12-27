// Logica offline dello scanner: coda, sincronizzazione, conflitti, ricerca.
// `npm run test:unit` (node --test, tipi tolti da Node 22).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MemoryScannerStore, ScannerEngine, ScannerNetworkError, computeLocalStats, parseTicketCode, searchTickets,
} from '../../src/biglietteria/scanner/engine.ts';
import type { HttpResult, ScannerApi } from '../../src/biglietteria/scanner/engine.ts';
import type { CheckinResponse, ScannerTicket, SyncScan } from '../../src/biglietteria/types.ts';

const A = '0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10';
const B = '1b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a11';
const C = '2b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a12';
const R = '3b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a13';

function ticket(code: string, holder: string, extra: Partial<ScannerTicket> = {}): ScannerTicket {
    return {
        ticket_code: code, holder_name: holder, category: 'Early bird', category_id: 10, status: 'valid',
        checked_in_at: null, order_reference: 'K4YASXMR', fiscal_status: 'to_print', fiscal_printed_at: null, ...extra,
    };
}

/** Server finto: tiene lo stato vero dei biglietti, può "cadere". */
class FakeServer implements ScannerApi {
    tickets = new Map<string, ScannerTicket>();
    down = false;
    calls: string[] = [];
    syncBodies: SyncScan[][] = [];
    seenScanIds = new Map<string, CheckinResponse>();
    clock = 0;

    constructor(list: ScannerTicket[]) { for (const t of list) this.tickets.set(t.ticket_code, { ...t }); }

    private guard(name: string) {
        this.calls.push(name);
        if (this.down) throw new ScannerNetworkError();
    }

    private time() { return new Date(Date.UTC(2027, 9, 30, 21, 0, this.clock++)).toISOString(); }

    async list(since?: string) {
        this.guard(since ? `list?since=${since}` : 'list');
        return { event: { id: 3, title: 'Halloween 2027' }, server_time: this.time(), titolo_fiscale_mode: 'registratore' as const,
                 tickets: [...this.tickets.values()].map(t => ({ ...t })) };
    }

    private doCheckin(code: string, at: string, offline: boolean): CheckinResponse {
        const t = this.tickets.get(code);
        if (!t) return { result: 'not_found', ok: false };
        if (t.status === 'void' || t.status === 'refunded') return { result: t.status, ok: false, ticket: { ...t } };
        if (t.status === 'used') {
            if (offline && t.checked_in_at && at < t.checked_in_at) t.checked_in_at = at;
            return { result: offline ? 'conflict' : 'already_used', ok: false, ticket: { ...t }, first_checked_in_at: t.checked_in_at };
        }
        t.status = 'used';
        t.checked_in_at = at;
        return { result: 'ok', ok: true, ticket: { ...t } };
    }

    async checkin(code: string, _device: string, scanId: string): Promise<HttpResult<CheckinResponse>> {
        this.guard('checkin');
        const r = this.doCheckin(code, '2027-10-30T21:30:00.000Z', false);
        this.seenScanIds.set(scanId, r);
        return { status: r.result === 'ok' ? 200 : r.result === 'not_found' ? 404 : 409, data: r };
    }

    async sync(_device: string, scans: SyncScan[]) {
        this.guard('sync');
        this.syncBodies.push(scans);
        const results = [...scans].sort((a, b) => a.scanned_at.localeCompare(b.scanned_at)).map(s => {
            const prev = this.seenScanIds.get(s.client_scan_id);
            const r = prev ? { ...prev, replay: true } : this.doCheckin(s.ticket_code, s.scanned_at, true);
            this.seenScanIds.set(s.client_scan_id, r);
            return { client_scan_id: s.client_scan_id, ticket_code: s.ticket_code, ...r };
        });
        return { results, summary: {}, server_time: this.time() };
    }

    async fiscal(code: string) {
        this.guard('fiscal');
        const t = this.tickets.get(code);
        if (!t) return { status: 404, data: { code: 'not_found', detail: 'Biglietto non trovato' } };
        if (t.status === 'void' || t.status === 'refunded') return { status: 409, data: { code: t.status, detail: 'Non valido' } };
        if (t.fiscal_status === 'printed') return { status: 409, data: { code: 'already_printed', detail: 'Già battuto' } };
        t.fiscal_status = 'printed';
        t.fiscal_printed_at = '2027-10-30T21:31:00.000Z';
        return { status: 200, data: { fiscal: { mode: 'registratore', status: 'printed', printed_at: t.fiscal_printed_at, printed_by: null } } };
    }

    async search(q: string) {
        this.guard('search');
        return [...this.tickets.values()].filter(t => t.holder_name.toLowerCase().includes(q.toLowerCase()));
    }

    async stats() {
        this.guard('stats');
        return computeLocalStats([...this.tickets.values()]);
    }
}

function setup(list = [ticket(A, 'Anna Bianchi'), ticket(B, 'Bea Verdi'), ticket(C, 'Nicolò Rossi'), ticket(R, 'Rita Neri', { status: 'refunded' })]) {
    const server = new FakeServer(list);
    const store = new MemoryScannerStore();
    let t = Date.UTC(2027, 9, 30, 21, 0, 0);
    let n = 0;
    const engine = new ScannerEngine(store, server, {
        deviceId: 'porta-1', now: () => new Date(t), newId: () => `scan-${++n}`, offlineHoldMs: 15000, batchSize: 2,
    });
    const advance = (ms: number) => { t += ms; };
    return { server, store, engine, advance };
}

test('parseTicketCode accetta il codice puro o dentro un URL', () => {
    assert.equal(parseTicketCode(` ${A.toUpperCase()} `), A);
    assert.equal(parseTicketCode(`https://busthorror.com/t/${A}?x=1`), A);
    assert.equal(parseTicketCode('non-un-codice'), null);
});

test('scarica l\'elenco completo e poi solo i cambiati da server_time', async () => {
    const { engine, server, store } = setup();
    const r1 = await engine.refresh();
    assert.equal(r1.full, true);
    assert.equal((await store.allTickets()).length, 4);
    assert.equal(await store.getMeta('fiscal_mode'), 'registratore');
    const since = await store.getMeta<string>('server_time');
    await engine.refresh();
    assert.equal(server.calls.at(-1), `list?since=${since}`);
});

test('check-in online: verde, poi rosso "già usato" con l\'ora del primo ingresso', async () => {
    const { engine } = setup();
    await engine.refresh();
    const ok = await engine.checkIn(A);
    assert.equal(ok.result, 'ok');
    assert.equal(ok.source, 'online');
    assert.equal(ok.ticket?.holder_name, 'Anna Bianchi');
    const again = await engine.checkIn(A);
    assert.equal(again.result, 'already_used');
    assert.equal(again.ok, false);
    assert.equal(again.first_checked_in_at, '2027-10-30T21:30:00.000Z');
    const bad = await engine.checkIn('roba a caso');
    assert.equal(bad.result, 'not_found');
});

test('senza rete: decide sulla copia locale, mette in coda e risponde subito alle scansioni seguenti', async () => {
    const { engine, server, store } = setup();
    await engine.refresh();
    server.down = true;
    const r = await engine.checkIn(A);
    assert.deepEqual([r.result, r.source], ['ok', 'offline']);
    assert.equal(engine.assumedOffline, true);
    const callsBefore = server.calls.length;
    const again = await engine.checkIn(A);
    assert.deepEqual([again.result, again.source], ['already_used', 'offline']);
    assert.equal(server.calls.length, callsBefore, 'nessuna attesa di rete mentre si è offline');
    assert.equal((await engine.checkIn(R)).result, 'refunded');
    assert.equal((await engine.checkIn('4b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a14')).result, 'not_found');
    const q = await store.queue();
    assert.equal(q.length, 1);
    assert.equal(q[0].ticket_code, A);
    assert.equal((await store.getTicket(A))?.status, 'used');
});

test('sincronizza la coda a lotti appena la rete torna', async () => {
    const { engine, server, store, advance } = setup();
    await engine.refresh();
    server.down = true;
    await engine.checkIn(A); advance(1000);
    await engine.checkIn(B); advance(1000);
    await engine.checkIn(C);
    assert.equal((await store.queue()).length, 3);
    const failed = await engine.sync();
    assert.equal(failed.remaining, 3);
    assert.ok(failed.error);
    server.down = false;
    const res = await engine.sync();
    assert.equal(res.sent, 3);
    assert.equal(res.remaining, 0);
    assert.equal(res.newAlerts.length, 0);
    assert.equal(server.syncBodies.length, 2, 'lotti da 2');
    assert.deepEqual(server.syncBodies[0].map(s => s.ticket_code), [A, B]);
    assert.equal(server.tickets.get(C)?.status, 'used');
    assert.equal(server.tickets.get(A)?.checked_in_at, '2027-10-30T21:00:00.000Z', 'ora della scansione offline');
});

test('conflitto: stesso QR entrato da un altro telefono mentre questo era offline', async () => {
    const { engine, server, store } = setup();
    await engine.refresh();
    server.down = true;
    await engine.checkIn(A);
    // Un altro telefono, online, fa entrare lo stesso QR
    server.down = false;
    server.tickets.get(A)!.status = 'used';
    server.tickets.get(A)!.checked_in_at = '2027-10-30T21:05:00.000Z';
    const res = await engine.sync();
    assert.equal(res.newAlerts.length, 1);
    const alert = res.newAlerts[0];
    assert.equal(alert.result, 'conflict');
    assert.equal(alert.holder_name, 'Anna Bianchi');
    assert.equal(alert.first_checked_in_at, '2027-10-30T21:00:00.000Z', 'il server tiene l\'ingresso più vecchio');
    assert.equal((await store.alerts()).length, 1);
    assert.equal((await store.alerts())[0].seen, false);
    await store.markAlertsSeen();
    assert.equal((await store.alerts())[0].seen, true);
    assert.equal((await store.queue()).length, 0);
});

test('biglietto rimborsato dopo l\'ultimo aggiornamento ed entrato offline: avviso', async () => {
    const { engine, server } = setup();
    await engine.refresh();
    server.down = true;
    await engine.checkIn(B);
    server.down = false;
    server.tickets.get(B)!.status = 'refunded';
    const res = await engine.sync();
    assert.deepEqual(res.newAlerts.map(a => a.result), ['refunded']);
});

test('timeout online ma il server l\'aveva registrato: la sincronizzazione non crea un falso conflitto', async () => {
    const { engine, server, store } = setup();
    await engine.refresh();
    // Il server riceve il check-in ma la risposta si perde
    const original = server.checkin.bind(server);
    server.checkin = async (code, device, id) => { await original(code, device, id); throw new ScannerNetworkError(); };
    const r = await engine.checkIn(A);
    assert.deepEqual([r.result, r.source], ['ok', 'offline']);
    server.checkin = original;
    const res = await engine.sync();
    assert.equal(res.newAlerts.length, 0);
    assert.equal((await store.queue()).length, 0);
});

test('l\'aggiornamento dell\'elenco non cancella un ingresso offline non ancora mandato', async () => {
    const { engine, server, store, advance } = setup();
    await engine.refresh();
    server.down = true;
    await engine.checkIn(A);
    server.down = false;
    advance(20000);
    // Il server non sa ancora dell'ingresso: A risulta "valid" nell'elenco
    await engine.refresh({ full: true });
    assert.equal((await store.getTicket(A))?.status, 'used');
    assert.equal((await engine.checkIn(A)).result, 'ok', 'online: il server lo vede ancora valido');
});

test('titolo battuto online, offline in coda, poi sincronizzato', async () => {
    const { engine, server, store } = setup();
    await engine.refresh();
    const online = await engine.markFiscal(A);
    assert.equal(online.status, 'printed');
    assert.equal((await store.getTicket(A))?.fiscal_status, 'printed');
    assert.equal((await engine.markFiscal(A)).status, 'already_printed');
    server.down = true;
    const offline = await engine.markFiscal(B);
    assert.equal(offline.status, 'queued');
    assert.equal((await engine.markFiscal(R)).status, 'rejected');
    server.down = false;
    const res = await engine.sync();
    assert.equal(res.remaining, 0);
    assert.equal(server.tickets.get(B)?.fiscal_status, 'printed');
});

test('contatori locali: entrati, venduti, entrati senza titolo', async () => {
    const { engine, server } = setup();
    await engine.refresh();
    await engine.checkIn(A);
    await engine.checkIn(B);
    await engine.markFiscal(A);
    server.down = true;
    const { stats, source } = await engine.stats();
    assert.equal(source, 'offline');
    assert.deepEqual(stats, { sold: 3, checked_in: 2, not_checked_in: 1, fiscal_printed: 1, fiscal_to_print: 2, checked_in_without_fiscal: 1 });
});

test('ricerca per nome offline: senza accenti, più parole, codice ordine esatto', async () => {
    const list = [ticket(A, 'Anna Bianchi'), ticket(B, 'Bea Verdi', { order_reference: 'PLCMY5LJ' }), ticket(C, 'Nicolò Rossi')];
    assert.deepEqual(searchTickets(list, 'nicolo').map(t => t.holder_name), ['Nicolò Rossi']);
    assert.deepEqual(searchTickets(list, 'bianchi anna').map(t => t.holder_name), ['Anna Bianchi']);
    assert.deepEqual(searchTickets(list, 'plcmy5lj').map(t => t.holder_name), ['Bea Verdi']);
    assert.deepEqual(searchTickets(list, 'a'), [], 'almeno 2 caratteri');
    const { engine, server } = setup(list);
    await engine.refresh();
    server.down = true;
    const r = await engine.search('ross');
    assert.equal(r.source, 'offline');
    assert.deepEqual(r.results.map(t => t.holder_name), ['Nicolò Rossi']);
});

test('ricerca online unita alla locale, lo stato in coda vince', async () => {
    const { engine, server } = setup();
    await engine.refresh();
    server.down = true;
    await engine.checkIn(A);
    server.down = false;
    engine.markOnline();
    const r = await engine.search('anna');
    assert.equal(r.source, 'online');
    assert.equal(r.results.length, 1);
    assert.equal(r.results[0].status, 'used');
});

test('una sola sincronizzazione alla volta', async () => {
    const { engine, server } = setup();
    await engine.refresh();
    server.down = true;
    await engine.checkIn(A);
    server.down = false;
    const [a, b] = await Promise.all([engine.sync(), engine.sync()]);
    assert.equal(a, b);
    assert.equal(server.syncBodies.length, 1);
});
