// Comportamento del client axios comune (@shared/apiClient) quando il token scade.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import axios, { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';

const store = new Map<string, string>();
const fakeWindow = {
    localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    },
    location: { href: '/gestione/scanner/1' },
};

let apiClient: typeof import('@shared/apiClient').default;
let isRefreshRejected: typeof import('@shared/apiClient').isRefreshRejected;

beforeAll(async () => {
    (globalThis as unknown as { window: unknown }).window = fakeWindow;
    const mod = await import('@shared/apiClient');
    apiClient = mod.default;
    isRefreshRejected = mod.isRefreshRejected;
});

afterEach(() => {
    store.clear();
    fakeWindow.location.href = '/gestione/scanner/1';
});

const ok = (config: InternalAxiosRequestConfig, data: unknown) =>
    Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config });

function httpError(config: InternalAxiosRequestConfig, status: number) {
    return Promise.reject(new AxiosError('http', String(status), config, {}, {
        data: {}, status, statusText: '', headers: {}, config,
    }));
}

function setAdapters(api: AxiosAdapter, refresh: AxiosAdapter) {
    apiClient.defaults.adapter = api;
    axios.defaults.adapter = refresh;
}

function expiredSession() {
    store.set('access', 'vecchio');
    store.set('refresh', 'r1');
}

describe('rinnovo del token', () => {
    it('401 → rinnova e ripete la richiesta', async () => {
        expiredSession();
        setAdapters(
            (c) => (c.headers.Authorization === 'Bearer nuovo' ? ok(c, { fine: true }) : httpError(c, 401)),
            (c) => ok(c, { access: 'nuovo' }),
        );
        const res = await apiClient.get('/api/biglietteria/scanner/events/1/tickets/');
        expect(res.data).toEqual({ fine: true });
        expect(store.get('access')).toBe('nuovo');
    });

    it('rete giù durante il rinnovo: niente logout né redirect, si riprova dopo', async () => {
        expiredSession();
        setAdapters(
            (c) => httpError(c, 401),
            (c) => Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK', c)),
        );
        await expect(apiClient.get('/api/x/')).rejects.toMatchObject({ code: 'ERR_NETWORK' });
        expect(store.get('refresh')).toBe('r1');
        expect(store.get('access')).toBe('vecchio');
        expect(fakeWindow.location.href).toBe('/gestione/scanner/1');

        // tornata la rete, la chiamata successiva rinnova davvero
        setAdapters(
            (c) => (c.headers.Authorization === 'Bearer nuovo' ? ok(c, 'ok') : httpError(c, 401)),
            (c) => ok(c, { access: 'nuovo' }),
        );
        expect((await apiClient.get('/api/x/')).data).toBe('ok');
    });

    it('500 durante il rinnovo: la sessione resta', async () => {
        expiredSession();
        setAdapters((c) => httpError(c, 401), (c) => httpError(c, 502));
        await expect(apiClient.get('/api/x/')).rejects.toBeTruthy();
        expect(store.get('refresh')).toBe('r1');
    });

    it('refresh rifiutato (401): esce e torna alla base dell’app', async () => {
        expiredSession();
        setAdapters((c) => httpError(c, 401), (c) => httpError(c, 401));
        await expect(apiClient.get('/api/x/')).rejects.toBeTruthy();
        expect(store.has('refresh')).toBe(false);
        expect(store.has('access')).toBe(false);
        expect(fakeWindow.location.href).not.toBe('/gestione/scanner/1');
    });

    it('isRefreshRejected', () => {
        expect(isRefreshRejected({ response: { status: 401 } })).toBe(true);
        expect(isRefreshRejected({ response: { status: 400 } })).toBe(true);
        expect(isRefreshRejected({ response: { status: 503 } })).toBe(false);
        expect(isRefreshRejected(new Error('Network Error'))).toBe(false);
    });
});
