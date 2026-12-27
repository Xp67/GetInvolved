import { describe, expect, it, vi } from 'vitest';
import {
    PR_MAX_AGE_MS, PR_STORAGE_KEY, capturePrFromLocation, extractPrFromUrl, readPrCode, reportPrClick, savePrCode,
} from './prCode';

function memoryStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
        data,
        getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
        setItem: (k: string, v: string) => { data.set(k, String(v)); },
        removeItem: (k: string) => { data.delete(k); },
    };
}

const throwingStorage = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceeded'); },
    removeItem: () => { throw new Error('SecurityError'); },
};

function fakeWindow(href: string) {
    const calls: string[] = [];
    return {
        calls,
        location: { href } as Location,
        history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { calls.push(url); } } as unknown as History,
    };
}

describe('extractPrFromUrl', () => {
    it('legge il codice in maiuscolo e lo toglie dall’URL lasciando il resto', () => {
        const r = extractPrFromUrl('https://busthorror.com/event/3?utm=x&pr=mario10#biglietti');
        expect(r).toEqual({ code: 'MARIO10', cleanedUrl: '/event/3?utm=x#biglietti' });
    });
    it('null se non c’è il parametro', () => {
        expect(extractPrFromUrl('https://busthorror.com/?a=1')).toBeNull();
    });
    it('parametro vuoto: si toglie ma non si salva nulla', () => {
        expect(extractPrFromUrl('https://busthorror.com/?pr=')).toEqual({ code: '', cleanedUrl: '/' });
    });
});

describe('salvataggio del codice PR', () => {
    it('salva {code, ts} con la chiave gi_pr', () => {
        const s = memoryStorage();
        savePrCode(' anna ', s, 1000);
        expect(JSON.parse(s.data.get(PR_STORAGE_KEY)!)).toEqual({ code: 'ANNA', ts: 1000 });
    });
    it('vale 30 giorni, poi sparisce', () => {
        const s = memoryStorage();
        savePrCode('ANNA', s, 0);
        expect(readPrCode(s, PR_MAX_AGE_MS - 1)).toBe('ANNA');
        expect(readPrCode(s, PR_MAX_AGE_MS + 1)).toBe('');
        expect(s.data.has(PR_STORAGE_KEY)).toBe(false);
    });
    it('vince l’ultimo link aperto', () => {
        const s = memoryStorage();
        const w1 = fakeWindow('https://x.it/?pr=primo');
        capturePrFromLocation(w1, s, 10);
        const w2 = fakeWindow('https://x.it/event/3?pr=secondo');
        capturePrFromLocation(w2, s, 20);
        expect(readPrCode(s, 30)).toBe('SECONDO');
        expect(w2.calls).toEqual(['/event/3']);
    });
    it('valori rovinati in storage non rompono nulla', () => {
        expect(readPrCode(memoryStorage({ [PR_STORAGE_KEY]: '{non json' }), 0)).toBe('');
        expect(readPrCode(memoryStorage({ [PR_STORAGE_KEY]: '{"code":5,"ts":"x"}' }), 0)).toBe('');
        expect(readPrCode(memoryStorage({ [PR_STORAGE_KEY]: '"MARIO"' }), 0)).toBe('');
    });
    it('localStorage assente o in errore: nessuna eccezione, URL comunque pulito', () => {
        const w = fakeWindow('https://x.it/?pr=abc');
        expect(capturePrFromLocation(w, null, 0)).toBe('ABC');
        expect(w.calls).toEqual(['/']);
        const w2 = fakeWindow('https://x.it/?pr=abc');
        expect(() => capturePrFromLocation(w2, throwingStorage, 0)).not.toThrow();
        expect(readPrCode(throwingStorage, 0)).toBe('');
        expect(readPrCode(null, 0)).toBe('');
    });
    it('nessun parametro: non tocca né storage né URL', () => {
        const s = memoryStorage();
        const w = fakeWindow('https://x.it/event/3');
        expect(capturePrFromLocation(w, s, 0)).toBe('');
        expect(w.calls).toEqual([]);
        expect(s.data.size).toBe(0);
    });
});

describe('reportPrClick', () => {
    it('manda il codice normalizzato a /api/pr/clicks/', () => {
        const sent: Array<[string, string]> = [];
        const ok = reportPrClick(' mario10 ', 'http://api', (url, body) => { sent.push([url, body]); return Promise.resolve(); });
        expect(ok).toBe(true);
        expect(sent).toEqual([['http://api/api/pr/clicks/', '{"code":"MARIO10"}']]);
    });
    it('non manda codici malformati o vuoti', () => {
        const send = vi.fn(() => Promise.resolve());
        expect(reportPrClick('', '', send)).toBe(false);
        expect(reportPrClick('ab cd', '', send)).toBe(false);
        expect(reportPrClick('<script>', '', send)).toBe(false);
        expect(send).not.toHaveBeenCalled();
    });
    it('un errore di rete non esce mai', async () => {
        expect(reportPrClick('MARIO10', '', () => Promise.reject(new Error('offline')))).toBe(true);
        expect(reportPrClick('MARIO10', '', () => { throw new Error('sync'); })).toBe(false);
        await Promise.resolve();
    });
});
