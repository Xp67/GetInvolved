// Logica dello scanner all'ingresso, senza React e senza rete diretta: archivio e API
// arrivano da fuori (IndexedDB e axios nel browser, finti nei test). Riferimento:
// docs/API_BIGLIETTERIA.md, sezione 8.
//
// Regole:
// - online: POST checkin/ con un tempo massimo (3 s). Se la rete non risponde, o il
//   server risponde 5xx, si decide sulla copia locale e la scansione va in coda;
// - dopo un errore di rete si resta "offline" per qualche secondo, così le scansioni
//   seguenti rispondono subito invece di aspettare ogni volta il tempo massimo;
// - la coda si manda a lotti (max 2000) a sync/ appena la rete torna; i risultati
//   `conflict`, `void`, `refunded`, `not_found`, `wrong_event` diventano avvisi;
// - "titolo battuto" (8.5) offline va in coda anche lui.
//
// Solo `import type`: il file gira anche con `node --test` (tipi tolti da Node).

import type {
    CheckinResponse, FiscalInfo, ScanResult, ScannerListResponse, ScannerStats, ScannerTicket,
    SyncResponse, SyncScan,
} from '../types';

// --- Archivio --------------------------------------------------------------------

export interface QueueItem {
    /** client_scan_id della scansione (o id della battitura). */
    id: string;
    kind: 'checkin' | 'fiscal';
    ticket_code: string;
    scanned_at: string;
    attempts: number;
}

export interface ScanAlert {
    /** client_scan_id: un avviso per scansione. */
    id: string;
    result: ScanResult | 'fiscal_rejected';
    ticket_code: string;
    holder_name: string;
    category: string;
    first_checked_in_at: string | null;
    scanned_at: string;
    detected_at: string;
    seen: boolean;
}

export interface ScannerStore {
    getMeta<T = unknown>(key: string): Promise<T | undefined>;
    setMeta(key: string, value: unknown): Promise<void>;
    putTickets(tickets: ScannerTicket[]): Promise<void>;
    getTicket(code: string): Promise<ScannerTicket | undefined>;
    allTickets(): Promise<ScannerTicket[]>;
    enqueue(item: QueueItem): Promise<void>;
    queue(): Promise<QueueItem[]>;
    removeFromQueue(ids: string[]): Promise<void>;
    updateQueueItem(item: QueueItem): Promise<void>;
    addAlerts(alerts: ScanAlert[]): Promise<void>;
    alerts(): Promise<ScanAlert[]>;
    markAlertsSeen(): Promise<void>;
    clearAll(): Promise<void>;
}

/** Archivio in memoria: test e ripiego se IndexedDB non c'è (navigazione privata). */
export class MemoryScannerStore implements ScannerStore {
    meta = new Map<string, unknown>();
    tickets = new Map<string, ScannerTicket>();
    items = new Map<string, QueueItem>();
    alertMap = new Map<string, ScanAlert>();

    async getMeta<T = unknown>(key: string) { return this.meta.get(key) as T | undefined; }
    async setMeta(key: string, value: unknown) { this.meta.set(key, value); }
    async putTickets(tickets: ScannerTicket[]) { for (const t of tickets) this.tickets.set(t.ticket_code, { ...t }); }
    async getTicket(code: string) { const t = this.tickets.get(code); return t ? { ...t } : undefined; }
    async allTickets() { return [...this.tickets.values()].map(t => ({ ...t })); }
    async enqueue(item: QueueItem) { this.items.set(item.id, { ...item }); }
    async queue() { return [...this.items.values()].sort((a, b) => a.scanned_at.localeCompare(b.scanned_at)); }
    async removeFromQueue(ids: string[]) { for (const id of ids) this.items.delete(id); }
    async updateQueueItem(item: QueueItem) { this.items.set(item.id, { ...item }); }
    async addAlerts(alerts: ScanAlert[]) { for (const a of alerts) if (!this.alertMap.has(a.id)) this.alertMap.set(a.id, a); }
    async alerts() { return [...this.alertMap.values()].sort((a, b) => b.detected_at.localeCompare(a.detected_at)); }
    async markAlertsSeen() { for (const a of this.alertMap.values()) a.seen = true; }
    async clearAll() { this.meta.clear(); this.tickets.clear(); this.items.clear(); this.alertMap.clear(); }
}

// --- API -------------------------------------------------------------------------

/** La richiesta non ha avuto risposta utile (rete giù, timeout, 5xx). */
export class ScannerNetworkError extends Error {
    constructor(message = 'Rete non disponibile') {
        super(message);
        this.name = 'ScannerNetworkError';
    }
}

export interface HttpResult<T> { status: number; data: T }

export interface ScannerApi {
    list(since?: string): Promise<ScannerListResponse>;
    checkin(ticketCode: string, deviceId: string, clientScanId: string): Promise<HttpResult<CheckinResponse>>;
    sync(deviceId: string, scans: SyncScan[]): Promise<SyncResponse>;
    fiscal(ticketCode: string): Promise<HttpResult<{ code?: string; detail?: string; fiscal?: FiscalInfo }>>;
    search(q: string): Promise<ScannerTicket[]>;
    stats(): Promise<ScannerStats>;
}

// --- Esiti -----------------------------------------------------------------------

export interface ScanOutcome {
    result: ScanResult | 'forbidden' | 'invalid';
    ok: boolean;
    ticket?: ScannerTicket;
    first_checked_in_at?: string | null;
    /** online = risposta del server; offline = decisione sulla copia locale. */
    source: 'online' | 'offline';
    code: string;
    scanned_at: string;
}

export interface FiscalOutcome {
    ok: boolean;
    status: 'printed' | 'already_printed' | 'queued' | 'rejected' | 'not_found' | 'error';
    detail?: string;
    fiscal?: FiscalInfo;
}

export interface SyncOutcome {
    sent: number;
    remaining: number;
    newAlerts: ScanAlert[];
    error?: string;
}

const BAD_RESULTS = new Set<string>(['conflict', 'void', 'refunded', 'not_found', 'wrong_event']);
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Testo del QR -> ticket_code. Accetta anche un URL che contiene il codice. */
export function parseTicketCode(raw: string): string | null {
    const m = String(raw || '').match(UUID_RE);
    return m ? m[0].toLowerCase() : null;
}

/** Minuscole e senza accenti, per la ricerca per nome. */
export function normalizeText(s: string): string {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export function randomId(): string {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    // Pagina non sicura (http in sviluppo): basta che sia unico sul telefono.
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
        const r = Math.floor(Math.random() * 16);
        return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/** Il titolo fiscale manca: biglietto entrato senza scontrino (piano B). */
export function needsFiscal(t: Pick<ScannerTicket, 'status' | 'fiscal_status'>): boolean {
    return (t.status === 'valid' || t.status === 'used') && t.fiscal_status !== 'printed' && t.fiscal_status !== 'issued';
}

/** Contatori calcolati sulla copia locale (come 8.6). */
export function computeLocalStats(tickets: ScannerTicket[]): ScannerStats {
    let sold = 0, checkedIn = 0, printed = 0, withoutFiscal = 0;
    for (const t of tickets) {
        if (t.status !== 'valid' && t.status !== 'used') continue;
        sold++;
        const hasFiscal = t.fiscal_status === 'printed' || t.fiscal_status === 'issued';
        if (hasFiscal) printed++;
        if (t.status === 'used') {
            checkedIn++;
            if (!hasFiscal) withoutFiscal++;
        }
    }
    return {
        sold, checked_in: checkedIn, not_checked_in: sold - checkedIn,
        fiscal_printed: printed, fiscal_to_print: sold - printed, checked_in_without_fiscal: withoutFiscal,
    };
}

/** Ricerca sulla copia locale: nome del titolare, codice ordine esatto o inizio del codice biglietto. */
export function searchTickets(tickets: ScannerTicket[], query: string, limit = 50): ScannerTicket[] {
    const q = normalizeText(query);
    if (q.length < 2) return [];
    const words = q.split(/\s+/).filter(Boolean);
    const out = tickets.filter(t => {
        if (t.order_reference && t.order_reference.toLowerCase() === q) return true;
        if (q.length >= 6 && t.ticket_code.toLowerCase().startsWith(q)) return true;
        const name = normalizeText(t.holder_name);
        return words.every(w => name.includes(w));
    });
    out.sort((a, b) => a.holder_name.localeCompare(b.holder_name, 'it'));
    return out.slice(0, limit);
}

export interface EngineOptions {
    deviceId: string;
    now?: () => Date;
    newId?: () => string;
    /** Dopo un errore di rete, per quanti ms si decide subito sulla copia locale. */
    offlineHoldMs?: number;
    batchSize?: number;
}

export class ScannerEngine {
    readonly store: ScannerStore;
    readonly api: ScannerApi;
    readonly deviceId: string;
    private now: () => Date;
    private newId: () => string;
    private offlineHoldMs: number;
    private batchSize: number;
    private offlineUntil = 0;
    private syncing: Promise<SyncOutcome> | null = null;

    constructor(store: ScannerStore, api: ScannerApi, opts: EngineOptions) {
        this.store = store;
        this.api = api;
        this.deviceId = opts.deviceId;
        this.now = opts.now ?? (() => new Date());
        this.newId = opts.newId ?? randomId;
        this.offlineHoldMs = opts.offlineHoldMs ?? 15000;
        this.batchSize = Math.min(opts.batchSize ?? 500, 2000);
    }

    /** true se l'ultima chiamata è fallita da poco: si risponde dalla copia locale. */
    get assumedOffline(): boolean {
        return this.now().getTime() < this.offlineUntil;
    }

    markOnline() { this.offlineUntil = 0; }

    private markOffline() { this.offlineUntil = this.now().getTime() + this.offlineHoldMs; }

    // --- elenco ---------------------------------------------------------------

    /** Scarica l'elenco (completo la prima volta, poi solo i cambiati da `server_time`). */
    async refresh(opts: { full?: boolean } = {}): Promise<{ changed: number; full: boolean }> {
        const since = opts.full ? undefined : await this.store.getMeta<string>('server_time');
        let resp: ScannerListResponse;
        try {
            resp = await this.api.list(since || undefined);
        } catch (e) {
            if (e instanceof ScannerNetworkError) this.markOffline();
            throw e;
        }
        this.markOnline();
        const pending = await this.store.queue();
        const pendingCheckin = new Set(pending.filter(i => i.kind === 'checkin').map(i => i.ticket_code));
        const pendingFiscal = new Set(pending.filter(i => i.kind === 'fiscal').map(i => i.ticket_code));
        const merged: ScannerTicket[] = [];
        for (const t of resp.tickets) {
            const local = (pendingCheckin.has(t.ticket_code) || pendingFiscal.has(t.ticket_code))
                ? await this.store.getTicket(t.ticket_code) : undefined;
            const next = { ...t };
            // Ingresso fatto offline e non ancora mandato: il server non lo sa ancora.
            if (local && pendingCheckin.has(t.ticket_code) && t.status === 'valid' && local.status === 'used') {
                next.status = 'used';
                next.checked_in_at = local.checked_in_at;
            }
            if (local && pendingFiscal.has(t.ticket_code) && local.fiscal_status === 'printed' && !['printed', 'issued'].includes(String(t.fiscal_status))) {
                next.fiscal_status = 'printed';
                next.fiscal_printed_at = local.fiscal_printed_at;
            }
            merged.push(next);
        }
        await this.store.putTickets(merged);
        await this.store.setMeta('server_time', resp.server_time);
        await this.store.setMeta('event_title', resp.event?.title ?? '');
        await this.store.setMeta('fiscal_mode', resp.titolo_fiscale_mode);
        await this.store.setMeta('last_refresh_at', this.now().toISOString());
        return { changed: resp.tickets.length, full: !since };
    }

    // --- check-in -------------------------------------------------------------

    async checkIn(raw: string): Promise<ScanOutcome> {
        const scannedAt = this.now().toISOString();
        const code = parseTicketCode(raw);
        if (!code) return { result: 'not_found', ok: false, source: this.assumedOffline ? 'offline' : 'online', code: String(raw || ''), scanned_at: scannedAt };
        const clientScanId = this.newId();

        if (!this.assumedOffline) {
            try {
                const res = await this.api.checkin(code, this.deviceId, clientScanId);
                this.markOnline();
                if (res.status === 403) return { result: 'forbidden', ok: false, source: 'online', code, scanned_at: scannedAt };
                if (res.status === 400) return { result: 'invalid', ok: false, source: 'online', code, scanned_at: scannedAt };
                const data = res.data;
                if (data.ticket) await this.store.putTickets([data.ticket]);
                return {
                    result: data.result, ok: !!data.ok, ticket: data.ticket,
                    first_checked_in_at: data.first_checked_in_at ?? data.ticket?.checked_in_at ?? null,
                    source: 'online', code, scanned_at: scannedAt,
                };
            } catch (e) {
                if (!(e instanceof ScannerNetworkError)) throw e;
                this.markOffline();
            }
        }
        return this.checkInLocal(code, clientScanId, scannedAt);
    }

    /** Decisione sulla copia locale; se entra, la scansione va in coda. */
    async checkInLocal(code: string, clientScanId: string, scannedAt: string): Promise<ScanOutcome> {
        const ticket = await this.store.getTicket(code);
        const base = { source: 'offline' as const, code, scanned_at: scannedAt };
        if (!ticket) return { ...base, result: 'not_found', ok: false };
        if (ticket.status === 'void' || ticket.status === 'refunded') return { ...base, result: ticket.status, ok: false, ticket };
        if (ticket.status === 'used') {
            return { ...base, result: 'already_used', ok: false, ticket, first_checked_in_at: ticket.checked_in_at };
        }
        const updated: ScannerTicket = { ...ticket, status: 'used', checked_in_at: scannedAt };
        await this.store.putTickets([updated]);
        await this.store.enqueue({ id: clientScanId, kind: 'checkin', ticket_code: code, scanned_at: scannedAt, attempts: 0 });
        return { ...base, result: 'ok', ok: true, ticket: updated };
    }

    // --- titolo battuto (8.5) -------------------------------------------------

    async markFiscal(code: string): Promise<FiscalOutcome> {
        const local = await this.store.getTicket(code);
        if (!this.assumedOffline) {
            try {
                const res = await this.api.fiscal(code);
                this.markOnline();
                if (res.status === 200) {
                    await this.setLocalFiscal(code, res.data.fiscal?.printed_at ?? this.now().toISOString());
                    return { ok: true, status: 'printed', fiscal: res.data.fiscal };
                }
                if (res.data?.code === 'already_printed') {
                    await this.setLocalFiscal(code, res.data.fiscal?.printed_at ?? null);
                    return { ok: true, status: 'already_printed', fiscal: res.data.fiscal, detail: res.data.detail };
                }
                if (res.status === 404) return { ok: false, status: 'not_found', detail: res.data?.detail };
                return { ok: false, status: 'rejected', detail: res.data?.detail || 'Titolo non registrato.' };
            } catch (e) {
                if (!(e instanceof ScannerNetworkError)) throw e;
                this.markOffline();
            }
        }
        if (!local) return { ok: false, status: 'not_found', detail: 'Biglietto non presente nell\'elenco locale.' };
        if (local.status !== 'valid' && local.status !== 'used') return { ok: false, status: 'rejected', detail: 'Biglietto non valido.' };
        if (local.fiscal_status === 'printed' || local.fiscal_status === 'issued') return { ok: true, status: 'already_printed' };
        const at = this.now().toISOString();
        await this.setLocalFiscal(code, at);
        await this.store.enqueue({ id: `fiscal-${this.newId()}`, kind: 'fiscal', ticket_code: code, scanned_at: at, attempts: 0 });
        return { ok: true, status: 'queued' };
    }

    private async setLocalFiscal(code: string, at: string | null) {
        const t = await this.store.getTicket(code);
        if (t) await this.store.putTickets([{ ...t, fiscal_status: 'printed', fiscal_printed_at: at }]);
    }

    // --- sincronizzazione (8.4) -----------------------------------------------

    /** Manda la coda. Una sola sincronizzazione alla volta. */
    sync(): Promise<SyncOutcome> {
        if (!this.syncing) {
            this.syncing = this.doSync().finally(() => { this.syncing = null; });
        }
        return this.syncing;
    }

    private async doSync(): Promise<SyncOutcome> {
        const newAlerts: ScanAlert[] = [];
        let sent = 0;
        try {
            // Ingressi a lotti, dal più vecchio
            for (;;) {
                const batch = (await this.store.queue()).filter(i => i.kind === 'checkin').slice(0, this.batchSize);
                if (!batch.length) break;
                const resp = await this.api.sync(this.deviceId, batch.map(i => ({
                    ticket_code: i.ticket_code, scanned_at: i.scanned_at, client_scan_id: i.id,
                })));
                this.markOnline();
                const byId = new Map(batch.map(i => [i.id, i]));
                const tickets: ScannerTicket[] = [];
                for (const r of resp.results || []) {
                    if (r.ticket) tickets.push(r.ticket);
                    if (BAD_RESULTS.has(r.result)) {
                        const item = byId.get(r.client_scan_id);
                        newAlerts.push({
                            id: r.client_scan_id,
                            result: r.result,
                            ticket_code: r.ticket_code,
                            holder_name: r.ticket?.holder_name ?? '',
                            category: r.ticket?.category ?? '',
                            first_checked_in_at: r.first_checked_in_at ?? r.ticket?.checked_in_at ?? null,
                            scanned_at: item?.scanned_at ?? '',
                            detected_at: this.now().toISOString(),
                            seen: false,
                        });
                    }
                }
                if (tickets.length) await this.store.putTickets(tickets);
                if (newAlerts.length) await this.store.addAlerts(newAlerts);
                // Tolte dalla coda solo quelle che il server ha confermato
                const answered = new Set((resp.results || []).map(r => r.client_scan_id));
                const done = batch.filter(i => answered.has(i.id)).map(i => i.id);
                await this.store.removeFromQueue(done);
                sent += done.length;
                if (resp.server_time) await this.store.setMeta('last_sync_at', resp.server_time);
                if (done.length < batch.length) break; // risposta incompleta: si riprova dopo
            }
            // Titoli battuti offline, uno per volta
            for (const item of (await this.store.queue()).filter(i => i.kind === 'fiscal')) {
                const res = await this.api.fiscal(item.ticket_code);
                this.markOnline();
                if (res.status === 200 || res.data?.code === 'already_printed') {
                    await this.store.removeFromQueue([item.id]);
                    sent++;
                } else if (res.status === 404 || res.status === 409) {
                    const t = await this.store.getTicket(item.ticket_code);
                    const alert: ScanAlert = {
                        id: item.id, result: 'fiscal_rejected', ticket_code: item.ticket_code,
                        holder_name: t?.holder_name ?? '', category: t?.category ?? '', first_checked_in_at: null,
                        scanned_at: item.scanned_at, detected_at: this.now().toISOString(), seen: false,
                    };
                    newAlerts.push(alert);
                    await this.store.addAlerts([alert]);
                    await this.store.removeFromQueue([item.id]);
                } else {
                    await this.store.updateQueueItem({ ...item, attempts: item.attempts + 1 });
                }
            }
        } catch (e) {
            if (!(e instanceof ScannerNetworkError)) throw e;
            this.markOffline();
            return { sent, remaining: (await this.store.queue()).length, newAlerts, error: e.message };
        }
        return { sent, remaining: (await this.store.queue()).length, newAlerts };
    }

    // --- ricerca e contatori --------------------------------------------------

    async searchLocal(q: string): Promise<ScannerTicket[]> {
        return searchTickets(await this.store.allTickets(), q);
    }

    /** Ricerca online (8.3: anche nome ed email dell'account) unita a quella locale. */
    async search(q: string): Promise<{ results: ScannerTicket[]; source: 'online' | 'offline' }> {
        const local = await this.searchLocal(q);
        if (normalizeText(q).length < 2 || this.assumedOffline) return { results: local, source: 'offline' };
        try {
            const remote = await this.api.search(q);
            this.markOnline();
            const byCode = new Map<string, ScannerTicket>();
            // Lo stato locale vince se c'è un ingresso in coda non ancora sincronizzato
            const pending = new Set((await this.store.queue()).filter(i => i.kind === 'checkin').map(i => i.ticket_code));
            for (const t of remote) byCode.set(t.ticket_code, t);
            for (const t of local) if (!byCode.has(t.ticket_code) || pending.has(t.ticket_code)) byCode.set(t.ticket_code, t);
            const results = [...byCode.values()].sort((a, b) => a.holder_name.localeCompare(b.holder_name, 'it')).slice(0, 50);
            return { results, source: 'online' };
        } catch (e) {
            if (!(e instanceof ScannerNetworkError)) throw e;
            this.markOffline();
            return { results: local, source: 'offline' };
        }
    }

    async localStats(): Promise<ScannerStats> {
        return computeLocalStats(await this.store.allTickets());
    }

    /** Contatori del server (tutti i telefoni) o, senza rete, quelli locali. */
    async stats(): Promise<{ stats: ScannerStats; source: 'online' | 'offline' }> {
        if (!this.assumedOffline) {
            try {
                const s = await this.api.stats();
                this.markOnline();
                const pending = (await this.store.queue()).filter(i => i.kind === 'checkin').length;
                // Gli ingressi ancora in coda il server non li conta
                if (pending) {
                    return {
                        stats: { ...s, checked_in: s.checked_in + pending, not_checked_in: Math.max(0, s.not_checked_in - pending) },
                        source: 'online',
                    };
                }
                return { stats: s, source: 'online' };
            } catch (e) {
                if (!(e instanceof ScannerNetworkError)) throw e;
                this.markOffline();
            }
        }
        return { stats: await this.localStats(), source: 'offline' };
    }
}
