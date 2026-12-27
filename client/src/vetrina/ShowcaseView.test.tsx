import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ShowcaseView, { type ShowcaseState } from './ShowcaseView';
import { DEFAULT_THEME } from './theme';

const event = {
    id: 3, title: 'Halloween 2027', description: 'La notte più paurosa.', location: 'Torino',
    date: '2027-10-31', start_time: '22:00:00', end_time: '05:00:00', status: 'PUBLISHED',
    ticket_clauses: 'Niente rimborsi.',
};
const theme = {
    ...DEFAULT_THEME, background_color: '#0B0B0B', primary_color: '#FF6600', heading_font: 'creepster',
    hero_image: '/media/events/heroes/hero.jpg', logo: '/media/events/logos/logo.png',
};

const render = (state: ShowcaseState, purchase?: ReactNode) =>
    renderToStaticMarkup(<ShowcaseView state={state} adminUrl="/gestione/" siteName="Bus Thorror" purchase={purchase} />);

describe('home: ShowcaseView', () => {
    it('con evento in vetrina: pagina dell’evento con il suo tema', () => {
        const html = render({ kind: 'ready', data: { event, theme, preview: false } }, <div id="acquisto-finto" />);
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
        expect(html).toContain('<div id="acquisto-finto"></div>');
        expect(html).toContain('Condizioni dei biglietti');
        expect(html).toContain('Bus Thorror');
        expect(html).not.toContain('Anteprima dell');
        expect(html).not.toContain('in arrivo');
    });

    it('senza evento in vetrina: pagina neutra “prossimo evento in arrivo”', () => {
        const html = render({ kind: 'ready', data: { event: null, theme: null, preview: false } }, <div id="acquisto-finto" />);
        expect(html).toContain('Il prossimo evento è in arrivo');
        expect(html).not.toContain('id="biglietti"');
        expect(html).not.toContain('acquisto-finto');
        expect(html).toContain('--v-primary:' + DEFAULT_THEME.primary_color);
    });

    it('anteprima: striscia che avvisa e link al pannello', () => {
        const html = render({ kind: 'ready', data: { event: { ...event, status: 'DRAFT' }, theme, preview: true } });
        expect(html).toContain('Anteprima dell');
        expect(html).toContain('Evento in bozza');
        expect(html).toContain('href="/gestione/dashboard?section=vetrina"');
    });

    it('anteprima negata: invito ad accedere se non loggato', () => {
        const html = render({ kind: 'preview-denied', loggedIn: false, loginHref: '/login?redirect=%2F%3Fanteprima%3D5' });
        expect(html).toContain('Anteprima riservata');
        expect(html).toContain('href="/login?redirect=%2F%3Fanteprima%3D5"');
        expect(render({ kind: 'preview-denied', loggedIn: true, loginHref: '/login' })).not.toContain('Accedi');
    });

    it('evento concluso: niente invito a comprare', () => {
        const html = render({ kind: 'ready', data: { event: { ...event, status: 'CONCLUDED' }, theme, preview: false } });
        expect(html).toContain('La festa è finita');
        expect(html).not.toContain('href="#biglietti"');
    });

    it('caricamento ed errore', () => {
        expect(render({ kind: 'loading' })).toContain('aria-busy="true"');
        expect(render({ kind: 'error' })).toContain('Pagina non disponibile');
    });
});
