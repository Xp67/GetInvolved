import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { Classifica, VoceClassifica } from './api';
import {
    PAGINA, altriDopo, altriPrima, contiene, daPagina, paginaDopo, paginaIntorno, paginaPrima, unisciDopo, unisciPrima, type Finestra,
} from './classificaCompleta';
import { ClassificaCompletaView, type ClassificaCompletaProps } from './ClassificaPage';

const voci = (da: number, quante: number): VoceClassifica[] =>
    Array.from({ length: quante }, (_, i) => ({ posizione: da + i, nickname: `Giocatore ${da + i}`, punteggio: 100000 - (da + i) }));

const pagina = (offset: number, quante: number, over: Partial<Classifica> = {}): Classifica => ({
    gioco: 'zucco', offset, n: quante, partecipanti: 314, voci: voci(offset + 1, quante), tua: null, ...over,
});

describe('finestra della classifica completa', () => {
    it('Carica altri allunga in fondo fino alla fine', () => {
        let f = daPagina(pagina(0, PAGINA));
        expect(altriPrima(f)).toBe(false);
        expect(altriDopo(f)).toBe(true);
        expect(paginaDopo(f)).toEqual({ offset: 50, n: 50 });
        f = unisciDopo(f, pagina(50, 50));
        expect(f.voci.map((v) => v.posizione).slice(48, 52)).toEqual([49, 50, 51, 52]);
        f = unisciDopo(f, pagina(300, 14));  // non combacia: ricomincia da lì
        expect(f.inizio).toBe(300);
        expect(altriDopo(f)).toBe(false);
    });

    it('Vai alla mia posizione: pagina intorno, poi i precedenti in cima', () => {
        expect(paginaIntorno(5)).toEqual({ offset: 0, n: 50 });
        expect(paginaIntorno(157)).toEqual({ offset: 146, n: 50 });
        let f: Finestra = daPagina(pagina(146, 50, { tua: { posizione: 157, nickname: 'Giocatore 157', punteggio: 1 } }));
        expect(contiene(f, 157)).toBe(true);
        expect(contiene(f, 146)).toBe(false);
        expect(altriPrima(f)).toBe(true);
        expect(paginaPrima(f)).toEqual({ offset: 96, n: 50 });
        f = unisciPrima(f, pagina(96, 50));
        expect(f.inizio).toBe(96);
        expect(f.voci[0].posizione).toBe(97);
        expect(f.tua?.posizione).toBe(157);  // la propria posizione resta
        expect(paginaPrima({ ...f, inizio: 20 })).toEqual({ offset: 0, n: 20 });
    });
});

const props = (over: Partial<ClassificaCompletaProps> = {}): ClassificaCompletaProps => ({
    slug: 'zucco', titolo: 'La fuga di Zucco', ambito: 'generale', loggato: true, loginHref: '/login?redirect=x',
    stato: 'ready', finestra: daPagina(pagina(0, 50, { tua: { posizione: 157, nickname: 'Zucchino', punteggio: 40210 } })), ...over,
});
const render = (p: ClassificaCompletaProps) => renderToStaticMarkup(<MemoryRouter><ClassificaCompletaView {...p} /></MemoryRouter>);

describe('pagina della classifica completa', () => {
    it('prima pagina: 50 posizioni, Carica altri, la mia posizione e il pulsante per andarci', () => {
        const html = render(props());
        expect(html.match(/class="gch-voce"/g)?.length).toBe(50);
        expect(html).toContain('>La fuga di Zucco</h1>');
        expect(html).toContain('Classifica generale: 314 giocatori.');
        expect(html).toContain('Carica altri');
        expect(html).not.toContain('Carica i precedenti');
        expect(html).toContain('Sei in posizione <strong class="gch-num">157</strong>');
        expect(html).toContain('Vai alla mia posizione');
        expect(html).toMatch(/aria-selected="true"[^>]*>Generale</);
        expect(html).toContain('href="/giochi"');
    });

    it('intorno alla mia posizione: evidenziata, con i precedenti da caricare', () => {
        const f = daPagina(pagina(146, 50, { tua: { posizione: 157, nickname: 'Giocatore 157', punteggio: 99843 } }));
        const html = render(props({ finestra: f }));
        expect(html).toContain('id="gch-pos-157" class="gch-voce gch-voce--tua" aria-current="true"');
        expect(html).toContain('start="147"');
        expect(html).toContain('Carica i precedenti (dalla posizione 97)');
        expect(html).toContain('Carica altri');
    });

    it('in fondo: niente Carica altri; mentre carica i pulsanti sono spenti', () => {
        expect(render(props({ finestra: daPagina(pagina(300, 14)) }))).not.toContain('Carica altri');
        expect(render(props({ caricando: 'dopo' }))).toContain('Carico…');
    });

    it('scheda Amici: da sloggato invito ad accedere, da loggato solo tu e loro', () => {
        const sloggato = render(props({ ambito: 'amici', loggato: false, finestra: null }));
        expect(sloggato).toContain('Accedi per vedere come vanno i tuoi amici.');
        expect(sloggato).not.toContain('Vai alla mia posizione');
        const amici = daPagina({ gioco: 'zucco', partecipanti: 3, voci: voci(1, 3), tua: { posizione: 2, nickname: 'Giocatore 2', punteggio: 99998 } });
        const html = render(props({ ambito: 'amici', finestra: amici }));
        expect(html).toContain('Classifica fra te e i tuoi amici: 3 giocatori.');
        expect(html).toMatch(/aria-selected="true"[^>]*>Amici</);
        expect(html).not.toContain('Carica altri');
    });

    it("la classifica è dell'evento: il nome dell'evento nella riga sotto il titolo", () => {
        expect(render(props({ evento: 'Busthorror' }))).toContain('Classifica generale di Busthorror: 314 giocatori.');
        const amici = daPagina({ gioco: 'zucco', partecipanti: 3, voci: voci(1, 3), tua: null });
        expect(render(props({ ambito: 'amici', finestra: amici, evento: 'Busthorror' }))).toContain('Classifica fra te e i tuoi amici di Busthorror: 3 giocatori.');
    });

    it('senza evento in vetrina: niente classifica, un messaggio chiaro', () => {
        const html = render(props({ stato: 'nessun_evento', finestra: null }));
        expect(html).toContain('Nessuna festa in vetrina, per ora');
        expect(html).not.toContain('Vai alla mia posizione');
        expect(html).not.toContain('Riprova');
    });

    it('non ancora in classifica, caricamento ed errore', () => {
        expect(render(props({ finestra: daPagina(pagina(0, 50)) }))).toContain('Non sei ancora in classifica.');
        expect(render(props({ stato: 'loading', finestra: null }))).toContain('Carico la classifica');
        expect(render(props({ stato: 'error', finestra: null, onRiprova: () => undefined }))).toContain('Riprova');
    });
});
