import { describe, expect, it } from 'vitest';
import { formatTappaDate, groupByYear, normalizeChiSiamo, paragraphs } from './api';

describe('chi siamo', () => {
    it('normalizza: campi mancanti, tipo sconosciuto = evento, ordine cronologico', () => {
        const d = normalizeChiSiamo({
            intro: { titolo: 'Chi siamo', testo: 'Uno.\n\nDue.', immagine: null },
            tappe: [
                { id: 2, anno: 2024, data: '2024-10-31', titolo: 'Halloween 2024', testo: '', immagine: null, tipo: 'evento', luogo: 'Torino' },
                { id: 1, anno: 2022, data: null, titolo: 'Nasce Bus Thorror', testo: '', immagine: null, tipo: 'brand', luogo: '' },
                { id: 3, anno: 2024, data: '2024-03-01', titolo: 'Nuovo logo', testo: '', immagine: null, tipo: 'x' as never, luogo: '' },
            ],
        });
        expect(d.tappe.map((t) => t.id)).toEqual([1, 3, 2]);
        expect(d.tappe[1].tipo).toBe('evento');
        expect(groupByYear(d.tappe).map((g) => [g.anno, g.tappe.length])).toEqual([[2022, 1], [2024, 2]]);
        expect(normalizeChiSiamo(null)).toEqual({ intro: { titolo: '', testo: '', immagine: null }, tappe: [] });
    });
    it('paragrafi e date', () => {
        expect(paragraphs('Uno.\n\nDue.\r\n\r\nTre.\n')).toEqual(['Uno.', 'Due.', 'Tre.']);
        expect(formatTappaDate('2024-10-31')).toBe('31 ottobre 2024');
        expect(formatTappaDate(null)).toBe('');
    });
});
