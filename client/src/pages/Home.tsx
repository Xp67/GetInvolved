// Home del sito: l'evento in vetrina con il suo allestimento (GET /api/vetrina/).
// `?anteprima=<id>`: un admin vede la vetrina con l'evento e il tema scelti,
// prima di metterli in vetrina. Senza evento in vetrina: pagina neutra.

import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import { ACCESS_TOKEN } from '../constants';
import TicketPurchase from '../components/biglietteria/TicketPurchase';
import { fetchShowcase } from '../vetrina/api';
import ShowcaseView, { type ShowcaseState } from '../vetrina/ShowcaseView';
import { applyTheme, loadHeadingFont, readPreviewId, themeToCssVars } from '../vetrina/theme';
import EventMuiTheme from '../vetrina/EventMuiTheme';
import { formatCents } from '../biglietteria/format';
import { isBuyable } from '../biglietteria/selection';
import type { Offer } from '../biglietteria/types';

/** Nome del sito: il server lo scrive in og:site_name (backend/spa.py). */
function siteName(): string | undefined {
    if (typeof document === 'undefined') return undefined;
    return document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content || undefined;
}

function Home() {
    const location = useLocation();
    const previewId = readPreviewId(location.search);
    const [state, setState] = useState<ShowcaseState>({ kind: 'loading' });
    const [priceFrom, setPriceFrom] = useState<string | undefined>();

    const load = useCallback(() => {
        let cancelled = false;
        setState({ kind: 'loading' });
        fetchShowcase(previewId)
            .then((data) => {
                if (cancelled) return;
                loadHeadingFont(data.theme?.heading_font).catch(() => undefined);
                setState({ kind: 'ready', data });
            })
            .catch((err) => {
                if (cancelled) return;
                const status = err?.response?.status;
                if (previewId && (status === 401 || status === 403)) {
                    setState({
                        kind: 'preview-denied',
                        loggedIn: !!localStorage.getItem(ACCESS_TOKEN),
                        loginHref: `/login?redirect=${encodeURIComponent(`/?anteprima=${previewId}`)}`,
                    });
                } else {
                    setState({ kind: 'error' });
                }
            });
        return () => { cancelled = true; };
    }, [previewId]);

    useEffect(() => load(), [load]);

    const event = state.kind === 'ready' ? state.data.event : null;
    useEffect(() => {
        if (event?.title) document.title = event.title;
    }, [event?.title]);

    // I colori dell'evento anche sulla barra di navigazione (fuori dalla vetrina).
    const theme = state.kind === 'ready' && state.data.event ? state.data.theme : null;
    useEffect(() => {
        if (!theme) return undefined;
        const root = document.documentElement;
        applyTheme(root, theme, API_BASE_URL);
        return () => { for (const name of Object.keys(themeToCssVars(theme))) root.style.removeProperty(name); };
    }, [theme]);

    const onOffer = useCallback((o: Offer) => {
        const prices = o.categories.filter(isBuyable).map((c) => c.price_cents);
        setPriceFrom(o.sales_open && prices.length ? formatCents(Math.min(...prices)) : undefined);
    }, []);

    const purchase = event && event.status === 'PUBLISHED' ? (
        // Il blocco d'acquisto è Material UI con i colori dell'evento.
        <EventMuiTheme theme={theme}>
            <TicketPurchase key={event.id} eventId={event.id} returnPath={location.pathname + location.search} onOffer={onOffer} />
        </EventMuiTheme>
    ) : event && state.kind === 'ready' && state.data.preview && event.status === 'DRAFT' ? (
        <p>Il blocco d'acquisto compare quando l'evento è pubblicato.</p>
    ) : event ? (
        <p>La vendita dei biglietti è chiusa.</p>
    ) : null;

    return (
        <ShowcaseView
            state={state}
            apiBase={API_BASE_URL}
            adminUrl={ADMIN_BASE_URL}
            siteName={siteName()}
            purchase={purchase}
            priceFrom={priceFrom}
            onRetry={load}
        />
    );
}

export default Home;
