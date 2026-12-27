// Rotta da aggiungere in client/src/App.tsx (pubblica: da sloggato chiede di accedere e poi torna qui):
//   const InvitoPage = lazy(() => import('./amici/InvitoPage'));
//   <Route path="/amici/invito/:codice" element={<Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}><InvitoPage /></Suspense>} />
//
// Il link d'invito personale: "Lanterna Viola ti invita tra gli amici". Da loggato si diventa amici con
// un clic (il link è già il consenso di chi l'ha mandato); senza nickname si sceglie prima quello.

import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '@shared/apiClient';
import { ACCESS_TOKEN } from '../constants';
import { messaggioErrore, salvaNickname, type ClientGiochi } from '../giochi/api';
import { useTemaEvento } from '../giochi/tema';
import Avatar from './Avatar';
import { SceltaNickname } from './AmiciView';
import { leggiInvito, linkInvito, messaggio, usaInvito, type ClientAmici, type Invito } from './api';
import '../account.css';
import './amici.css';

export const HREF_AMICI = '/profile?sezione=amici';

export type StatoInvito =
    | { kind: 'loading' }
    | { kind: 'non_valido' }
    | { kind: 'error' }
    | { kind: 'ready'; invito: Invito; loggato: boolean; fatto: 'amici' | 'gia_amici' | null; errore: string | null; invio: boolean };

export interface InvitoViewProps {
    codice: string;
    stato: StatoInvito;
    onAccetta?: () => void;
    onNickname?: (nickname: string) => Promise<string | null>;
    onRiprova?: () => void;
}

export function InvitoView({ codice, stato, onAccetta, onNickname, onRiprova }: InvitoViewProps) {
    const ritorno = encodeURIComponent(`/amici/invito/${codice}`);
    let corpo;
    if (stato.kind === 'loading') corpo = <p className="acc-muted" role="status">Apro l'invito…</p>;
    else if (stato.kind === 'non_valido') {
        corpo = (
            <>
                <h1 className="acc-h1">Questo invito non funziona più</h1>
                <p className="acc-muted">Forse chi te l'ha mandato ha creato un link nuovo. Chiedigli quello aggiornato, oppure cercalo per nickname.</p>
                <div className="acc-actions"><Link className="acc-btn" to={HREF_AMICI}>Vai ai tuoi amici</Link></div>
            </>
        );
    } else if (stato.kind === 'error') {
        corpo = (
            <>
                <h1 className="acc-h1">L'invito non si è aperto</h1>
                <p className="acc-muted">Controlla la connessione e riprova.</p>
                {onRiprova && <div className="acc-actions"><button type="button" className="acc-btn" onClick={onRiprova}>Riprova</button></div>}
            </>
        );
    } else {
        const { invito, loggato, fatto, errore, invio } = stato;
        const chi = invito.persona.nickname;
        const amici = fatto !== null || invito.relazione === 'amico';
        const testa = (
            <div className="ami-invito__chi">
                <Avatar p={invito.persona} grande />
                <h1 className="acc-h1">
                    {invito.relazione === 'tu' ? 'Il tuo link d\'invito' : amici ? `Tu e ${chi} siete amici` : `${chi} ti invita tra gli amici`}
                </h1>
            </div>
        );
        if (!loggato) {
            corpo = (
                <>
                    {testa}
                    <p className="acc-lead">Accedi o crea un account per accettare: poi potrete sfidarvi nelle classifiche dei giochi.</p>
                    <div className="acc-actions">
                        <Link className="acc-btn" to={`/login?redirect=${ritorno}`}>Accedi</Link>
                        <Link className="acc-btn acc-btn--ghost" to={`/register?redirect=${ritorno}`}>Crea un account</Link>
                    </div>
                </>
            );
        } else if (invito.relazione === 'tu') {
            corpo = (
                <>
                    {testa}
                    <p className="acc-lead">Mandalo ai tuoi amici: chi lo apre diventa tuo amico con un clic.</p>
                    <p className="acc-pr-link ami-link">{linkInvito(codice)}</p>
                    <div className="acc-actions"><Link className="acc-btn" to={HREF_AMICI}>Vai ai tuoi amici</Link></div>
                </>
            );
        } else if (amici) {
            corpo = (
                <>
                    {testa}
                    <p className="acc-lead">{fatto === 'amici' ? 'Fatto. ' : ''}Nella classifica degli amici dei giochi vedete i punteggi l'uno dell'altro.</p>
                    <div className="acc-actions">
                        <Link className="acc-btn" to="/giochi">Vai ai giochi</Link>
                        <Link className="acc-btn acc-btn--ghost" to={HREF_AMICI}>Vai ai tuoi amici</Link>
                    </div>
                </>
            );
        } else if (!invito.nickname_mio) {
            corpo = (
                <>
                    {testa}
                    <SceltaNickname onNickname={onNickname} />
                </>
            );
        } else {
            corpo = (
                <>
                    {testa}
                    <p className="acc-lead">
                        {invito.relazione === 'ricevuta' ? `${chi} ti ha già mandato una richiesta.` : 'Diventate amici con un clic.'}{' '}
                        Vedrete l'uno il nickname e i punteggi dell'altro.
                    </p>
                    {errore && <p className="acc-note acc-note--error" role="alert">{errore}</p>}
                    <div className="acc-actions">
                        <button type="button" className="acc-btn" onClick={onAccetta} disabled={invio}>
                            {invio ? 'Un attimo…' : `Aggiungi ${chi} agli amici`}
                        </button>
                        <Link className="acc-btn acc-btn--ghost" to="/giochi">Non ora</Link>
                    </div>
                </>
            );
        }
    }
    return (
        <div className="acc ami-invito">
            <div className="ami-invito__box">{corpo}</div>
        </div>
    );
}

export default function InvitoPage({ client = api as unknown as ClientAmici }: { client?: ClientAmici }) {
    const { codice = '' } = useParams();
    const [stato, setStato] = useState<StatoInvito>({ kind: 'loading' });
    useTemaEvento('Invito tra gli amici');

    const carica = useCallback(() => {
        setStato({ kind: 'loading' });
        const loggato = !!localStorage.getItem(ACCESS_TOKEN);
        leggiInvito(client, codice)
            .then((invito) => setStato({ kind: 'ready', invito, loggato: loggato && invito.relazione !== null, fatto: null, errore: null, invio: false }))
            .catch((e) => setStato({ kind: (e as { response?: { status?: number } })?.response?.status === 404 ? 'non_valido' : 'error' }));
    }, [client, codice]);
    useEffect(() => { carica(); }, [carica]);

    const onAccetta = () => {
        setStato((s) => (s.kind === 'ready' ? { ...s, invio: true, errore: null } : s));
        usaInvito(client, codice)
            .then((r) => setStato((s) => (s.kind === 'ready' ? { ...s, invio: false, fatto: r.esito } : s)))
            .catch((e) => setStato((s) => (s.kind === 'ready' ? { ...s, invio: false, errore: messaggio(e) } : s)));
    };

    const onNickname = async (nickname: string) => {
        try {
            await salvaNickname(client as unknown as ClientGiochi, nickname);
            setStato((s) => (s.kind === 'ready' ? { ...s, invito: { ...s.invito, nickname_mio: true } } : s));
            return null;
        } catch (e) {
            return messaggioErrore(e);
        }
    };

    return <InvitoView codice={codice} stato={stato} onAccetta={onAccetta} onNickname={onNickname} onRiprova={carica} />;
}
