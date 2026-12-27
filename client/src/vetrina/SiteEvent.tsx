// L'evento in vetrina, caricato una volta per tutto il sito (GET /api/vetrina/):
// lo usano la barra del menu (nome e colori), Evento (/) e Biglietti (/biglietti).
// `?anteprima=<id>` su qualsiasi pagina: un admin vede l'evento e il tema scelti.
// Il tema dell'evento va sulla radice del documento (--v-*), così ogni pagina
// del sito (anche profilo e accesso, vedi account.css) ne prende i colori.
// Al primo render i dati sono quelli scritti dal server nella pagina
// (iniziale.ts): niente "Caricamento…"; la richiesta parte lo stesso in
// background e aggiorna la pagina solo se qualcosa è cambiato.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { API_BASE_URL } from '@shared/env';
import { ACCESS_TOKEN } from '../constants';
import { fetchShowcase } from './api';
import { initialShowcase, removeServerTheme, sameShowcase } from './iniziale';
import type { ShowcaseState } from './ShowcaseView';
import { applyTheme, loadThemeFonts, readPreviewId, themeToCssVars } from './theme';

interface SiteEventValue {
    state: ShowcaseState;
    previewId: string | null;
    reload: () => void;
}

const SiteEventContext = createContext<SiteEventValue>({ state: { kind: 'loading' }, previewId: null, reload: () => undefined });

export function SiteEventProvider({ children }: { children: ReactNode }) {
    const location = useLocation();
    const previewId = readPreviewId(location.search);
    const [state, setState] = useState<ShowcaseState>(() => {
        const initial = initialShowcase(location.search);
        return initial ? { kind: 'ready', data: initial } : { kind: 'loading' };
    });
    // Ci sono ancora i dati della pagina: la prima richiesta va in background.
    const fromPage = useRef(state.kind === 'ready');
    const [tick, setTick] = useState(0);

    useEffect(() => {
        let cancelled = false;
        if (previewId) fromPage.current = false;
        const background = fromPage.current;
        if (!background) setState({ kind: 'loading' });
        fetchShowcase(previewId)
            .then((data) => {
                if (cancelled) return;
                fromPage.current = false;
                loadThemeFonts(data.theme, API_BASE_URL).catch(() => undefined);
                setState((prev) => (prev.kind === 'ready' && sameShowcase(prev.data, data) ? prev : { kind: 'ready', data }));
            })
            .catch((err) => {
                if (cancelled) return;
                // in background un errore non toglie la pagina: restano i dati del server
                if (background) { fromPage.current = false; return; }
                const status = err?.response?.status;
                if (previewId && (status === 401 || status === 403)) {
                    const back = `${location.pathname}?anteprima=${previewId}`;
                    setState({
                        kind: 'preview-denied',
                        loggedIn: !!localStorage.getItem(ACCESS_TOKEN),
                        loginHref: `/login?redirect=${encodeURIComponent(back)}`,
                    });
                } else {
                    setState({ kind: 'error' });
                }
            });
        return () => { cancelled = true; };
        // il percorso serve solo per il ritorno dopo il login: non ricaricare a ogni pagina
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewId, tick]);

    const event = state.kind === 'ready' ? state.data.event : null;
    const theme = event && state.kind === 'ready' ? state.data.theme : null;

    useEffect(() => {
        if (!theme) return undefined;
        const root = document.documentElement;
        applyTheme(root, theme, API_BASE_URL);
        return () => { for (const name of Object.keys(themeToCssVars(theme))) root.style.removeProperty(name); };
    }, [theme]);

    // Da qui il tema lo mette il sito (effetto sopra): via lo stile del server,
    // anche se l'evento non c'è più o se è un'anteprima.
    useEffect(() => {
        if (state.kind !== 'loading') removeServerTheme();
    }, [state.kind]);

    const reload = useCallback(() => setTick((t) => t + 1), []);

    return (
        <SiteEventContext.Provider value={{ state, previewId, reload }}>
            {children}
        </SiteEventContext.Provider>
    );
}

export function useSiteEvent(): SiteEventValue {
    return useContext(SiteEventContext);
}

/** Nome del sito: il server lo scrive in og:site_name (backend/spa.py). */
export function siteName(): string | undefined {
    if (typeof document === 'undefined') return undefined;
    return document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content || undefined;
}
