import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import AmiciView, { type AmiciViewProps } from './AmiciView';
import { InvitoView, type StatoInvito } from './InvitoPage';
import * as A from './api';

const vuota = { testo: '', risultati: null, cercando: false, errore: null };
const riepilogo = (over: Partial<A.Riepilogo> = {}): A.Riepilogo => ({
    nickname: 'Zucchino', invito: { codice: 'abc234defg' },
    amici: [{ id: 7, nickname: 'Lanterna Viola', avatar: null, dal: null }],
    ricevute: [{ id: 3, nickname: 'Zucca Matta', avatar: 'https://x.test/a.png', creata_il: '' }],
    inviate: [{ id: 9, nickname: 'Dario Notte', avatar: null, creata_il: '' }],
    ...over,
});
const render = (p: Partial<AmiciViewProps> = {}) => renderToStaticMarkup(
    <AmiciView stato="ready" dati={riepilogo()} link="https://busthorror.com/amici/invito/abc234defg" ricerca={vuota} {...p} />,
);

describe('sezione Amici del profilo', () => {
    it('richieste ricevute, amici, inviate, ricerca e link d’invito', () => {
        const html = render();
        expect(html).toContain('1 richiesta di amicizia');
        expect(html).toContain('Zucca Matta');
        expect(html).toContain('>Accetta</button>');
        expect(html).toContain('>Rifiuta</button>');
        expect(html).toContain('1 amico');
        expect(html).toContain('Togli dagli amici');
        expect(html).toContain('Richieste inviate');
        expect(html).toContain('>Annulla</button>');
        expect(html).toContain('Aggiungi per nickname');
        expect(html).toContain('https://busthorror.com/amici/invito/abc234defg');
        expect(html).toContain('Copia il link');
        expect(html).not.toContain('Condividi il link');  // senza navigator.share
        expect(html).toContain('src="https://x.test/a.png"');  // avatar o iniziale
        expect(html).toContain('>L</span>');
    });

    it('sul telefono con navigator.share: Condividi il link', () => {
        expect(render({ puoCondividere: true })).toContain('Condividi il link');
    });

    it('conferma prima di togliere un amico', () => {
        const html = render({ daTogliere: 7 });
        expect(html).toContain('Togliere <strong>Lanterna Viola</strong> dagli amici?');
        expect(html).toContain('>Togli</button>');
        expect(html).not.toContain('Togli dagli amici');
    });

    it('nessun amico e nessuna richiesta', () => {
        const html = render({ dati: riepilogo({ amici: [], ricevute: [], inviate: [] }) });
        expect(html).toContain('Non hai ancora amici.');
        expect(html).not.toContain('richiesta di amicizia');
        expect(html).not.toContain('Richieste inviate');
    });

    it('senza nickname chiede di sceglierlo prima', () => {
        const html = render({ dati: riepilogo({ nickname: null, invito: null, amici: [], ricevute: [], inviate: [] }), link: null });
        expect(html).toContain('Prima scegli il tuo nickname');
        expect(html).not.toContain('Aggiungi per nickname');
        expect(html).not.toContain('Copia il link');
    });

    it('risultati della ricerca secondo la relazione', () => {
        const risultati: A.Trovato[] = [
            { nickname: 'Zuccone', avatar: null, relazione: 'nessuna' },
            { nickname: 'Zucchino Due', avatar: null, relazione: 'inviata' },
            { nickname: 'Zucca Rossa', avatar: null, relazione: 'amico' },
            { nickname: 'Zucca Blu', avatar: null, relazione: 'ricevuta' },
        ];
        const html = render({ ricerca: { testo: 'zuc', risultati, cercando: false, errore: null } });
        expect(html).toContain('>Aggiungi</button>');
        expect(html).toContain('Richiesta inviata');
        expect(html).toContain('Siete amici');
        expect(html).toContain('Ti ha mandato una richiesta');
        expect(render({ ricerca: { testo: 'zzz', risultati: [], cercando: false, errore: null } })).toContain('Nessun giocatore con questo nickname.');
    });

    it('caricamento ed errore', () => {
        expect(render({ stato: 'loading', dati: null })).toContain('Carico i tuoi amici');
        expect(render({ stato: 'error', dati: null, onRiprova: () => undefined })).toContain('Riprova');
    });
});

describe('API degli amici', () => {
    it('URL e corpi delle chiamate', async () => {
        const chiamate: unknown[] = [];
        const client: A.ClientAmici = {
            get: async <T,>(url: string, c?: { params?: Record<string, unknown> }) => { chiamate.push(['GET', url, c?.params]); return { data: {} as T }; },
            post: async <T,>(url: string, body?: unknown) => { chiamate.push(['POST', url, body]); return { data: { codice: 'nuovo' } as T }; },
            delete: async <T,>(url: string) => { chiamate.push(['DELETE', url]); return { data: {} as T }; },
        };
        await A.riepilogo(client);
        await A.cerca(client, 'zuc');
        await A.manda(client, 'Zucchino');
        await A.accetta(client, 3);
        await A.rifiuta(client, 4);
        await A.annulla(client, 5);
        await A.togli(client, 6);
        expect(await A.rigenera(client)).toBe('nuovo');
        await A.leggiInvito(client, 'abc');
        await A.usaInvito(client, 'abc');
        expect(chiamate).toEqual([
            ['GET', '/api/amici/', undefined],
            ['GET', '/api/amici/cerca/', { q: 'zuc' }],
            ['POST', '/api/amici/richieste/', { nickname: 'Zucchino' }],
            ['POST', '/api/amici/richieste/3/accetta/', undefined],
            ['POST', '/api/amici/richieste/4/rifiuta/', undefined],
            ['DELETE', '/api/amici/richieste/5/'],
            ['DELETE', '/api/amici/amicizie/6/'],
            ['POST', '/api/amici/invito/rigenera/', undefined],
            ['GET', '/api/amici/invito/abc/', undefined],
            ['POST', '/api/amici/invito/abc/', undefined],
        ]);
        expect(A.linkInvito('abc', 'https://busthorror.com')).toBe('https://busthorror.com/amici/invito/abc');
        expect(A.messaggio({ response: { data: { errore: 'Siete già amici.', codice: 'gia_amici' } } })).toBe('Siete già amici.');
        expect(A.codiceErrore({ response: { data: { codice: 'gia_amici' } } })).toBe('gia_amici');
        expect(A.messaggio(new Error('rete'))).toContain('Riprova');
    });
});

const persona = { nickname: 'Lanterna Viola', avatar: null };
const pronto = (over: Partial<Extract<StatoInvito, { kind: 'ready' }>> = {}): StatoInvito => ({
    kind: 'ready', invito: { persona, relazione: 'nessuna', nickname_mio: true }, loggato: true, fatto: null, errore: null, invio: false, ...over,
});
const invito = (stato: StatoInvito) => renderToStaticMarkup(<MemoryRouter><InvitoView codice="abc234defg" stato={stato} /></MemoryRouter>);

describe('pagina /amici/invito/:codice', () => {
    it('da sloggato: accedi o registrati e poi si torna qui', () => {
        const html = invito(pronto({ loggato: false, invito: { persona, relazione: null, nickname_mio: null } }));
        expect(html).toContain('Lanterna Viola ti invita tra gli amici');
        expect(html).toContain('href="/login?redirect=%2Famici%2Finvito%2Fabc234defg"');
        expect(html).toContain('href="/register?redirect=%2Famici%2Finvito%2Fabc234defg"');
    });

    it('da loggato: amici con un clic, poi conferma', () => {
        expect(invito(pronto())).toContain('Aggiungi Lanterna Viola agli amici');
        expect(invito(pronto({ invito: { persona, relazione: 'ricevuta', nickname_mio: true } }))).toContain('ti ha già mandato una richiesta');
        const fatto = invito(pronto({ fatto: 'amici' }));
        expect(fatto).toContain('Tu e Lanterna Viola siete amici');
        expect(fatto).toContain('href="/giochi"');
        expect(fatto).toContain('href="/profile?sezione=amici"');
        expect(invito(pronto({ invito: { persona, relazione: 'amico', nickname_mio: true } }))).not.toContain('Aggiungi Lanterna');
        expect(invito(pronto({ errore: 'Hai aggiunto troppi amici oggi: riprova domani.' }))).toContain('role="alert"');
    });

    it('senza nickname lo chiede prima; il proprio link; link non valido', () => {
        expect(invito(pronto({ invito: { persona, relazione: 'nessuna', nickname_mio: false } }))).toContain('Prima scegli il tuo nickname');
        expect(invito(pronto({ invito: { persona, relazione: 'tu', nickname_mio: true } }))).toContain('Il tuo link d&#x27;invito');
        expect(invito({ kind: 'non_valido' })).toContain('Questo invito non funziona più');
        expect(invito({ kind: 'loading' })).toContain('Apro l&#x27;invito');
    });
});
