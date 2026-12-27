// /accesso-google: ultimo passo di "Accedi con Google" (backend accesso_social).
// Il backend arriva qui con un codice monouso nel fragment (#codice=…), che non passa dai
// server né dai log; lo togliamo subito dall'URL e lo scambiamo con i token del sito.
// Poi si va dove si va dopo ogni accesso: staff al pannello, clienti al profilo o alla
// pagina da cui erano partiti.

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api';
import { ACCESS_TOKEN, REFRESH_TOKEN } from '../constants';
import AuthShell from '../components/form/AuthShell';
import { afterLoginTarget, STAFF_PANEL_URL } from '../auth/redirect';
import { registraPushNativa } from '@shared/elefixApp/push';

export function codiceDalFragment(hash: string): string | null {
    const q = new URLSearchParams(hash.replace(/^#/, ''));
    const c = q.get('codice');
    return c && c.length <= 200 ? c : null;
}

type Stato = { kind: 'attesa' } | { kind: 'errore'; testo: string } | { kind: 'password'; vai: () => void };

export default function AccessoGoogle() {
    const navigate = useNavigate();
    const [stato, setStato] = useState<Stato>({ kind: 'attesa' });
    const partito = useRef(false);

    useEffect(() => {
        if (partito.current) return; // StrictMode: il codice vale una volta sola
        partito.current = true;
        const codice = codiceDalFragment(window.location.hash);
        window.history.replaceState(null, '', window.location.pathname);
        if (!codice) {
            setStato({ kind: 'errore', testo: 'Il collegamento con Google non è completo: riprova.' });
            return;
        }
        (async () => {
            try {
                const pr = localStorage.getItem('affiliate_code');
                const scadenza = Number(localStorage.getItem('affiliate_expiry') || 0);
                const res = await api.post('/api/v1/auth/social/exchange/', {
                    codice, ...(pr && scadenza > Date.now() ? { affiliated_to_code: pr } : {}),
                });
                localStorage.setItem(ACCESS_TOKEN, res.data.access);
                localStorage.setItem(REFRESH_TOKEN, res.data.refresh);
                if (res.data.nuovo) {
                    localStorage.removeItem('affiliate_code');
                    localStorage.removeItem('affiliate_expiry');
                }
                void registraPushNativa();
                const profilo = await api.get('/api/user/profile/');
                const next: string = res.data.next || '/';
                const vai = () => {
                    if (next.startsWith(STAFF_PANEL_URL) || next.startsWith('/gestione')) {
                        window.location.assign(next);
                        return;
                    }
                    const target = afterLoginTarget(profilo.data, next);
                    if (target.kind === 'external') window.location.assign(target.url);
                    else navigate(target.path, { replace: true });
                };
                if (res.data.password_annullata) setStato({ kind: 'password', vai });
                else vai();
            } catch {
                setStato({ kind: 'errore', testo: 'Accesso con Google scaduto o non valido: riprova.' });
            }
        })();
    }, [navigate]);

    if (stato.kind === 'password') {
        return (
            <AuthShell title="Sei dentro con Google" lead="Il tuo account ora si apre anche con Google.">
                <div className="acc-stack">
                    <div className="acc-note acc-note--warn" role="status">
                        Per sicurezza la password che c'era su questo account non vale più: nessuno aveva mai
                        confermato questa email. Se vuoi entrare anche con una password, creane una nuova
                        da «Password dimenticata?».
                    </div>
                    <button type="button" className="acc-btn acc-btn--block" onClick={stato.vai}>Continua</button>
                </div>
            </AuthShell>
        );
    }
    if (stato.kind === 'errore') {
        return (
            <AuthShell title="Accesso non riuscito" lead={stato.testo}>
                <Link className="acc-btn acc-btn--block" to="/login">Torna all'accesso</Link>
            </AuthShell>
        );
    }
    return (
        <AuthShell title="Accesso in corso" lead="Un attimo: stiamo aprendo il tuo account.">
            <p className="acc-muted" role="status" aria-busy="true">Accesso con Google…</p>
        </AuthShell>
    );
}
