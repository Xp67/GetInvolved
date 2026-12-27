// Home del sito: l'evento in vetrina con il suo allestimento (GET /api/vetrina/).
// `?anteprima=<id>`: un admin vede la vetrina con l'evento e il tema scelti,
// prima di metterli in vetrina. Senza evento in vetrina: pagina neutra.

import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Box from '@mui/material/Box';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import { ACCESS_TOKEN } from '../constants';
import TicketPurchase from '../components/biglietteria/TicketPurchase';
import { fetchShowcase } from '../vetrina/api';
import ShowcaseView, { type ShowcaseState } from '../vetrina/ShowcaseView';
import { loadHeadingFont, readPreviewId } from '../vetrina/theme';

/** Nome del sito: il server lo scrive in og:site_name (backend/spa.py). */
function siteName(): string | undefined {
    if (typeof document === 'undefined') return undefined;
    return document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content || undefined;
}

function Home() {
    const location = useLocation();
    const previewId = readPreviewId(location.search);
    const [state, setState] = useState<ShowcaseState>({ kind: 'loading' });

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

    const purchase = event && event.status === 'PUBLISHED' ? (
        // Il blocco d'acquisto è Material UI: tiene i colori del sito, sempre leggibili.
        <Box className="vetrina-acquisto" sx={{ bgcolor: 'background.paper', color: 'text.primary', p: { xs: 1.5, md: 2.5 } }}>
            <TicketPurchase key={event.id} eventId={event.id} returnPath={location.pathname + location.search} />
        </Box>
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
            onRetry={load}
        />
    );
}

export default Home;
