import { describe, expect, it } from 'vitest';
import { CATALOGO, giocabili, trovaGioco } from './catalogo';
import origine from './zucco/ORIGINE.json';

// I file serviti dal sito (public/giochi/) e la copia delle regole del backend, letti come testo.
const PUBBLICO = import.meta.glob<string>('../../public/giochi/**/*', { query: '?raw', import: 'default', eager: true });
const BACKEND = import.meta.glob<string>('../../../backend/giochi/verificatori/zucco/ORIGINE.json', { query: '?raw', import: 'default', eager: true });

const pubblico = (percorso: string) => `../../public${percorso}`;
const lf = (testo: string) => testo.replace(/\r\n/g, '\n');
async function sha(testo: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(testo));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('catalogo dei giochi', () => {
    it('slug unici, testi in italiano non vuoti, stato coerente col percorso', () => {
        expect(new Set(CATALOGO.map((g) => g.slug)).size).toBe(CATALOGO.length);
        for (const g of CATALOGO) {
            expect(g.slug).toMatch(/^[a-z0-9-]+$/);
            expect(g.titolo.length).toBeGreaterThan(2);
            expect(g.descrizione.length).toBeGreaterThan(20);
            expect(g.durata.length).toBeGreaterThan(2);
            expect(g.stato === 'giocabile').toBe(g.percorso !== null);
        }
    });

    it('Zucco è giocabile, l’escape room in arrivo', () => {
        expect(trovaGioco('zucco')?.stato).toBe('giocabile');
        expect(trovaGioco('escape-room')?.stato).toBe('in_arrivo');
        expect(trovaGioco('niente')).toBeUndefined();
        expect(giocabili().map((g) => g.slug)).toEqual(['zucco']);
    });

    it('ogni gioco giocabile ha la sua pagina in public/, con l’impronta nel percorso', () => {
        for (const g of giocabili()) {
            expect(g.percorso).toMatch(new RegExp(`^/giochi/${g.slug}/[0-9a-f]{12}/index\\.html$`));
            expect(pubblico(g.percorso!) in PUBBLICO).toBe(true);
        }
    });
});

describe('copia di Zucco (zucco/aggiorna.mjs)', () => {
    const cartella = pubblico(`/giochi/zucco/${origine.impronta}`);
    const versioni = new Set(Object.keys(PUBBLICO).filter((f) => f.startsWith(pubblico('/giochi/zucco/'))).map((f) => f.split('/')[5]));

    it('una sola versione copiata, file identici a ORIGINE.json', async () => {
        expect([...versioni]).toEqual([origine.impronta]);
        const copiati = Object.keys(PUBBLICO).filter((f) => f.startsWith(`${cartella}/`)).map((f) => f.slice(cartella.length + 1)).sort();
        expect(copiati).toEqual(Object.keys(origine.file).sort());
        for (const [nome, hash] of Object.entries(origine.file)) {
            // Vitest non dà il testo dei .css (li controlla `aggiorna.mjs --controlla`).
            if (nome.endsWith('.css')) continue;
            expect(await sha(lf(PUBBLICO[`${cartella}/${nome}`])), nome).toBe(hash);
        }
    });

    it('la pagina usa l’SDK del sito e non la classifica di prova', () => {
        const html = lf(PUBBLICO[`${cartella}/index.html`]);
        expect(html).toContain('<script src="/static/giochi/giochi-sdk.js"></script>');
        expect(html).toContain('opzioniSito() ?? {}');
        expect(html).not.toContain('classificaDiProva');
        expect(html).not.toContain('node_modules');
    });

    it('le regole del gioco sono quelle che il server usa per rigiocare le partite', () => {
        const backend = JSON.parse(Object.values(BACKEND)[0]);
        expect(origine.versione).toBe(backend.versione);
        for (const [nome, hash] of Object.entries(backend.file as Record<string, string>)) {
            expect(origine.file[`src/${nome}` as keyof typeof origine.file], nome).toBe(hash);
        }
    });
});
