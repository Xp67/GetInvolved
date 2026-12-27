// Gusci ELEFIX: riconoscimento dalla User-Agent, gate dell'add-on e della versione (§26.12, §31.4).
import { describe, expect, it } from 'vitest';
import { inDesktop, versioneAndroid, versioneDesktop } from '@shared/elefixApp/guscio';
import { daRisposta, endpointGate, leggiCache, risolvi, scriviCache, senzaRete, TTL_MS } from '@shared/elefixApp/gate';
import { urlEmbedInstallazione, type ConfigApp } from '@shared/elefixApp/config';
import { percorsoDaNotifica } from '@shared/elefixApp/push';
import { codiceDalFragment } from '../pages/AccessoGoogle';

function memoria(): Storage {
    const m = new Map<string, string>();
    return {
        getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k),
        clear: () => m.clear(), key: () => null, length: 0,
    };
}

describe('User-Agent', () => {
    it('app Android e guscio Windows, non ELEFIX Desktop', () => {
        expect(versioneAndroid('Mozilla/5.0 (Linux; Android 14) ElefixApp/27')).toBe(27);
        expect(versioneAndroid('Mozilla/5.0 Chrome')).toBeNull();
        expect(versioneDesktop('Mozilla/5.0 Edg/131 ElefixDesktop/0.4.1')).toBe('0.4.1');
        expect(inDesktop('Mozilla/5.0 ElefixWindows/12')).toBe(false);
    });
});

describe('gate', () => {
    const attivo = daRisposta({ active: true, status: 'active', latest_version_code: 30, apk_url: 'https://e.test/a.apk' });

    it('endpoint pubblico per guscio', () => {
        expect(endpointGate('android', 'https://e.test/', 'bh')).toBe('https://e.test/api/v1/push/instances/bh/app-active/');
        expect(endpointGate('desktop', 'https://e.test', 'bh')).toBe('https://e.test/api/v1/desktop/instances/bh/app-active/');
    });

    it('addon revocato: blocca', () => {
        expect(risolvi('desktop', daRisposta({ active: false, status: 'locked' }), null).kind).toBe('bloccato');
    });

    it('versione: aggiorna solo con dati validi', () => {
        expect(risolvi('android', attivo, 27)).toEqual({ kind: 'aggiorna', apkUrl: 'https://e.test/a.apk' });
        expect(risolvi('android', attivo, 30).kind).toBe('ok');
        expect(risolvi('android', attivo, null).kind).toBe('ok'); // guscio senza appendUserAgent
        expect(risolvi('android', { ...attivo, apkUrl: '' }, 1).kind).toBe('ok');
        expect(risolvi('android', { ...attivo, latestVersionCode: 0 }, 1).kind).toBe('ok');
    });

    it('senza rete: fail-open con la cache, fail-closed senza, dicendo cosa non risponde', () => {
        expect(senzaRete('android', attivo, 30, 'x').kind).toBe('ok');
        const e = senzaRete('android', null, 30, 'https://e.test/api/v1/push/instances/bh/app-active/');
        expect(e).toMatchObject({ kind: 'bloccato', reason: 'unreachable', endpoint: expect.stringContaining('app-active') });
    });

    it('cache di 30 minuti', () => {
        const s = memoria();
        scriviCache('android', { ...attivo, ts: 1000 }, s);
        expect(leggiCache('android', s, 1000 + TTL_MS - 1)?.active).toBe(true);
        expect(leggiCache('android', s, 1000 + TTL_MS + 1)).toBeNull();
        expect(leggiCache('desktop', s, 1000)).toBeNull();
    });
});

describe('embed d\'installazione e notifiche', () => {
    const cfg = { elefix_public_base_url: 'https://e.test', slug: 'bh' } as ConfigApp;

    it('indirizzo pubblico, mai quello interno', () => {
        expect(urlEmbedInstallazione(cfg, 'android')).toBe('https://e.test/api/v1/push/embed/install-app/bh/');
        expect(urlEmbedInstallazione(cfg, 'desktop')).toBe('https://e.test/api/v1/desktop/embed/install-app/bh/');
        expect(urlEmbedInstallazione({ ...cfg, elefix_public_base_url: 'http://web:8000' }, 'android')).toBeNull();
        expect(urlEmbedInstallazione(null, 'android')).toBeNull();
    });

    it('tocco sulla notifica: solo percorsi interni', () => {
        expect(percorsoDaNotifica({ url: '/ordini/1' })).toBe('/ordini/1');
        expect(percorsoDaNotifica({ url: 'https://evil.example' })).toBeNull();
        expect(percorsoDaNotifica({ url: '//evil.example' })).toBeNull();
        expect(percorsoDaNotifica(undefined)).toBeNull();
    });

    it('codice monouso dal fragment di /accesso-google', () => {
        expect(codiceDalFragment('#codice=abc')).toBe('abc');
        expect(codiceDalFragment('')).toBeNull();
    });
});
