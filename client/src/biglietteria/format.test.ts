import { describe, expect, it } from 'vitest';
import { saleStartText } from './format';

describe('saleStartText', () => {
    it('data di apertura in ora italiana', () => {
        expect(saleStartText('2027-09-01T08:00:00Z')).toBe('In vendita dal 1 settembre 2027, 10:00');
    });
    it('vuoto senza data valida', () => {
        expect(saleStartText(null)).toBe('');
        expect(saleStartText('boh')).toBe('');
    });
});
