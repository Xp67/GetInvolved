import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { leggiClassifica, type Classifica, type ClientGiochi, type DatiGiochi } from './api';
import { CATALOGO } from './catalogo';
import GiochiView, { type GiochiViewProps } from './GiochiView';

const generale: Classifica = {
    gioco: 'zucco', ambito: 'generale', offset: 0, n: 10, partecipanti: 314, altri: true,
    voci: [
        { posizione: 1, nickname: 'Lanterna Viola', punteggio: 201330 },
        { posizione: 2, nickname: 'Zucchino', punteggio: 40210 },
    ],
    tua: null,
};

const dati = (loggato: boolean): DatiGiochi => ({
    obiettivi: [], loggato, nickname: loggato ? 'Zucchino' : null,
    giochi: CATALOGO.map((v) => ({ ...v, attivoSulServer: v.stato === 'giocabile', classifica: v.stato === 'giocabile' ? generale : null })),
});

const render = (loggato: boolean, props: Partial<GiochiViewProps> = {}) => renderToStaticMarkup(
    <MemoryRouter>
        <GiochiView stato={{ kind: 'ready', dati: dati(loggato) }} loginHref="/login?redirect=%2Fgiochi" registerHref="/register" {...props} />
    </MemoryRouter>,
);

describe('classifiche di /giochi: schede Generale e Amici', () => {
    it('due schede, niente più scelta del periodo, link alla classifica completa', () => {
        const html = render(false);
        expect(html).toContain('role="tablist"');
        expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Generale</);
        expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>Amici</);
        expect(html).not.toContain('Questa settimana');
        expect(html).not.toContain('Di sempre');
        expect(html).toContain('href="/giochi/zucco/classifica"');
        expect(html).toContain('Vedi la classifica completa');
    });

    it('scheda Amici da sloggato: invito ad accedere, nessuna classifica', () => {
        const html = render(false, { ambiti: { zucco: 'amici' } });
        expect(html).toMatch(/aria-selected="true"[^>]*>Amici</);
        expect(html).toContain('Accedi per vedere come vanno i tuoi amici.');
        expect(html).toContain('href="/login?redirect=%2Fgiochi"');
        expect(html).not.toContain('Lanterna Viola');
    });

    it('scheda Amici da loggato: si carica, poi tu e i tuoi amici', () => {
        expect(render(true, { ambiti: { zucco: 'amici' } })).toContain('Carico la classifica dei tuoi amici');
        const amici: Classifica = {
            gioco: 'zucco', ambito: 'amici', partecipanti: 2, voci: [
                { posizione: 1, nickname: 'Lanterna Viola', punteggio: 201330 },
                { posizione: 2, nickname: 'Zucchino', punteggio: 40210 },
            ], tua: { posizione: 2, nickname: 'Zucchino', punteggio: 40210 },
        };
        const html = render(true, { ambiti: { zucco: 'amici' }, amici: { zucco: amici } });
        expect(html).toContain('gch-voce--tua');
        expect(html).toContain('2 giocatori fra te e i tuoi amici.');
        expect(html).toContain('href="/giochi/zucco/classifica?ambito=amici"');
    });

    it('scheda Amici senza amici: invito ad aggiungerli dal profilo', () => {
        const solo: Classifica = { gioco: 'zucco', partecipanti: 1, voci: [{ posizione: 1, nickname: 'Zucchino', punteggio: 5 }], tua: { posizione: 1, nickname: 'Zucchino', punteggio: 5 } };
        const html = render(true, { ambiti: { zucco: 'amici' }, amici: { zucco: solo } });
        expect(html).toContain('ci sei solo tu');
        expect(html).toContain('href="/profile?sezione=amici"');
        const nessuno = render(true, { ambiti: { zucco: 'amici' }, amici: { zucco: { ...solo, partecipanti: 0, voci: [], tua: null } } });
        expect(nessuno).toContain('Nessuno dei tuoi amici ha ancora giocato.');
    });

    it('leggiClassifica manda ambito, n e offset', async () => {
        const chiamate: unknown[] = [];
        const client: ClientGiochi = {
            get: async <T,>(url: string, config?: { params?: Record<string, unknown> }) => { chiamate.push([url, config?.params]); return { data: generale as T }; },
            put: async <T,>() => ({ data: {} as T }),
        };
        await leggiClassifica(client, 'zucco');
        await leggiClassifica(client, 'zucco', { ambito: 'amici', n: 50, offset: 100 });
        expect(chiamate).toEqual([
            ['/api/giochi/zucco/classifica/', { n: 10, ambito: 'generale' }],
            ['/api/giochi/zucco/classifica/', { n: 50, ambito: 'amici', offset: 100 }],
        ]);
    });
});
