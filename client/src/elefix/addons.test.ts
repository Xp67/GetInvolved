// Helper condiviso degli add-on ELEFIX (shared/src/elefixAddons.ts), usato da sito e pannello.
import { describe, expect, it, vi } from 'vitest';
import {
    ADDON_SLUGS, addonAttivo, createAddonFlagsLoader, mostraSezione, normalizzaFlags, sezioneVisibile,
} from '@shared/elefixAddons';
import { ORDER_STATUS } from '../biglietteria/labels';
import { fallbackMessage } from '../biglietteria/errors';

describe('ui-flags (§20): nascondere solo con false esplicito', () => {
    const flags = normalizzaFlags({ addons: {
        google_wallet: { attivo: true, visibile: false },
        whatsapp: { attivo: false, visibile: true },
        google_business: { attivo: true },
        rotto: 'x',
    } });

    it('false nasconde, il resto no', () => {
        expect(sezioneVisibile(flags, 'google_wallet')).toBe(false);
        expect(sezioneVisibile(flags, 'whatsapp')).toBe(true);
        expect(sezioneVisibile(flags, 'google_business')).toBe(true); // visibile mancante = visibile
        expect(sezioneVisibile(flags, 'signature')).toBe(true); // chiave assente
        expect(sezioneVisibile(null, 'google_wallet')).toBe(true); // dati non ancora arrivati
        expect(flags.rotto).toBeUndefined();
    });

    it('attivo solo se il backend lo dice', () => {
        expect(addonAttivo(flags, 'google_business')).toBe(true);
        expect(addonAttivo(flags, 'whatsapp')).toBe(false);
        expect(addonAttivo(null, 'google_business')).toBe(false);
        expect(mostraSezione(flags, 'google_wallet')).toBe(false); // attivo ma nascosto
        expect(mostraSezione(flags, 'google_business')).toBe(true);
    });

    it('risposte strane: nessun flag', () => {
        for (const v of [null, undefined, 'x', { addons: [] as unknown }, { addons: null }]) {
            expect(Object.keys(normalizzaFlags(v)).length).toBe(0);
        }
    });

    it('tutti gli add-on della guida', () => {
        expect(ADDON_SLUGS).toHaveLength(12);
        expect(ADDON_SLUGS).toContain('booking_subscription');
    });
});

describe('loader: cache 60 s e fail-open', () => {
    it('una sola richiesta nella finestra, poi di nuovo', async () => {
        let t = 0;
        const fetcher = vi.fn().mockResolvedValue({ addons: { whatsapp: { attivo: true, visibile: true } } });
        const loader = createAddonFlagsLoader(fetcher, 60_000, () => t);
        expect(loader.peek()).toBeNull();
        const [a, b] = await Promise.all([loader.load(), loader.load()]);
        expect(a).toBe(b);
        expect(fetcher).toHaveBeenCalledTimes(1);
        t = 59_000;
        await loader.load();
        expect(fetcher).toHaveBeenCalledTimes(1);
        t = 61_000;
        await loader.load();
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(loader.peek()?.whatsapp.attivo).toBe(true);
    });

    it('errore di rete: {} e tutto visibile', async () => {
        const loader = createAddonFlagsLoader(() => Promise.reject(new Error('giù')));
        const flags = await loader.load();
        expect(flags).toEqual({});
        expect(sezioneVisibile(flags, 'google_wallet')).toBe(true);
    });
});

describe('Abbonamento Booking sul sito', () => {
    it('stato e messaggi della prenotazione da pagare all’ingresso', () => {
        expect(ORDER_STATUS.booked.label).toBe('Da pagare all’ingresso');
        expect(fallbackMessage('mixed_payment_modes')).toMatch(/ordine a parte/);
        expect(fallbackMessage('too_many_bookings')).toMatch(/massimo/);
    });
});
