// Anteprima in popup: misure, centratura sulla finestra del pannello, riuso,
// popup bloccato, ricarica dopo il salvataggio. `npm run test:unit`.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    PREVIEW_CHANNEL, PREVIEW_WINDOW_NAME, _resetPreview, isPreviewOpen, openPreview, popupFeatures, popupRect,
    reloadPreview, type PreviewHost,
} from '../../src/utils/anteprimaPopup.ts';

function fakeWindow() {
    const calls: string[] = [];
    const w = {
        closed: false,
        calls,
        focus: () => calls.push('focus'),
        resizeTo: (a: number, b: number) => calls.push(`resize ${a}x${b}`),
        moveTo: (a: number, b: number) => calls.push(`move ${a},${b}`),
        location: { reload: () => calls.push('reload'), href: '' },
    };
    return w;
}

function host(opts: { screen?: Partial<PreviewHost['screen']>; blocked?: boolean; win?: ReturnType<typeof fakeWindow> } = {}) {
    const opened: { url: string; target: string; features: string }[] = [];
    const win = opts.win ?? fakeWindow();
    const h: PreviewHost & { opened: typeof opened; win: typeof win } = {
        screenX: 100, screenY: 50, outerWidth: 1600, outerHeight: 1000,
        screen: { availWidth: 1920, availHeight: 1400, availLeft: 0, availTop: 0, ...opts.screen },
        open: (url, target, features) => { opened.push({ url, target, features }); return opts.blocked ? null : (win as unknown as Window); },
        opened, win,
    };
    return h;
}

beforeEach(() => _resetPreview());

test('telefono e tablet: misura giusta, centrati sulla finestra del pannello', () => {
    const h = host();
    const tel = popupRect('telefono', h);
    assert.deepEqual([tel.width, tel.height], [390, 844]);
    assert.equal(tel.left, 100 + 800 - 195); // centro del pannello
    assert.equal(tel.top, Math.round(50 + 500 - (844 + 80) / 2));
    const tab = popupRect('tablet', h);
    assert.deepEqual([tab.width, tab.height], [820, 1180]);
    const desk = popupRect('desktop', h);
    assert.deepEqual([desk.width, desk.height], [1280, 800]);
});

test('schermo piccolo: misure ridotte e popup dentro lo schermo', () => {
    const h = host({ screen: { availWidth: 1366, availHeight: 728 } });
    h.screenX = 0; h.screenY = 0; h.outerWidth = 1366; h.outerHeight = 728;
    const tab = popupRect('tablet', h);
    assert.equal(tab.width, 820);
    assert.equal(tab.height, 728 - 48 - 80);
    assert.ok(tab.top >= 0 && tab.top + tab.height + 80 <= 728);
    const desk = popupRect('desktop', h);
    assert.equal(desk.width, 1280);
    assert.ok(desk.left >= 0 && desk.left + desk.width <= 1366);
    const stretto = host({ screen: { availWidth: 1024, availHeight: 700 } });
    assert.equal(popupRect('desktop', stretto).width, 1024 - 48);
});

test('pannello su un secondo monitor a sinistra (coordinate negative): resta lì', () => {
    const h = host({ screen: { availWidth: 1920, availHeight: 1080, availLeft: -1920, availTop: 0 } });
    h.screenX = -1800; h.outerWidth = 1200;
    const r = popupRect('telefono', h);
    assert.ok(r.left >= -1920 && r.left + r.width <= 0, `left ${r.left}`);
});

test('apre un popup (non una scheda) con nome fisso e lo porta in primo piano', () => {
    const h = host();
    const res = openPreview('/?anteprima=7', 'telefono', h);
    assert.equal(res.ok, true);
    assert.equal(h.opened.length, 1);
    assert.equal(h.opened[0].target, PREVIEW_WINDOW_NAME);
    assert.match(h.opened[0].features, /^popup=yes,width=390,height=844,left=-?\d+,top=-?\d+$/);
    assert.doesNotMatch(h.opened[0].features, /fullscreen/);
    assert.ok(h.win.calls.includes('focus'));
    assert.equal(isPreviewOpen(), true);
    assert.equal(popupFeatures({ width: 1, height: 2, left: 3, top: 4 }), 'popup=yes,width=1,height=2,left=3,top=4');
});

test('finestra già aperta: la riusa, la ridimensiona e cambia pagina', () => {
    const h = host();
    openPreview('/?anteprima=7', 'telefono', h);
    h.win.calls.length = 0;
    const res = openPreview('/chi-siamo', 'tablet', h);
    assert.equal(res.ok, true);
    assert.deepEqual(h.win.calls.slice(0, 2), ['resize 820x1260', `move ${popupRect('tablet', h).left},${popupRect('tablet', h).top}`]);
    assert.equal(h.opened[1].target, PREVIEW_WINDOW_NAME);
    assert.equal(h.opened[1].url, '/chi-siamo');
    assert.ok(h.win.calls.includes('focus'));
});

test('popup bloccato: ok false con il link per la scheda', () => {
    const res = openPreview('/?anteprima=7', 'desktop', host({ blocked: true }));
    assert.deepEqual(res, { ok: false, url: '/?anteprima=7' });
    assert.equal(isPreviewOpen(), false);
});

test('window.open che lancia un errore: ok false, nessuna eccezione', () => {
    const h = host();
    h.open = () => { throw new Error('bloccato'); };
    assert.deepEqual(openPreview('/x', 'tablet', h), { ok: false, url: '/x' });
});

test('finestra chiusa dall’utente: alla prossima ne apre una nuova', () => {
    const h = host();
    openPreview('/a', 'telefono', h);
    h.win.closed = true;
    assert.equal(isPreviewOpen(), false);
    h.win.calls.length = 0;
    openPreview('/b', 'telefono', h);
    assert.ok(!h.win.calls.some((c) => c.startsWith('resize')));
});

test('ricarica dopo il salvataggio: con il riferimento ricarica la finestra', () => {
    const h = host();
    openPreview('/a', 'telefono', h);
    let posted = false;
    class Ch { constructor(_: string) {} postMessage() { posted = true; } close() {} }
    reloadPreview({ BroadcastChannel: Ch as never });
    assert.ok(h.win.calls.includes('reload'));
    assert.equal(posted, false);
});

test('ricarica senza riferimento: messaggio sul BroadcastChannel', () => {
    const msgs: unknown[] = [];
    let name = '';
    class Ch { constructor(n: string) { name = n; } postMessage(m: unknown) { msgs.push(m); } close() {} }
    reloadPreview({ BroadcastChannel: Ch as never });
    assert.equal(name, PREVIEW_CHANNEL);
    assert.deepEqual(msgs, [{ type: 'ricarica' }]);
    assert.doesNotThrow(() => reloadPreview({}));
});

test('ricarica su altra origine (sviluppo): reload vietato, cambia indirizzo', () => {
    const win = fakeWindow();
    win.location.reload = () => { throw new Error('SecurityError'); };
    const h = host({ win });
    openPreview('http://localhost:3001/?anteprima=7', 'telefono', h);
    reloadPreview({});
    assert.equal(win.location.href, 'http://localhost:3001/?anteprima=7');
});
