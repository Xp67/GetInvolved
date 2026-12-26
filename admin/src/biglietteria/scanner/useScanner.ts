// Hook React dello scanner: apre l'archivio locale, tiene aggiornato l'elenco
// (ogni minuto, `since`), manda la coda appena c'è rete e tiene lo schermo acceso.

import { useCallback, useEffect, useRef, useState } from 'react';
import { createScannerApi } from '../api';
import type { ScannerStats } from '../types';
import { ScannerEngine, randomId, type ScanAlert, type ScanOutcome, type FiscalOutcome } from './engine';
import { openScannerStore } from './idbStore';

const DEVICE_KEY = 'gi-scanner-device-id';
const REFRESH_MS = 60_000;
const SYNC_MS = 10_000;
const STATS_MS = 30_000;

export function getDeviceId(): string {
    try {
        let id = localStorage.getItem(DEVICE_KEY);
        if (!id) {
            id = `telefono-${randomId().slice(0, 6)}`;
            localStorage.setItem(DEVICE_KEY, id);
        }
        return id;
    } catch {
        return `telefono-${randomId().slice(0, 6)}`;
    }
}

export interface ScannerState {
    ready: boolean;
    loadError: string;
    persistent: boolean;
    online: boolean;
    eventTitle: string;
    fiscalMode: 'registratore' | 'provider' | '';
    ticketCount: number;
    lastRefreshAt: string;
    lastSyncAt: string;
    pending: number;
    alerts: ScanAlert[];
    stats: ScannerStats | null;
    statsSource: 'online' | 'offline';
    deviceId: string;
}

const initial: ScannerState = {
    ready: false, loadError: '', persistent: true, online: true, eventTitle: '', fiscalMode: '',
    ticketCount: 0, lastRefreshAt: '', lastSyncAt: '', pending: 0, alerts: [], stats: null,
    statsSource: 'offline', deviceId: '',
};

function browserOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function useScanner(eventId: string | number | undefined) {
    const [state, setState] = useState<ScannerState>(initial);
    const engineRef = useRef<ScannerEngine | null>(null);
    const [newAlerts, setNewAlerts] = useState<ScanAlert[]>([]);

    const refreshState = useCallback(async () => {
        const engine = engineRef.current;
        if (!engine) return;
        const [queue, alerts, tickets, title, mode, lastRefreshAt, lastSyncAt] = await Promise.all([
            engine.store.queue(), engine.store.alerts(), engine.store.allTickets(),
            engine.store.getMeta<string>('event_title'), engine.store.getMeta<string>('fiscal_mode'),
            engine.store.getMeta<string>('last_refresh_at'), engine.store.getMeta<string>('last_sync_at'),
        ]);
        setState(s => ({
            ...s,
            pending: queue.length, alerts, ticketCount: tickets.length,
            eventTitle: title || s.eventTitle,
            fiscalMode: (mode as ScannerState['fiscalMode']) || s.fiscalMode,
            lastRefreshAt: lastRefreshAt || '', lastSyncAt: lastSyncAt || '',
            online: browserOnline() && !engine.assumedOffline,
        }));
    }, []);

    const loadStats = useCallback(async () => {
        const engine = engineRef.current;
        if (!engine) return;
        try {
            const { stats, source } = await engine.stats();
            setState(s => ({ ...s, stats, statsSource: source, online: browserOnline() && !engine.assumedOffline }));
        } catch {
            const stats = await engine.localStats();
            setState(s => ({ ...s, stats, statsSource: 'offline' }));
        }
    }, []);

    const syncNow = useCallback(async () => {
        const engine = engineRef.current;
        if (!engine) return null;
        try {
            const res = await engine.sync();
            if (res.newAlerts.length) setNewAlerts(res.newAlerts);
            return res;
        } catch (e) {
            console.error('Scanner: sincronizzazione', e);
            return null;
        } finally {
            await refreshState();
            loadStats();
        }
    }, [refreshState, loadStats]);

    const refreshNow = useCallback(async (full = false) => {
        const engine = engineRef.current;
        if (!engine) return false;
        // Prima la coda, così l'elenco del server contiene già i nostri ingressi
        if ((await engine.store.queue()).length) await syncNow();
        try {
            await engine.refresh({ full });
            return true;
        } catch (e) {
            console.warn('Scanner: elenco non aggiornato', e);
            return false;
        } finally {
            await refreshState();
            loadStats();
        }
    }, [refreshState, loadStats, syncNow]);

    // Apertura
    useEffect(() => {
        if (eventId === undefined) return;
        let cancelled = false;
        (async () => {
            const { store, persistent } = await openScannerStore(eventId);
            if (cancelled) return;
            const engine = new ScannerEngine(store, createScannerApi(eventId), { deviceId: getDeviceId() });
            engineRef.current = engine;
            setState(s => ({ ...s, persistent, deviceId: engine.deviceId }));
            await refreshState();
            const hadCopy = (await store.allTickets()).length > 0;
            const ok = await refreshNow(!hadCopy);
            if (cancelled) return;
            if (!ok && !hadCopy) {
                setState(s => ({ ...s, ready: true, loadError: 'Elenco dei biglietti non scaricato: serve la rete almeno la prima volta.' }));
            } else {
                setState(s => ({ ...s, ready: true, loadError: '' }));
            }
        })();
        return () => { cancelled = true; };
    }, [eventId, refreshState, refreshNow]);

    // Aggiornamenti periodici e ritorno della rete
    useEffect(() => {
        if (!state.ready) return;
        const refreshTimer = window.setInterval(() => { refreshNow(); }, REFRESH_MS);
        const syncTimer = window.setInterval(async () => {
            const engine = engineRef.current;
            if (engine && (await engine.store.queue()).length) syncNow();
        }, SYNC_MS);
        const statsTimer = window.setInterval(() => { loadStats(); }, STATS_MS);
        const onOnline = () => { engineRef.current?.markOnline(); refreshNow(); };
        const onOffline = () => setState(s => ({ ...s, online: false }));
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        return () => {
            window.clearInterval(refreshTimer);
            window.clearInterval(syncTimer);
            window.clearInterval(statsTimer);
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, [state.ready, refreshNow, syncNow, loadStats]);

    const scan = useCallback(async (raw: string): Promise<ScanOutcome | null> => {
        const engine = engineRef.current;
        if (!engine) return null;
        const outcome = await engine.checkIn(raw);
        refreshState();
        loadStats();
        // Rete tornata dopo uno scan offline: manda subito la coda
        if (outcome.source === 'online' && (await engine.store.queue()).length) syncNow();
        return outcome;
    }, [refreshState, loadStats, syncNow]);

    const markFiscal = useCallback(async (code: string): Promise<FiscalOutcome | null> => {
        const engine = engineRef.current;
        if (!engine) return null;
        const res = await engine.markFiscal(code);
        refreshState();
        loadStats();
        return res;
    }, [refreshState, loadStats]);

    const search = useCallback(async (q: string) => {
        const engine = engineRef.current;
        if (!engine) return { results: [], source: 'offline' as const };
        const res = await engine.search(q);
        refreshState();
        return res;
    }, [refreshState]);

    const getTicket = useCallback(async (code: string) => engineRef.current?.store.getTicket(code), []);

    const markAlertsSeen = useCallback(async () => {
        await engineRef.current?.store.markAlertsSeen();
        setNewAlerts([]);
        await refreshState();
    }, [refreshState]);

    return { state, scan, markFiscal, search, getTicket, syncNow, refreshNow, markAlertsSeen, newAlerts, clearNewAlerts: () => setNewAlerts([]) };
}

/** Schermo sempre acceso finché la pagina è aperta (Wake Lock dove c'è). */
export function useWakeLock(active: boolean) {
    const [supported] = useState(() => typeof navigator !== 'undefined' && 'wakeLock' in navigator);
    const [locked, setLocked] = useState(false);
    useEffect(() => {
        if (!active || !supported) return;
        let sentinel: { release: () => Promise<void>; addEventListener: (t: string, f: () => void) => void } | null = null;
        let stopped = false;
        const request = async () => {
            try {
                sentinel = await (navigator as any).wakeLock.request('screen');
                if (stopped) { sentinel?.release(); return; }
                setLocked(true);
                sentinel?.addEventListener('release', () => setLocked(false));
            } catch {
                setLocked(false);
            }
        };
        const onVisible = () => { if (document.visibilityState === 'visible') request(); };
        request();
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            stopped = true;
            document.removeEventListener('visibilitychange', onVisible);
            sentinel?.release().catch(() => {});
        };
    }, [active, supported]);
    return { supported, locked };
}
