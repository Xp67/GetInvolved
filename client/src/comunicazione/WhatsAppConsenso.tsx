// Consenso ai messaggi WhatsApp dell'evento (add-on WhatsApp Business di ELEFIX, §18).
// Compare solo se l'add-on è attivo: senza, conferma, promemoria e avvisi restano
// l'email dei biglietti e gli avvisi sul sito, e qui non si mostra niente.
// La casella del consenso parte vuota: il numero non basta.

import { useEffect, useState } from 'react';
import { sezioneVisibile, useAddons } from '../elefix/addons';
import { erroreWhatsApp, revocaWhatsApp, salvaWhatsApp, statoWhatsApp, type StatoWhatsApp } from './api';
import '../account.css';

interface Props {
    origine: 'ordine' | 'profilo';
    /** Numero già noto (dal profilo) da proporre. */
    numeroIniziale?: string;
}

export default function WhatsAppConsenso({ origine, numeroIniziale = '' }: Props) {
    const [stato, setStato] = useState<StatoWhatsApp | null>(null);
    const [numero, setNumero] = useState(numeroIniziale);
    const [consenso, setConsenso] = useState(false);
    const [errore, setErrore] = useState('');
    const [salvando, setSalvando] = useState(false);
    const [modifica, setModifica] = useState(false);
    // ui-flags ELEFIX (§20): il cliente può nascondere la sezione dal portale (fail-open)
    const { flags } = useAddons();

    useEffect(() => {
        let vivo = true;
        statoWhatsApp().then((s) => { if (vivo) setStato(s); }).catch(() => undefined);
        return () => { vivo = false; };
    }, []);

    if (!stato) return null;
    if (!stato.disponibile || !sezioneVisibile(flags, 'whatsapp')) {
        if (origine === 'profilo') {
            return (
                <p className="acc-muted" data-testid="whatsapp-non-attivo">
                    Conferme, promemoria e avvisi della festa arrivano per email e li trovi sul sito.
                </p>
            );
        }
        return null;
    }

    const salva = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!consenso) {
            setErrore('Spunta la casella per ricevere i messaggi su WhatsApp.');
            return;
        }
        setSalvando(true);
        setErrore('');
        try {
            setStato(await salvaWhatsApp(numero, origine));
            setModifica(false);
            setConsenso(false);
        } catch (err) {
            setErrore(erroreWhatsApp(err));
        } finally {
            setSalvando(false);
        }
    };

    const revoca = async () => {
        setSalvando(true);
        try {
            setStato(await revocaWhatsApp());
        } catch {
            setErrore('Non siamo riusciti a togliere il numero: riprova.');
        } finally {
            setSalvando(false);
        }
    };

    if (stato.attivo && !modifica) {
        return (
            <section className="acc-wa" aria-labelledby="wa-titolo" data-testid="whatsapp-attivo">
                <h2 id="wa-titolo" className="acc-h3">Aggiornamenti su WhatsApp</h2>
                <p className="acc-wa__testo">
                    Riceverai conferma, promemoria e avvisi della festa al {stato.numero}
                    {stato.numero_evento ? ` dal numero ${stato.numero_evento}` : ''}. Puoi rispondere STOP per smettere.
                </p>
                <div style={{ display: 'flex', gap: 'var(--s-3)', flexWrap: 'wrap' }}>
                    <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" onClick={() => { setModifica(true); setNumero(stato.numero); }}>Cambia numero</button>
                    <button type="button" className="acc-btn acc-btn--text acc-btn--small" onClick={revoca} disabled={salvando}>Non voglio più i messaggi</button>
                </div>
                {errore && <p className="acc-field__error" role="alert">{errore}</p>}
            </section>
        );
    }

    return (
        <section className="acc-wa" aria-labelledby="wa-titolo" data-testid="whatsapp-consenso">
            <h2 id="wa-titolo" className="acc-h3">Vuoi gli aggiornamenti su WhatsApp?</h2>
            <p className="acc-wa__testo">Conferma dei biglietti, promemoria il giorno prima e cambi d'orario o d'ingresso. Facoltativo: arrivano comunque per email e sul sito.</p>
            <form onSubmit={salva} noValidate className="acc-stack">
                <label className="acc-field">
                    <span className="acc-field__label">Numero di cellulare</span>
                    <input className="acc-field__input" type="tel" inputMode="tel" autoComplete="tel" placeholder="+39 333 123 4567"
                        value={numero} onChange={(e) => setNumero(e.target.value)} />
                </label>
                <label className="acc-check">
                    <input type="checkbox" checked={consenso} onChange={(e) => setConsenso(e.target.checked)} />
                    <span>{stato.testo_consenso}</span>
                </label>
                {errore && <p className="acc-field__error" role="alert">{errore}</p>}
                <button type="submit" className="acc-btn" disabled={salvando || !numero.trim()}>
                    {salvando ? 'Salvataggio…' : 'Ricevi su WhatsApp'}
                </button>
            </form>
        </section>
    );
}
