import { describe, expect, it } from 'vitest';
import { countdown, countdownText, eventWindow, romeToUtc } from './countdown';

const ev = { date: '2027-10-31', start_time: '22:00:00', end_time: '05:00:00', status: 'PUBLISHED' };

describe('conto alla rovescia', () => {
    it('ore di Roma, ora solare e legale', () => {
        expect(new Date(romeToUtc('2027-10-31', '22:00:00')!).toISOString()).toBe('2027-10-31T21:00:00.000Z');
        expect(new Date(romeToUtc('2027-07-15', '22:00')!).toISOString()).toBe('2027-07-15T20:00:00.000Z');
        expect(romeToUtc('31/10/2027', '22:00')).toBeNull();
    });
    it('fine dopo mezzanotte: il giorno dopo', () => {
        const w = eventWindow(ev)!;
        expect(new Date(w.end).toISOString()).toBe('2027-11-01T04:00:00.000Z');
    });
    it('giorni, ore e minuti, per eccesso al minuto', () => {
        const s = countdown(ev, Date.parse('2027-10-29T18:29:30Z'));
        expect(s).toEqual({ kind: 'prima', giorni: 2, ore: 2, minuti: 31 });
        expect(countdownText({ kind: 'prima', giorni: 1, ore: 1, minuti: 1 })).toBe('1 giorno, 1 ora e 1 minuto');
    });
    it('in corso, finita, concluso, senza data', () => {
        expect(countdown(ev, Date.parse('2027-10-31T21:00:00Z')).kind).toBe('in-corso');
        expect(countdown(ev, Date.parse('2027-11-01T04:00:00Z')).kind).toBe('finita');
        expect(countdown({ ...ev, status: 'CONCLUDED' }, Date.parse('2027-01-01T00:00:00Z')).kind).toBe('finita');
        expect(countdown({ ...ev, date: null }, 0).kind).toBe('nessuna-data');
        // senza orari: dalla mezzanotte, per un giorno
        expect(countdown({ date: '2027-10-31' }, Date.parse('2027-10-31T12:00:00Z')).kind).toBe('in-corso');
    });
});
