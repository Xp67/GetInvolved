import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import ShowcaseView, { type ShowcaseState, type TicketTeaser } from './ShowcaseView';
import { DEFAULT_THEME } from './theme';

const event = {
    id: 3, title: 'Halloween 2027', description: 'La notte più paurosa.', location: 'Torino',
    date: '2027-10-31', start_time: '22:00:00', end_time: '05:00:00', status: 'PUBLISHED',
    ticket_clauses: 'Niente rimborsi.', latitude: '45.070000', longitude: '7.680000', organizer_name: 'Bus Thorror',
};
const theme = {
    ...DEFAULT_THEME, background_color: '#0B0B0B', primary_color: '#FF6600', heading_font: 'creepster',
    hero_image: '/media/events/heroes/hero.jpg', logo: '/media/vetrina/loghi/logo.png',
};
const onSale: TicketTeaser = { kind: 'on-sale', tierName: 'Early bird', priceFrom: '15,00 €' };

const render = (state: ShowcaseState, teaser?: TicketTeaser) =>
    renderToStaticMarkup(
        <MemoryRouter>
            <ShowcaseView state={state} adminUrl="/gestione/" siteName="Bus Thorror" teaser={teaser} />
        </MemoryRouter>,
    );

describe('pagina Evento: ShowcaseView', () => {
    it('con evento in vetrina: apertura, menu, fascia, acquisto e la notte, senza modulo d’acquisto', () => {
        const html = render({ kind: 'ready', data: { event, theme, preview: false } }, { ...onSale, remaining: 38 });
        expect(html).toContain('<h1 class="vetrina-titolo gi-apertura__titolo">Halloween 2027</h1>');
        expect(html).toContain('<p class="gi-apertura__contesto">Domenica 31 ottobre 2027, Torino</p>');
        // il menu viene dopo l'apertura, la voce attiva ha aria-current
        expect(html.indexOf('aria-label="Sezioni del sito"')).toBeGreaterThan(html.indexOf('</h1>'));
        expect(html).toMatch(/aria-current="page"[^>]*>Evento</);
        expect(html).toContain('--v-bg:#0B0B0B');
        expect(html).toContain('--v-primary:#FF6600');
        expect(html).toContain('data-font="creepster"');
        expect(html).toContain('class="evento-fascia" src="/media/events/heroes/hero.jpg"');
        // il logo dell'evento sta sopra la riga con la data
        expect(html).toContain('<img class="gi-apertura__logo" src="/media/vetrina/loghi/logo.png" alt=""/><p class="gi-apertura__contesto">');
        expect(html).toContain('id="biglietti"');
        // il riquadro riassume la fascia e porta a /biglietti (anche la barra del telefono)
        expect(html).toContain('Early bird, in vendita ora');
        expect(html).toContain('15,00 €');
        expect(html).toContain('Restano 38 biglietti');
        expect(html).toContain('data-testid="barra-acquisto"');
        expect(html.match(/href="\/biglietti"/g)?.length).toBe(3); // menu, riquadro, barra
        expect(html).not.toContain('<form');
        expect(html).toContain('query=45.07,7.68');
        expect(html).toContain('La notte, ora per ora');
        expect(html).toContain('La notte più paurosa.');
        // senza programma: solo la descrizione
        expect(html).not.toContain('evento-programma');
        expect(html).not.toContain('Anteprima dell');
    });

    it('programma della serata in ordine, sotto la descrizione', () => {
        const program = [
            { id: 1, time: '22:00', title: 'Si aprono i cancelli.', text: 'Ingresso con il QR.', order: 0 },
            { id: 2, time: '01:00', title: 'Concorso dei costumi.', text: '', order: 1 },
        ];
        const html = render({ kind: 'ready', data: { event: { ...event, program }, theme, preview: false } }, onSale);
        expect(html).toContain('<span class="evento-programma__ora">22:00</span>');
        expect(html).toContain('<strong>Si aprono i cancelli.</strong> Ingresso con il QR.');
        expect(html.indexOf('22:00</span>')).toBeLessThan(html.indexOf('01:00</span>'));
        expect(html.indexOf('La notte più paurosa.')).toBeLessThan(html.indexOf('evento-programma'));
    });

    it('conto alla rovescia: giorni, ore e minuti; poi festa iniziata e finita', () => {
        const ready: ShowcaseState = { kind: 'ready', data: { event, theme, preview: false } };
        const at = (iso: string) => renderToStaticMarkup(
            <MemoryRouter><ShowcaseView state={ready} teaser={onSale} now={Date.parse(iso)} /></MemoryRouter>,
        );
        // 31/10/2027 22:00 a Roma = 21:00 UTC (ora solare)
        const prima = at('2027-10-29T18:30:00Z');
        expect(prima).toContain('aria-label="Mancano 2 giorni, 2 ore e 30 minuti"');
        expect(prima).toContain('<span class="evento-conto__num">2</span><span class="evento-conto__lab">giorni</span>');
        expect(at('2027-10-31T23:00:00Z')).toContain('La festa è iniziata');
        expect(at('2027-11-01T05:00:00Z')).toContain('La festa è finita');
    });

    it('vendita non aperta o esaurita: niente "Compra il biglietto"', () => {
        const ready: ShowcaseState = { kind: 'ready', data: { event, theme, preview: false } };
        expect(render(ready, { kind: 'not-open' })).toContain('La vendita non è ancora aperta.');
        expect(render(ready, { kind: 'sold-out' })).toContain('Sold out.');
        expect(render(ready, { kind: 'sold-out' })).not.toContain('Compra il biglietto');
    });

    it('senza evento in vetrina: pagina neutra “prossimo evento in arrivo”', () => {
        const html = render({ kind: 'ready', data: { event: null, theme: null, preview: false } }, onSale);
        expect(html).toContain('Il prossimo evento è in arrivo');
        expect(html).not.toContain('id="biglietti"');
        expect(html).toContain('--v-primary:' + DEFAULT_THEME.primary_color);
    });

    it('anteprima: striscia che avvisa e link al pannello', () => {
        const html = render({ kind: 'ready', data: { event: { ...event, status: 'DRAFT' }, theme, preview: true } }, { kind: 'draft' });
        expect(html).toContain('Anteprima dell');
        expect(html).toContain('Evento in bozza');
        expect(html).toContain('href="/gestione/dashboard?section=vetrina"');
        expect(html).toContain('Il blocco d&#x27;acquisto compare quando l&#x27;evento è pubblicato.');
    });

    it('anteprima negata: invito ad accedere se non loggato', () => {
        const html = render({ kind: 'preview-denied', loggedIn: false, loginHref: '/login?redirect=%2F%3Fanteprima%3D5' });
        expect(html).toContain('Anteprima riservata');
        expect(html).toContain('href="/login?redirect=%2F%3Fanteprima%3D5"');
        expect(render({ kind: 'preview-denied', loggedIn: true, loginHref: '/login' })).not.toContain('>Accedi<');
    });

    it('evento concluso: niente invito a comprare', () => {
        const html = render({ kind: 'ready', data: { event: { ...event, status: 'CONCLUDED' }, theme, preview: false } }, onSale);
        expect(html).toContain('La festa è finita');
        expect(html).not.toContain('Compra il biglietto');
    });

    it('caricamento ed errore', () => {
        expect(render({ kind: 'loading' })).toContain('aria-busy="true"');
        expect(render({ kind: 'error' })).toContain('Pagina non disponibile');
    });
});
