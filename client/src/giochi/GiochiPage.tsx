// /giochi: obiettivo di comunità, giochi giocabili e in arrivo, classifiche (con la propria posizione se si è
// fatto l'accesso) e premi. Dati da backend/giochi (api.ts), colori dall'evento in vetrina (--v-*).
// La rotta e la voce di menu stanno in App.tsx e Navbar (lazy import di questo file).
// Ogni classifica ha le schede Generale e Amici e porta alla classifica completa (ClassificaPage.tsx).

import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';
import { caricaGiochi, leggiClassifica, messaggioErrore, salvaNickname, type Ambito, type Classifica, type ClientGiochi } from './api';
import GiochiView, { type StatoGiochi } from './GiochiView';
import { useTemaEvento } from './tema';
import './giochi.css';

const RITORNO = encodeURIComponent('/giochi');

export default function GiochiPage({ client = api as unknown as ClientGiochi }: { client?: ClientGiochi }) {
    const [stato, setStato] = useState<StatoGiochi>({ kind: 'loading' });
    const [ambiti, setAmbiti] = useState<Record<string, Ambito>>({});
    const [amici, setAmici] = useState<Record<string, Classifica | null | undefined>>({});
    const chiesti = useRef(new Set<string>());
    useTemaEvento('Giochi');

    const carica = useCallback(() => {
        let annullato = false;
        setStato({ kind: 'loading' });
        caricaGiochi(client, !!localStorage.getItem(ACCESS_TOKEN))
            .then((dati) => { if (!annullato) setStato({ kind: 'ready', dati }); })
            .catch(() => { if (!annullato) setStato({ kind: 'error' }); });
        return () => { annullato = true; };
    }, [client]);

    useEffect(() => carica(), [carica]);

    // La classifica degli amici si carica la prima volta che si apre la scheda (solo con l'accesso).
    const onAmbito = useCallback((slug: string, ambito: Ambito) => {
        setAmbiti((p) => ({ ...p, [slug]: ambito }));
        if (ambito !== 'amici' || !localStorage.getItem(ACCESS_TOKEN)) return;
        if (chiesti.current.has(slug)) return;
        chiesti.current.add(slug);
        leggiClassifica(client, slug, { ambito: 'amici' })
            .catch(() => null)
            .then((c) => {
                if (!c) chiesti.current.delete(slug); // riprova alla prossima apertura della scheda
                setAmici((q) => ({ ...q, [slug]: c }));
            });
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
                ambiti={ambiti} amici={amici} onAmbito={onAmbito} onNickname={onNickname} onRiprova={carica} />
        </div>
    );
}
