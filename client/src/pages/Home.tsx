// Pagina Evento (/): l'evento in vetrina con il suo allestimento (dati da
// SiteEventProvider). Qui non si compra: il biglietto riassume la fascia in
// vendita e porta a /biglietti. `?anteprima=<id>`: un admin vede la vetrina con
// l'evento e il tema scelti. Senza evento in vetrina: pagina neutra.

import { useEffect, useState } from 'react';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import { getOffer } from '../biglietteria/api';
import { useBiglietteriaConfig } from '../biglietteria/hooks';
import ShowcaseView, { type TicketTeaser } from '../vetrina/ShowcaseView';
import { siteName, useSiteEvent } from '../vetrina/SiteEvent';
import { teaserFromOffer } from '../vetrina/teaser';

function Home() {
    const { state, reload } = useSiteEvent();
    const config = useBiglietteriaConfig();
    const [teaser, setTeaser] = useState<TicketTeaser>({ kind: 'loading' });

    const event = state.kind === 'ready' ? state.data.event : null;
    const preview = state.kind === 'ready' && state.data.preview;

    useEffect(() => {
        if (event?.title) document.title = event.title;
    }, [event?.title]);

    useEffect(() => {
        if (!event) return undefined;
        if (event.status !== 'PUBLISHED') {
            setTeaser(preview && event.status === 'DRAFT' ? { kind: 'draft' } : { kind: 'closed' });
            return undefined;
        }
        let cancelled = false;
        setTeaser({ kind: 'loading' });
        getOffer(event.id)
            .then((o) => { if (!cancelled) setTeaser(teaserFromOffer(o, config?.currency)); })
            .catch((err) => {
                if (cancelled) return;
                setTeaser(err?.response?.status === 404 ? { kind: 'not-open' } : { kind: 'closed' });
            });
        return () => { cancelled = true; };
    }, [event, preview, config?.currency]);

    return (
        <ShowcaseView
            state={state}
            apiBase={API_BASE_URL}
            adminUrl={ADMIN_BASE_URL}
            siteName={siteName()}
            teaser={teaser}
            onRetry={reload}
        />
    );
}

export default Home;
