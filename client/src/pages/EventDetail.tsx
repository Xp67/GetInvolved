// /event/:id: resta per i link diretti (email, vecchi link dei PR). Stessa
// pagina della vetrina, con i dati pubblici dell'evento al posto del tema.

import { API_BASE_URL } from '@shared/env';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';
import TicketCard from '../components/TicketCard';
import TicketPurchase from '../components/biglietteria/TicketPurchase';
import { formatCents } from '../biglietteria/format';
import { isBuyable } from '../biglietteria/selection';
import type { Offer } from '../biglietteria/types';
import EventMuiTheme from '../vetrina/EventMuiTheme';
import ShowcaseView, { type ShowcaseState } from '../vetrina/ShowcaseView';
import { DEFAULT_THEME, isHexColor, type ShowcaseTheme } from '../vetrina/theme';
import type { ShowcaseEvent } from '../vetrina/api';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Tema della pagina dai campi pubblici dell'evento (colore, copertina, locandina). */
function themeFromEvent(event: any): ShowcaseTheme {
    const color = typeof event?.background_color === 'string' ? event.background_color.toUpperCase() : '';
    const useColor = isHexColor(color) && color !== '#FFFFFF';
    return {
        ...DEFAULT_THEME,
        primary_color: useColor ? color : DEFAULT_THEME.primary_color,
        hero_image: event?.hero_image || null,
        poster_image: event?.poster_image || null,
        logo: event?.organizer_logo || null,
    };
}

function EventDetail() {
    const { id } = useParams();
    const [event, setEvent] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [myTickets, setMyTickets] = useState<any[]>([]);
    const [priceFrom, setPriceFrom] = useState<string | undefined>();
    const isLoggedIn = !!localStorage.getItem(ACCESS_TOKEN);

    useEffect(() => {
        const fetchEvent = async () => {
            try {
                try {
                    const res = await api.get(`/api/event/public/${id}/`);
                    setEvent(res.data);
                } catch {
                    const res = await api.get(`/api/event/${id}/`);
                    setEvent(res.data);
                }
            } catch {
                setEvent(null);
            } finally {
                setLoading(false);
            }
        };

        const fetchMyTickets = async () => {
            if (!isLoggedIn) return;
            try {
                const res = await api.get('/api/tickets/my/');
                setMyTickets(res.data);
            } catch (err) {
                console.error('Errore nel caricamento dei biglietti', err);
            }
        };

        fetchEvent();
        fetchMyTickets();
    }, [id, isLoggedIn]);

    useEffect(() => {
        if (event?.title) document.title = event.title;
    }, [event?.title]);

    const theme = useMemo(() => (event ? themeFromEvent(event) : null), [event]);

    const onOffer = useCallback((o: Offer) => {
        const prices = o.categories.filter(isBuyable).map((c) => c.price_cents);
        setPriceFrom(o.sales_open && prices.length ? formatCents(Math.min(...prices)) : undefined);
    }, []);

    const state: ShowcaseState = loading
        ? { kind: 'loading' }
        : !event
            ? { kind: 'error' }
            : {
                kind: 'ready',
                data: {
                    event: { status: 'PUBLISHED', ...event, id: Number(id) } as ShowcaseEvent,
                    theme,
                    preview: false,
                },
            };

    const mine = Array.isArray(myTickets) ? myTickets.filter((t: any) => t.event_id === parseInt(id || '0')) : [];

    return (
        <ShowcaseView
            state={state}
            apiBase={API_BASE_URL}
            priceFrom={priceFrom}
            purchase={(
                <EventMuiTheme theme={theme}>
                    <TicketPurchase key={id} eventId={Number(id)} onOffer={onOffer} />
                </EventMuiTheme>
            )}
            extra={isLoggedIn && mine.length > 0 ? (
                <section className="vetrina-miei" aria-labelledby="vetrina-miei-titolo">
                    <h2 id="vetrina-miei-titolo" className="vetrina-sottotitolo">I tuoi biglietti</h2>
                    <EventMuiTheme theme={theme}>
                        <div className="vetrina-miei-lista">
                            {mine.map((ticket: any) => <TicketCard key={ticket.id} ticket={ticket} compact={true} />)}
                        </div>
                    </EventMuiTheme>
                </section>
            ) : undefined}
        />
    );
}

export default EventDetail;
