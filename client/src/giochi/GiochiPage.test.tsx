import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { caricaGiochi, messaggioErrore, type Classifica, type ClientGiochi, type Obiettivo } from './api';
import GiochiView, { premiDi, quantoManca } from './GiochiView';
import { GiocaView } from './GiocaPage';
import { trovaGioco } from './catalogo';

const cesto: Obiettivo = {
    id: 1, titolo: 'Il cesto della comunità', descrizione: '', gioco: null, metrica: 'caramelle',
    valore: 412345, soglia: 1000000, percentuale: 41.23, raggiunto: false, premio: null,
    traguardi: [
        { soglia: 250000, raggiunto: true, premio: "Gadget all'ingresso" },
        { soglia: 500000, raggiunto: false, premio: null },
    ],
    inizio: '2027-09-01T00:00:00Z', fine: '2027-10-31T22:00:00Z', fase: 'in_corso',
};

const classifica = (over: Partial<Classifica> = {}): Classifica => ({
    gioco: 'zucco', periodo: 'sempre', partecipanti: 314,
    voci: [
        { posizione: 1, nickname: 'Lanterna Viola', punteggio: 201330 },
        { posizione: 2, nickname: 'Zucchino', punteggio: 40210 },
    ],
    tua: null,
    ...over,
});

/** Un finto apiClient: risponde per URL e si segna le chiamate. */
function finto(risposte: Record<string, unknown>, errori: string[] = []) {
    const chiamate: string[] = [];
    const client: ClientGiochi = {
        get: async <T,>(url: string, config?: { params?: Record<string, unknown> }) => {
            chiamate.push(config?.params ? `${url}?${new URLSearchParams(config.params as Record<string, string>)}` : url);
            if (errori.includes(url)) throw new Error('rete');
            if (!(url in risposte)) throw new Error(`URL inattesa ${url}`);
            return { data: risposte[url] as T };
        },
        put: async <T,>() => ({ data: { nickname: 'Nuovo' } as T }),
    };
    return { client, chiamate };
}

const base = (over: Record<string, unknown> = {}) => ({
    '/api/giochi/evento/': { evento: { id: 7, titolo: 'Busthorror', data: '2027-10-31' } },
    '/api/giochi/': [{ slug: 'zucco', nome: 'La fuga di Zucco', attivo: true, modalita_classifica: 'migliore' }],
    '/api/giochi/obiettivi/': [cesto],
    '/api/giochi/zucco/classifica/': classifica(),
    '/api/giochi/profilo/': { nickname: 'Zucchino' },
    ...over,
});

async function pagina(loggato: boolean, risposte = base(), errori: string[] = []) {
    const { client, chiamate } = finto(risposte, errori);
    const dati = await caricaGiochi(client, loggato);
    const html = renderToStaticMarkup(
        <MemoryRouter>
            <GiochiView stato={{ kind: 'ready', dati }} loginHref="/login?redirect=%2Fgiochi" registerHref="/register?redirect=%2Fgiochi" />
        </MemoryRouter>,
    );
    return { html, chiamate, dati };
}

describe('pagina /giochi', () => {
    it('senza accesso: cesto, giochi, classifica e invito ad accedere, senza leggere il profilo', async () => {
        const { html, chiamate } = await pagina(false);
        expect(chiamate).not.toContain('/api/giochi/profilo/');
        expect(html).toContain('Il cesto della comunità');
        expect(html).toContain('412.345');
        expect(html).toContain('Mancano 587.655 caramelle.');
        expect(html).toContain('aria-valuenow="412345"');
        expect(html).toContain('Accedi per giocare in classifica');
        expect(html).toContain('href="/login?redirect=%2Fgiochi"');
        expect(html).toContain('href="/giochi/zucco"');
        expect(html).toContain('Lanterna Viola');
        expect(html).toContain('201.330');
        expect(html).not.toContain('gch-voce--tua');
        expect(html).not.toContain('Non sei ancora in classifica');
        // L'ordine della pagina: obiettivo, giochi, classifiche, premi.
        const ordine = ['Il cesto della comunità</h2>', '>I giochi</h2>', '>Classifica</h2>', '>Premi</h2>'].map((t) => html.indexOf(t));
        expect(ordine).toEqual([...ordine].sort((a, b) => a - b));
    });

    it('escape room in arrivo: scheda senza pulsante e nessuna classifica chiesta', async () => {
        const { html, chiamate } = await pagina(false);
        expect(html).toContain('Escape room');
        expect(html).toContain('In arrivo');
        expect(html).not.toContain('href="/giochi/escape-room"');
        expect(chiamate.some((c) => c.includes('escape-room'))).toBe(false);
    });

    it('con accesso: la propria posizione è evidenziata in elenco', async () => {
        const risposte = base({ '/api/giochi/zucco/classifica/': classifica({ tua: { posizione: 2, nickname: 'Zucchino', punteggio: 40210 } }) });
        const { html, chiamate } = await pagina(true, risposte);
        expect(chiamate).toContain('/api/giochi/profilo/');
        expect(html).not.toContain('Accedi per giocare in classifica');
        expect(html).toContain('In classifica sei <strong class="gch-nickname">Zucchino</strong>');
        expect(html).toMatch(/<li class="gch-voce gch-voce--tua" aria-current="true">.*Zucchino.*Tu/);
        expect(html.match(/gch-voce--tua/g)).toHaveLength(1);
    });

    it('con accesso e fuori dai primi: riga in più con la propria posizione', async () => {
        const risposte = base({ '/api/giochi/zucco/classifica/': classifica({ tua: { posizione: 57, nickname: 'Zucchino', punteggio: 1200 } }) });
        const { html } = await pagina(true, risposte);
        expect(html).toContain('gch-voce--fuori');
        expect(html).toMatch(/gch-voce--fuori.*>57<.*>1200</);
    });

    it('con accesso ma senza nickname: modulo per sceglierlo', async () => {
        const { html } = await pagina(true, base({ '/api/giochi/profilo/': { nickname: null } }));
        expect(html).toContain('Scegli il tuo nickname');
        expect(html).toContain('Salva il nickname');
        expect(html).not.toContain('Accedi per giocare in classifica');
    });

    it('con accesso ma non ancora in classifica: invito a giocare', async () => {
        const { html } = await pagina(true);
        expect(html).toContain('Non sei ancora in classifica: gioca una partita.');
    });

    it('classifica vuota', async () => {
        const { html } = await pagina(false, base({ '/api/giochi/zucco/classifica/': classifica({ voci: [], partecipanti: 0 }) }));
        expect(html).toContain('Nessuno in classifica per ora.');
        expect(html).not.toContain('<ol class="gch-voci">');
    });

    it('classifica che non risponde: il resto della pagina c’è', async () => {
        const { html } = await pagina(false, base(), ['/api/giochi/zucco/classifica/']);
        expect(html).toContain('Classifica non raggiungibile');
        expect(html).toContain('Il cesto della comunità');
    });

    it('obiettivo raggiunto: cesto pieno e premio da ritirare alla festa', async () => {
        const pieno: Obiettivo = { ...cesto, valore: 1000420, percentuale: 100, raggiunto: true, premio: 'Shot per tutti a mezzanotte',
            traguardi: cesto.traguardi.map((t) => ({ ...t, raggiunto: true })) };
        const { html } = await pagina(false, base({ '/api/giochi/obiettivi/': [pieno] }));
        expect(html).toContain('gch-cesto--pieno');
        expect(html).toContain('Obiettivo raggiunto.');
        expect(html).toContain('Premio sbloccato: <strong>Shot per tutti a mezzanotte</strong>');
        expect(html).toContain('Da ritirare alla festa');
        expect(html).toContain('aria-valuenow="1000000"');
        expect(html).not.toContain('In palio');
    });

    it('senza obiettivi né premi', async () => {
        const { html } = await pagina(false, base({ '/api/giochi/obiettivi/': [] }));
        expect(html).not.toContain('gch-cesto');
        expect(html).toContain('I premi saranno annunciati presto.');
    });

    it('gioco spento sul server: si gioca, ma niente classifica', async () => {
        const { html, chiamate } = await pagina(false, base({ '/api/giochi/': [] }));
        expect(html).toContain('href="/giochi/zucco"');
        expect(html).toContain('Classifica non ancora aperta.');
        expect(html).not.toContain('Classifiche');
        expect(chiamate.some((c) => c.includes('/classifica/'))).toBe(false);
    });

    it("le classifiche sono dell'evento in vetrina", async () => {
        const { html, dati } = await pagina(false);
        expect(dati.evento?.titolo).toBe('Busthorror');
        expect(html).toContain('Le classifiche di Busthorror: ogni festa riparte da zero.');
    });

    it('senza evento in vetrina: stato vuoto, nessun gioco né classifica chiesti', async () => {
        const { html, chiamate, dati } = await pagina(true, base({ '/api/giochi/evento/': { evento: null } }));
        expect(dati.evento).toBeNull();
        expect(chiamate).toEqual(['/api/giochi/evento/']);
        expect(html).toContain('Nessuna festa in programma, per ora');
        expect(html).toContain('href="/chi-siamo"');
        expect(html).not.toContain('href="/giochi/zucco"');
        expect(html).not.toContain('Scegli il tuo nickname');
    });

    it("evento che non risponde: la pagina si carica lo stesso", async () => {
        const { html, dati } = await pagina(false, base(), ['/api/giochi/evento/']);
        expect(dati.evento).toBeUndefined();
        expect(html).toContain('href="/giochi/zucco"');
        expect(html).not.toContain('Le classifiche di');
    });

    it('caricamento ed errore', () => {
        const render = (stato: Parameters<typeof GiochiView>[0]['stato']) => renderToStaticMarkup(
            <MemoryRouter><GiochiView stato={stato} loginHref="/login" registerHref="/register" onRiprova={() => undefined} /></MemoryRouter>);
        expect(render({ kind: 'loading' })).toContain('Carico i giochi');
        expect(render({ kind: 'error' })).toContain('Riprova');
    });
});

describe('aiuti della pagina', () => {
    it('quanto manca, al singolare e a obiettivo raggiunto', () => {
        expect(quantoManca({ ...cesto, valore: 999999 })).toBe('Manca 1 caramella.');
        expect(quantoManca({ ...cesto, metrica: 'partite', valore: 10, soglia: 30 })).toBe('Mancano 20 partite.');
        expect(quantoManca({ ...cesto, raggiunto: true })).toBe('Obiettivo raggiunto.');
    });

    it('premi: sbloccati e in palio, i nascosti non compaiono', () => {
        const { sbloccati, inPalio } = premiDi([{ ...cesto, premio: 'Gran premio' }]);
        expect(sbloccati.map((p) => p.testo)).toEqual(["Gadget all'ingresso"]);
        expect(inPalio.map((p) => p.testo)).toEqual(['Gran premio']);
    });

    it('errori del nickname dal server', () => {
        expect(messaggioErrore({ response: { data: { nickname: ['Questo nickname è già usato.'] } } })).toBe('Questo nickname è già usato.');
        expect(messaggioErrore({ response: { data: { codice: 'nickname_usato', errore: 'Già usato.' } } })).toBe('Già usato.');
        expect(messaggioErrore(new Error('rete'))).toMatch(/Riprova/);
    });
});

describe('player /giochi/:slug', () => {
    const render = (slug: string) => renderToStaticMarkup(<MemoryRouter><GiocaView gioco={trovaGioco(slug)} /></MemoryRouter>);

    it('gioco giocabile: iframe sulla copia statica e uscita verso /giochi', () => {
        const html = render('zucco');
        expect(html).toMatch(/<iframe class="gch-player__gioco" src="\/giochi\/zucco\/[0-9a-f]{12}\/index\.html" title="La fuga di Zucco"/);
        expect(html).toContain('href="/giochi"');
        expect(html).toContain('Esci');
    });

    it('gioco in arrivo o inesistente: niente iframe, ritorno ai giochi', () => {
        expect(render('escape-room')).toContain('Questo gioco è in arrivo');
        expect(render('escape-room')).not.toContain('<iframe');
        expect(render('niente')).toContain('Gioco non trovato');
        expect(render('niente')).toContain('href="/giochi"');
    });
});
