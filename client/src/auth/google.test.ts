// "Accedi con Google" (broker ELEFIX §29) e rientro nell'app Android (§29.12).
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    codiceDaUrl, googleDisponibile, linkGoogle, messaggioErroreGoogle, nextConHandoff, rientroDisponibile,
    type ConfigGoogle,
} from './google';

const cfg: ConfigGoogle = {
    enabled: true, base_url: 'https://elefix.example.test/api/v1/auth/social/', providers: ['google'], slug: 'bh',
    app_handoff: true,
};

afterEach(() => vi.unstubAllGlobals());

describe('pulsante', () => {
    it('solo se ELEFIX lo accende', () => {
        expect(googleDisponibile(cfg)).toBe(true);
        expect(googleDisponibile({ ...cfg, enabled: false })).toBe(false);
        expect(googleDisponibile({ ...cfg, base_url: '' })).toBe(false);
        expect(googleDisponibile({ ...cfg, providers: [] })).toBe(false);
        expect(googleDisponibile(null)).toBe(false);
    });

    it('link verso init con audience, slug e next', () => {
        const u = new URL(linkGoogle(cfg, '/biglietti'));
        expect(u.origin + u.pathname).toBe('https://elefix.example.test/api/v1/auth/social/google/init/');
        expect(u.searchParams.get('audience')).toBe('instance');
        expect(u.searchParams.get('slug')).toBe('bh');
        expect(u.searchParams.get('next')).toBe('/biglietti');
        expect(new URL(linkGoogle({ ...cfg, base_url: 'https://e.test/x' }, '/')).pathname).toBe('/x/google/init/');
    });

    it('next solo interno, marcatore dell\'app in coda', () => {
        expect(nextConHandoff('//evil.example', null)).toBe('/');
        expect(nextConHandoff('/biglietti', 'abc')).toBe('/biglietti?elefix_app=abc');
        expect(nextConHandoff('/x?a=1', 'abc')).toBe('/x?a=1&elefix_app=abc');
    });

    it('messaggi d\'errore leggibili', () => {
        expect(messaggioErroreGoogle('no_account')).toMatch(/account/);
        expect(messaggioErroreGoogle('sconosciuto')).toMatch(/non riuscito/);
        expect(messaggioErroreGoogle(null)).toBe('');
    });
});

describe('rientro nell\'app', () => {
    it('codice dall\'URL dello schema', () => {
        expect(codiceDaUrl('it.elefix.gi.bh://auth/social?code=abc%2Bd')).toBe('abc+d');
        expect(codiceDaUrl('https://sito.test/?code=abc')).toBeNull();
        expect(codiceDaUrl(undefined)).toBeNull();
    });

    it('solo dentro l\'app e col plugin App', () => {
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 ElefixApp/12' });
        vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: { App: {} } } });
        expect(rientroDisponibile(cfg)).toBe(true);
        expect(rientroDisponibile({ ...cfg, app_handoff: false })).toBe(false);
        // APK vecchio senza il plugin App: niente marcatore
        vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: {} } });
        expect(rientroDisponibile(cfg)).toBe(false);
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome' });
        expect(rientroDisponibile(cfg)).toBe(false);
    });
});
