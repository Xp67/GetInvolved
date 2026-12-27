// /giochi: obiettivo di comunità, giochi giocabili e in arrivo, classifiche (con la propria posizione se si è
// fatto l'accesso) e premi. Dati da backend/giochi (api.ts), colori dall'evento in vetrina (--v-*).
// La rotta e la voce di menu stanno in App.tsx e Navbar (lazy import di questo file).

import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '@shared/env';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';
import { fetchShowcase } from '../vetrina/api';
import { applyTheme, loadHeadingFont, themeToCssVars, type ShowcaseTheme } from '../vetrina/theme';
import { caricaGiochi, leggiClassifica, messaggioErrore, salvaNickname, type ClientGiochi, type Periodo } from './api';
import GiochiView, { type StatoGiochi } from './GiochiView';
import './giochi.css';

const RITORNO = encodeURIComponent('/giochi');

export default function GiochiPage({ client = api as unknown as ClientGiochi }: { client?: ClientGiochi }) {
    const [stato, setStato] = useState<StatoGiochi>({ kind: 'loading' });
    const [periodi, setPeriodi] = useState<Record<string, Periodo>>({});
    const [tema, setTema] = useState<ShowcaseTheme | null>(null);

    const carica = useCallback(() => {
        let annullato = false;
        setStato({ kind: 'loading' });
        caricaGiochi(client, !!localStorage.getItem(ACCESS_TOKEN))
            .then((dati) => { if (!annullato) setStato({ kind: 'ready', dati }); })
            .catch(() => { if (!annullato) setStato({ kind: 'error' }); });
        return () => { annullato = true; };
    }, [client]);

    useEffect(() => carica(), [carica]);

    useEffect(() => {
        document.title = 'Giochi';
        let annullato = false;
        fetchShowcase(null)
            .then((v) => {
                if (annullato || !v.event || !v.theme) return;
                loadHeadingFont(v.theme.heading_font).catch(() => undefined);
                setTema(v.theme);
            })
            .catch(() => undefined);
        return () => { annullato = true; };
    }, []);

    // I colori dell'evento su tutta la pagina, barra di navigazione compresa (come la home).
    useEffect(() => {
        if (!tema) return undefined;
        const root = document.documentElement;
        applyTheme(root, tema, API_BASE_URL);
        return () => { for (const name of Object.keys(themeToCssVars(tema))) root.style.removeProperty(name); };
    }, [tema]);

    const onPeriodo = useCallback((slug: string, periodo: Periodo) => {
        setPeriodi((p) => ({ ...p, [slug]: periodo }));
        leggiClassifica(client, slug, periodo)
            .catch(() => null)
            .then((classifica) => setStato((s) => s.kind !== 'ready' ? s : {
                kind: 'ready',
                dati: { ...s.dati, giochi: s.dati.giochi.map((g) => (g.slug === slug ? { ...g, classifica } : g)) },
            }));
    }, [client]);

    const onNickname = useCallback(async (nickname: string) => {
        try {
            const salvato = await salvaNickname(client, nickname);
            setStato((s) => (s.kind === 'ready' ? { kind: 'ready', dati: { ...s.dati, nickname: salvato } } : s));
            return null;
        } catch (e) {
            return messaggioErrore(e);
        }
    }, [client]);

    return (
        <div className="gch">
            <GiochiView stato={stato} loginHref={`/login?redirect=${RITORNO}`} registerHref={`/register?redirect=${RITORNO}`}
                periodi={periodi} onPeriodo={onPeriodo} onNickname={onNickname} onRiprova={carica} />
        </div>
    );
}
