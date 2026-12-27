import { describe, expect, it } from 'vitest';
import { afterLoginTarget, cleanRedirect, isStaffMember } from './redirect';

const PANEL = '/gestione/';

describe('cleanRedirect', () => {
    it('accetta solo percorsi interni', () => {
        expect(cleanRedirect('/event/3')).toBe('/event/3');
        expect(cleanRedirect('/')).toBeNull();
        expect(cleanRedirect('')).toBeNull();
        expect(cleanRedirect(null)).toBeNull();
        expect(cleanRedirect('https://altro.sito')).toBeNull();
        expect(cleanRedirect('//altro.sito')).toBeNull();
    });
});

describe('afterLoginTarget', () => {
    it('lo staff senza provenienza va al pannello', () => {
        expect(afterLoginTarget({ is_staff_member: true }, null, PANEL)).toEqual({ kind: 'external', url: PANEL });
        expect(afterLoginTarget({ is_staff_member: true, onboarding_completed: false }, '/', PANEL))
            .toEqual({ kind: 'external', url: PANEL });
    });

    it('lo staff che arriva da un acquisto ci torna', () => {
        expect(afterLoginTarget({ is_staff_member: true }, '/event/7', PANEL)).toEqual({ kind: 'route', path: '/event/7' });
    });

    it('il cliente va al profilo', () => {
        expect(afterLoginTarget({ onboarding_completed: true }, null, PANEL)).toEqual({ kind: 'route', path: '/profile' });
    });

    it('il cliente torna alla pagina di provenienza', () => {
        expect(afterLoginTarget({ onboarding_completed: true }, '/event/7', PANEL)).toEqual({ kind: 'route', path: '/event/7' });
    });

    it('il cliente senza onboarding ci passa prima', () => {
        expect(afterLoginTarget({ onboarding_completed: false }, '/event/7', PANEL))
            .toEqual({ kind: 'route', path: '/onboarding?redirect=%2Fevent%2F7' });
        expect(afterLoginTarget({}, null, PANEL)).toEqual({ kind: 'route', path: '/onboarding?redirect=%2Fprofile' });
    });

    it('campo assente = cliente (backend non ancora aggiornato)', () => {
        expect(isStaffMember({})).toBe(false);
        expect(isStaffMember(null)).toBe(false);
        expect(afterLoginTarget({ onboarding_completed: true }, null, PANEL)).toEqual({ kind: 'route', path: '/profile' });
    });
});
