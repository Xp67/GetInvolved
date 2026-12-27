import { useCallback, useEffect, useState } from 'react';
import api from '@shared/apiClient';
import AmiciView, { type StatoRicerca } from '../../amici/AmiciView';
import {
    accetta, annulla, cerca, linkInvito, manda, messaggio, rifiuta, rigenera, riepilogo, togli,
    type ClientAmici, type Riepilogo,
} from '../../amici/api';
import { messaggioErrore, salvaNickname, type ClientGiochi } from '../../giochi/api';

type Msg = { type: 'success' | 'error'; text: string };

interface AmiciProps {
    setMessage?: (m: Msg) => void;
    setOpenSnackbar?: (v: boolean) => void;
    client?: ClientAmici;
    [key: string]: unknown;
}

const RICERCA_VUOTA: StatoRicerca = { testo: '', risultati: null, cercando: false, errore: null };

/** "Amici" nel profilo: richieste, amici, ricerca per nickname e link d'invito (backend/amici, docs/AMICI.md). */
export default function Amici({ setMessage, setOpenSnackbar, client = api as unknown as ClientAmici }: AmiciProps) {
    const [stato, setStato] = useState<'loading' | 'error' | 'ready'>('loading');
    const [dati, setDati] = useState<Riepilogo | null>(null);
    const [ricerca, setRicerca] = useState<StatoRicerca>(RICERCA_VUOTA);
    const [occupato, setOccupato] = useState<string | null>(null);
    const [daTogliere, setDaTogliere] = useState<number | null>(null);
    const puoCondividere = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    const avvisa = useCallback((type: Msg['type'], text: string) => {
        setMessage?.({ type, text });
        setOpenSnackbar?.(true);
    }, [setMessage, setOpenSnackbar]);

    const carica = useCallback(() => {
        setStato('loading');
        riepilogo(client).then((d) => { setDati(d); setStato('ready'); }).catch(() => setStato('error'));
    }, [client]);
    useEffect(() => { carica(); }, [carica]);

    /** Un'azione che ritorna il riepilogo aggiornato. */
    const esegui = (chiave: string, azione: () => Promise<Riepilogo>, ok?: string) => {
        setOccupato(chiave);
        azione()
            .then((d) => { setDati(d); if (ok) avvisa('success', ok); })
            .catch((e) => avvisa('error', messaggio(e)))
            .finally(() => setOccupato(null));
    };

    const onCerca = (testo: string) => {
        if (!testo) return;
        setRicerca((r) => ({ ...r, cercando: true, errore: null }));
        cerca(client, testo)
            .then((risultati) => setRicerca((r) => ({ ...r, risultati, cercando: false })))
            .catch((e) => setRicerca((r) => ({ ...r, cercando: false, risultati: null, errore: messaggio(e, 'La ricerca non ha funzionato. Riprova tra poco.') })));
    };

    const onAggiungi = (nickname: string) => {
        setOccupato(`aggiungi-${nickname}`);
        manda(client, nickname)
            .then(async (r) => {
                avvisa('success', r.esito === 'accettata' ? `Ora tu e ${nickname} siete amici.` : `Richiesta mandata a ${nickname}.`);
                setRicerca((s) => ({
                    ...s,
                    risultati: s.risultati?.map((t) => (t.nickname === nickname ? { ...t, relazione: r.esito === 'accettata' ? 'amico' : 'inviata' } : t)) ?? null,
                }));
                setDati(await riepilogo(client));
            })
            .catch((e) => avvisa('error', messaggio(e)))
            .finally(() => setOccupato(null));
    };

    const link = dati?.invito ? linkInvito(dati.invito.codice) : null;
    const onCopia = () => {
        if (!link) return;
        navigator.clipboard?.writeText(link)
            .then(() => avvisa('success', 'Link copiato.'))
            .catch(() => avvisa('error', 'Non riesco a copiarlo: tieni premuto sul link per copiarlo a mano.'));
    };
    const onCondividi = () => {
        if (!link || !navigator.share) return;
        navigator.share({ title: 'Diventiamo amici', text: `Aggiungimi agli amici per sfidarmi nei giochi della festa: sono ${dati?.nickname}.`, url: link })
            .catch(() => undefined); // chiusa dall'utente
    };
    const onRigenera = () => {
        setOccupato('rigenera');
        rigenera(client)
            .then((codice) => { setDati((d) => (d ? { ...d, invito: { codice } } : d)); avvisa('success', 'Link nuovo pronto: quello di prima non funziona più.'); })
            .catch((e) => avvisa('error', messaggio(e)))
            .finally(() => setOccupato(null));
    };

    const onNickname = async (nickname: string) => {
        try {
            await salvaNickname(client as unknown as ClientGiochi, nickname);
            carica();
            return null;
        } catch (e) {
            return messaggioErrore(e);
        }
    };

    return (
        <AmiciView stato={stato} dati={dati} link={link} puoCondividere={puoCondividere} ricerca={ricerca}
            occupato={occupato} daTogliere={daTogliere}
            onNickname={onNickname}
            onAccetta={(id) => esegui(`accetta-${id}`, () => accetta(client, id), 'Richiesta accettata.')}
            onRifiuta={(id) => esegui(`rifiuta-${id}`, () => rifiuta(client, id))}
            onAnnulla={(id) => esegui(`annulla-${id}`, () => annulla(client, id), 'Richiesta annullata.')}
            onChiediTogli={setDaTogliere}
            onTogli={(id) => { esegui(`togli-${id}`, () => togli(client, id), 'Tolto dagli amici.'); setDaTogliere(null); }}
            onTesto={(testo) => setRicerca((r) => ({ ...r, testo }))}
            onCerca={onCerca} onAggiungi={onAggiungi}
            onCopia={onCopia} onCondividi={onCondividi} onRigenera={onRigenera} onRiprova={carica} />
    );
}
