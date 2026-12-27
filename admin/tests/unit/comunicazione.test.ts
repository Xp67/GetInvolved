// Gusci ELEFIX e stato degli add-on nel pannello. `npm run test:unit`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daRisposta, risolvi, senzaRete } from '../../../shared/src/elefixApp/gate.ts';
import { inDesktop, versioneDesktop } from '../../../shared/src/elefixApp/guscio.ts';

test('guscio Windows del prodotto sì, ELEFIX Desktop no', () => {
    assert.equal(versioneDesktop('Mozilla/5.0 Edg/131 ElefixDesktop/0.2.0'), '0.2.0');
    assert.equal(inDesktop('Mozilla/5.0 ElefixWindows/40'), false);
    assert.equal(inDesktop('Mozilla/5.0 Chrome/131'), false);
});

test('gate desktop: revoca blocca, grace no, senza rete e senza cache blocca', () => {
    assert.equal(risolvi('desktop', daRisposta({ active: false, status: 'locked' }), null).kind, 'bloccato');
    assert.equal(risolvi('desktop', daRisposta({ active: true, status: 'grace' }), null).kind, 'ok');
    const e = senzaRete('desktop', null, null, 'https://e.test/api/v1/desktop/instances/bh/app-active/');
    assert.equal(e.kind, 'bloccato');
    assert.equal(e.kind === 'bloccato' && e.reason, 'unreachable');
});
