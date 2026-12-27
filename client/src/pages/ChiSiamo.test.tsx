import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup as rawRender } from 'react-dom/server';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ChiSiamoView } from './ChiSiamo';

const renderToStaticMarkup = (el: ReactElement) => rawRender(<MemoryRouter initialEntries={['/chi-siamo']}>{el}</MemoryRouter>);

const tappe = [
    { id: 1, anno: 2022, data: null, titolo: 'Nasce Bus Thorror', testo: 'Il primo nome.', immagine: null, tipo: 'brand' as const, luogo: '' },
    { id: 2, anno: 2024, data: '2024-10-31', titolo: 'Halloween 2024', testo: 'Seicento persone.', immagine: '/media/storia/h24.jpg', tipo: 'evento' as const, luogo: 'Torino' },
];

describe('Chi siamo: linea del tempo', () => {
    it('anni, tappe e i due tipi distinti', () => {
        const html = renderToStaticMarkup(<ChiSiamoView state={{ kind: 'ready', data: { intro: { titolo: 'La nostra banda', testo: 'Uno.\n\nDue.', immagine: null }, tappe } }} />);
        expect(html).toContain('<h1 class="vetrina-titolo gi-apertura__titolo">Chi siamo</h1>');
        expect(html).toMatch(/aria-current="page"[^>]*>Chi siamo</);
        expect(html).toContain('<h2 id="chisiamo-intro-titolo" class="vetrina-sottotitolo chisiamo-intro-titolo">La nostra banda</h2>');
        expect(html).toContain('<p>Uno.</p><p>Due.</p>');
        expect(html).toContain('<h3 class="storia-anno-num">2022</h3>');
        expect(html).toContain('storia-tappa--brand');
        expect(html).toContain('storia-tappa--evento');
        expect(html).toContain('31 ottobre 2024, Torino');
        expect(html.indexOf('2022')).toBeLessThan(html.indexOf('2024'));
    });
    it('vuota, non trovata, errore', () => {
        expect(renderToStaticMarkup(<ChiSiamoView state={{ kind: 'ready', data: { intro: { titolo: '', testo: '', immagine: null }, tappe: [] } }} />))
            .toContain('La nostra storia arriva presto.');
        expect(renderToStaticMarkup(<ChiSiamoView state={{ kind: 'not-found' }} />)).toContain('non è ancora pronta');
        expect(renderToStaticMarkup(<ChiSiamoView state={{ kind: 'error' }} onRetry={() => undefined} />)).toContain('Riprova');
    });
});
