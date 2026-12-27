// Colori dei punteggi PageSpeed (soglie di Google). `npm run test:unit`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreTone } from '../../src/elefix/pagespeedScore.ts';

test('90+ buono, 50-89 da migliorare, sotto 50 scarso', () => {
    assert.equal(scoreTone(95), 'ok');
    assert.equal(scoreTone(90), 'ok');
    assert.equal(scoreTone(89), 'warn');
    assert.equal(scoreTone(50), 'warn');
    assert.equal(scoreTone(49), 'danger');
    assert.equal(scoreTone(null), 'neutral');
});
