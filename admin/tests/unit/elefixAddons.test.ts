// Helper condiviso degli add-on ELEFIX nel pannello (shared/src/elefixAddons.ts). `npm run test:unit`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addonAttivo, createAddonFlagsLoader, mostraSezione, normalizzaFlags, sezioneVisibile } from '../../../shared/src/elefixAddons.ts';

test('sezione nascosta solo con visibile === false (guida §20.6)', () => {
    const flags = normalizzaFlags({ addons: { invoicing_sdi: { attivo: true, visibile: false }, whatsapp: { attivo: true } } });
    assert.equal(sezioneVisibile(flags, 'invoicing_sdi'), false);
    assert.equal(sezioneVisibile(flags, 'whatsapp'), true);
    assert.equal(sezioneVisibile(flags, 'ai'), true);
    assert.equal(sezioneVisibile(undefined, 'invoicing_sdi'), true);
    assert.equal(mostraSezione(flags, 'invoicing_sdi'), false);
    assert.equal(mostraSezione(flags, 'whatsapp'), true);
    assert.equal(addonAttivo(flags, 'ai'), false);
});

test('loader fail-open: un errore vale {} e si riprova dopo la cache', async () => {
    let calls = 0;
    let t = 0;
    const loader = createAddonFlagsLoader(async () => { calls++; throw new Error('rete'); }, 1000, () => t);
    assert.deepEqual(await loader.load(), {});
    assert.deepEqual(await loader.load(), {});
    assert.equal(calls, 1);
    t = 2000;
    await loader.load();
    assert.equal(calls, 2);
    loader.reset();
    assert.equal(loader.peek(), null);
});
