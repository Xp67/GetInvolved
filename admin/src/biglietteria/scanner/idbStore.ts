// Archivio dello scanner su IndexedDB: un database per evento, così l'elenco dei
// biglietti, la coda e gli avvisi restano sul telefono anche se la pagina si chiude.

import type { ScannerTicket } from '../types';
import { MemoryScannerStore, type QueueItem, type ScanAlert, type ScannerStore } from './engine';

const VERSION = 1;

function promisify<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function done(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

export function scannerDbName(eventId: number | string) {
    return `getinvolved-scanner-ev${eventId}`;
}

export class IdbScannerStore implements ScannerStore {
    private db: IDBDatabase;

    private constructor(db: IDBDatabase) {
        this.db = db;
    }

    static open(eventId: number | string): Promise<IdbScannerStore> {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(scannerDbName(eventId), VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
                if (!db.objectStoreNames.contains('tickets')) db.createObjectStore('tickets', { keyPath: 'ticket_code' });
                if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' });
                if (!db.objectStoreNames.contains('alerts')) db.createObjectStore('alerts', { keyPath: 'id' });
            };
            req.onsuccess = () => resolve(new IdbScannerStore(req.result));
            req.onerror = () => reject(req.error);
            req.onblocked = () => reject(new Error('IndexedDB bloccato da un\'altra scheda'));
        });
    }

    private store(name: string, mode: IDBTransactionMode = 'readonly') {
        const tx = this.db.transaction(name, mode);
        return { tx, os: tx.objectStore(name) };
    }

    async getMeta<T = unknown>(key: string) {
        return (await promisify(this.store('meta').os.get(key))) as T | undefined;
    }

    async setMeta(key: string, value: unknown) {
        const { tx, os } = this.store('meta', 'readwrite');
        os.put(value, key);
        await done(tx);
    }

    async putTickets(tickets: ScannerTicket[]) {
        if (!tickets.length) return;
        const { tx, os } = this.store('tickets', 'readwrite');
        for (const t of tickets) os.put(t);
        await done(tx);
    }

    async getTicket(code: string) {
        return (await promisify(this.store('tickets').os.get(code))) as ScannerTicket | undefined;
    }

    async allTickets() {
        return (await promisify(this.store('tickets').os.getAll())) as ScannerTicket[];
    }

    async enqueue(item: QueueItem) {
        const { tx, os } = this.store('queue', 'readwrite');
        os.put(item);
        await done(tx);
    }

    async queue() {
        const items = (await promisify(this.store('queue').os.getAll())) as QueueItem[];
        return items.sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
    }

    async removeFromQueue(ids: string[]) {
        if (!ids.length) return;
        const { tx, os } = this.store('queue', 'readwrite');
        for (const id of ids) os.delete(id);
        await done(tx);
    }

    async updateQueueItem(item: QueueItem) {
        await this.enqueue(item);
    }

    async addAlerts(alerts: ScanAlert[]) {
        if (!alerts.length) return;
        const { tx, os } = this.store('alerts', 'readwrite');
        for (const a of alerts) os.add(a).onerror = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
        await done(tx);
    }

    async alerts() {
        const items = (await promisify(this.store('alerts').os.getAll())) as ScanAlert[];
        return items.sort((a, b) => b.detected_at.localeCompare(a.detected_at));
    }

    async markAlertsSeen() {
        const all = await this.alerts();
        const { tx, os } = this.store('alerts', 'readwrite');
        for (const a of all) if (!a.seen) os.put({ ...a, seen: true });
        await done(tx);
    }

    async clearAll() {
        const tx = this.db.transaction(['meta', 'tickets', 'queue', 'alerts'], 'readwrite');
        for (const n of ['meta', 'tickets', 'queue', 'alerts']) tx.objectStore(n).clear();
        await done(tx);
    }
}

/** IndexedDB se c'è, altrimenti memoria (la pagina avvisa che offline non sopravvive a un ricarico). */
export async function openScannerStore(eventId: number | string): Promise<{ store: ScannerStore; persistent: boolean }> {
    try {
        if (typeof indexedDB === 'undefined') throw new Error('IndexedDB assente');
        return { store: await IdbScannerStore.open(eventId), persistent: true };
    } catch (e) {
        console.warn('Scanner: IndexedDB non disponibile, uso la memoria', e);
        return { store: new MemoryScannerStore(), persistent: false };
    }
}
