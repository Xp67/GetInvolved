import { describe, expect, it } from 'vitest';
import { formatEventDate, formatTimeRange } from './format';

describe('formatEventDate', () => {
    it('data lunga in italiano, senza slittare di giorno', () => {
        expect(formatEventDate('2027-10-31')).toBe('domenica 31 ottobre 2027');
    });
    it('vuota senza data valida', () => {
        expect(formatEventDate(null)).toBe('');
        expect(formatEventDate('31/10/2027')).toBe('');
    });
});

describe('formatTimeRange', () => {
    it('inizio e fine, solo inizio, niente', () => {
        expect(formatTimeRange('22:00:00', '05:00:00')).toBe('22:00 – 05:00');
        expect(formatTimeRange('22:00:00', null)).toBe('dalle 22:00');
        expect(formatTimeRange(null, null)).toBe('');
    });
});
