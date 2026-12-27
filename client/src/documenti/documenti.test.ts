import { describe, expect, it } from 'vitest';
import { erroriDalServer, fatturaVuota, haErrori, normalizzaFattura, validaFattura } from './fattura';
import { ibanLeggibile } from './BonificoPanel';
import { dividiNome } from './LiberatorieSection';

const azienda = {
    ...fatturaVuota('azienda'), denominazione: ' Zucche   Srl ', partita_iva: 'IT 0123 4567 890', codice_destinatario: 'm5uxcr1',
    indirizzo: 'Via Roma 1', cap: '10100', comune: 'Torino', provincia: 'to',
};

describe('fattura', () => {
    it('normalizza come il server', () => {
        const n = normalizzaFattura(azienda);
        expect([n.denominazione, n.partita_iva, n.codice_destinatario, n.provincia]).toEqual(['Zucche Srl', '01234567890', 'M5UXCR1', 'TO']);
    });
    it('azienda valida, poi senza SDI né PEC', () => {
        expect(haErrori(validaFattura(azienda))).toBe(false);
        expect(validaFattura({ ...azienda, codice_destinatario: '' }).codice_destinatario).toMatch(/PEC/);
        expect(validaFattura({ ...azienda, codice_destinatario: '', pec: 'z@pec.it' })).toEqual({});
        expect(validaFattura({ ...azienda, partita_iva: '123' }).partita_iva).toMatch(/11 cifre/);
    });
    it('privato: serve il codice fiscale, i dati da azienda non partono', () => {
        const privato = { ...azienda, tipo: 'privato' as const, codice_fiscale: 'rssmra80a01l219x' };
        expect(validaFattura(privato)).toEqual({});
        expect(normalizzaFattura(privato).partita_iva).toBe('');
        expect(validaFattura({ ...privato, codice_fiscale: 'ABC' }).codice_fiscale).toMatch(/16/);
    });
    it('CAP e provincia solo per l’Italia', () => {
        expect(validaFattura({ ...azienda, cap: '1010', provincia: 'T' })).toMatchObject({ cap: expect.any(String), provincia: expect.any(String) });
        expect(validaFattura({ ...azienda, nazione: 'FR', cap: '75001', provincia: '' })).toEqual({});
    });
    it('errori del server, anche dentro fattura al checkout', () => {
        expect(erroriDalServer({ code: 'fattura_non_valida', fattura: { partita_iva: ['No.'], altro: ['x'] } })).toEqual({ partita_iva: 'No.' });
        expect(erroriDalServer({ cap: ['Il CAP ha 5 cifre.'] })).toEqual({ cap: 'Il CAP ha 5 cifre.' });
        expect(erroriDalServer(null)).toEqual({});
    });
});

describe('bonifico e liberatorie', () => {
    it('IBAN a gruppi di 4', () => {
        expect(ibanLeggibile('IT60X0542811101000000123456')).toBe('IT60 X054 2811 1010 0000 0123 456');
    });
    it('nome e cognome dal nome sul biglietto', () => {
        expect(dividiNome('  Anna Maria  De Luca ')).toEqual({ nome: 'Anna', cognome: 'Maria De Luca' });
        expect(dividiNome('')).toEqual({ nome: '', cognome: '' });
    });
});
