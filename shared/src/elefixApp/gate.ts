// Gate dei gusci nativi (App Android §26.12, App Desktop §31.4): dentro un guscio, prima di
// mostrare il sito si chiede a ELEFIX (`app-active/`) se l'add-on è ancora attivo.
// Nel browser è un no-op: il sito funziona sempre, gli add-on riguardano solo le app.
//
// Due politiche, apposta diverse, per un solo endpoint:
// - add-on (l'app è ancora autorizzata?): cache 30 minuti in sessionStorage; fail-OPEN con
//   la cache valida, fail-CLOSED al primo avvio senza rete ("impossibile verificare");
// - versione (solo Android: c'è un APK più nuovo?): fail-OPEN sempre. Senza
//   `latest_version_code` o `apk_url` la schermata "Aggiorna" sarebbe un vicolo cieco.

export type Guscio = 'android' | 'desktop';

export interface StatoRemoto {
    ts: number;
    active: boolean;
    status: string;
    reason: string;
    latestVersionCode: number;
    apkUrl: string;
}

export type EsitoGate =
    | { kind: 'ok' }
    | { kind: 'bloccato'; guscio: Guscio; status: string; reason: string; endpoint?: string }
    | { kind: 'aggiorna'; apkUrl: string };

export const TTL_MS = 30 * 60_000;
const chiave = (g: Guscio) => `gi-gate-${g}`;

export function endpointGate(g: Guscio, base: string, slug: string): string {
    return `${base.replace(/\/+$/, '')}/api/v1/${g === 'android' ? 'push' : 'desktop'}/instances/${encodeURIComponent(slug)}/app-active/`;
}

export function leggiCache(g: Guscio, storage: Pick<Storage, 'getItem'> | null, ora = Date.now()): StatoRemoto | null {
    try {
        const raw = storage?.getItem(chiave(g));
        if (!raw) return null;
        const c = JSON.parse(raw) as StatoRemoto;
        if (!c || typeof c.ts !== 'number' || ora - c.ts > TTL_MS) return null;
        return c;
    } catch {
        return null;
    }
}

export function scriviCache(g: Guscio, c: StatoRemoto, storage: Pick<Storage, 'setItem'> | null) {
    try {
        storage?.setItem(chiave(g), JSON.stringify(c));
    } catch {
        /* senza storage si chiede a ogni avvio */
    }
}

export function svuotaCache(storage: Pick<Storage, 'removeItem'> | null) {
    try {
        storage?.removeItem(chiave('android'));
        storage?.removeItem(chiave('desktop'));
    } catch {
        /* no-op */
    }
}

export function daRisposta(j: Record<string, unknown>, ora = Date.now()): StatoRemoto {
    return {
        ts: ora,
        active: !!j.active,
        status: String(j.status || ''),
        reason: String(j.reason || ''),
        latestVersionCode: Number(j.latest_version_code || 0) || 0,
        apkUrl: String(j.apk_url || ''),
    };
}

/** Dai dati (in cache o freschi) allo stato del gate. */
export function risolvi(g: Guscio, c: StatoRemoto, versioneInstallata: number | null): EsitoGate {
    if (!c.active) return { kind: 'bloccato', guscio: g, status: c.status, reason: c.reason };
    if (g === 'android' && versioneInstallata !== null && c.apkUrl && c.latestVersionCode > versioneInstallata) {
        return { kind: 'aggiorna', apkUrl: c.apkUrl };
    }
    return { kind: 'ok' };
}

/** Senza risposta di ELEFIX: con la cache si va avanti, senza si blocca e si dice cosa non ha risposto. */
export function senzaRete(g: Guscio, cache: StatoRemoto | null, versioneInstallata: number | null, endpoint: string): EsitoGate {
    if (cache) return risolvi(g, cache, versioneInstallata);
    return { kind: 'bloccato', guscio: g, status: 'unknown', reason: 'unreachable', endpoint };
}
