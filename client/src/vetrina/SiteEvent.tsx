// L'evento in vetrina, caricato una volta per tutto il sito (GET /api/vetrina/):
// lo usano la barra del menu (nome e colori), Evento (/) e Biglietti (/biglietti).
// `?anteprima=<id>` su qualsiasi pagina: un admin vede l'evento e il tema scelti.
// Il tema dell'evento va sulla radice del documento (--v-*), così ogni pagina
// del sito (anche profilo e accesso, vedi account.css) ne prende i colori.

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { API_BASE_URL } from '@shared/env';
import { ACCESS_TOKEN } from '../constants';
import { fetchShowcase } from './api';
import type { ShowcaseState } from './ShowcaseView';
import { applyTheme, loadHeadingFont, readPreviewId, themeToCssVars } from './theme';

interface SiteEventValue {
    state: ShowcaseState;
    previewId: string | null;
    reload: () => void;
}

const SiteEventContext = createContext<SiteEventValue>({ state: { kind: 'loading' }, previewId: null, reload: () => undefined });

export function SiteEventProvider({ children }: { children: ReactNode }) {
    const location = useLocation();
    const previewId = readPreviewId(location.search);
    const [state, setState] = useState<ShowcaseState>({ kind: 'loading' });
    const [tick, setTick] = useState(0);

    useEffect(() => {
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
