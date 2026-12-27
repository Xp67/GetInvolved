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
    hero_image: '/media/events/heroes/hero.jpg', logo: '/media/events/logos/logo.png',
};
const onSale: TicketTeaser = { kind: 'on-sale', tierName: 'Early bird', priceFrom: '15,00 €' };

const render = (state: ShowcaseState, teaser?: TicketTeaser, games = [{ slug: 'zucco', nome: 'La fuga di Zucco' }]) =>
    renderToStaticMarkup(
        <MemoryRouter>
            <ShowcaseView state={state} adminUrl="/gestione/" siteName="Bus Thorror" teaser={teaser} games={games} />
        </MemoryRouter>,
    );

describe('pagina Evento: ShowcaseView', () => {
    it('con evento in vetrina: pagina dell’evento con il suo tema, senza modulo d’acquisto', () => {
        const html = render({ kind: 'ready', data: { event, theme, preview: false } }, onSale);
        expect(html).toContain('<h1 class="vetrina-titolo">Halloween 2027</h1>');
        expect(html).toContain('domenica 31 ottobre 2027');
        expect(html).toContain('<p class="vetrina-ore">22:00 – 05:00</p>');
        expect(html).toContain('<p class="vetrina-luogo">Torino</p>');
        expect(html).toContain('--v-bg:#0B0B0B');
        expect(html).toContain('--v-primary:#FF6600');
        expect(html).toContain('data-font="creepster"');
        expect(html).toContain('vetrina-hero-immagine');
        expect(html).toContain('src="/media/events/logos/logo.png"');
        expect(html).toContain('id="biglietti"');
        // il biglietto riassume la fascia e porta a /biglietti
        expect(html).toContain('Early bird');
        expect(html).toContain('15,00 €');
        expect(html.match(/href="\/biglietti"/g)?.length).toBe(2);
        expect(html).not.toContain('<form');
        // quando e dove, mappa, giochi
        expect(html).toContain('query=45.07,7.68');
        expect(html).toContain('La fuga di Zucco');
        expect(html).toContain('href="/giochi"');
        expect(html).not.toContain('Anteprima dell');
        expect(html).not.toContain('in arrivo');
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
