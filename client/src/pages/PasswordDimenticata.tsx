import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import api from '../api';
import Field from '../components/form/Field';
import AuthShell from '../components/form/AuthShell';
import { API, readLinkError } from '../auth/accountLink';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Stessa risposta che l'email abbia un account o no: non si dice mai quale dei due.
export const SENT_TEXT = 'Se l\'email è di un account, tra poco ti arriva un link per scegliere una nuova password. Controlla anche nello spam.';

interface ViewProps {
    email: string;
    sent: boolean;
    minutes?: number;
    emailError?: string;
    error?: string;
    loading?: boolean;
    onEmail?: (v: string) => void;
    onSubmit?: (e: React.FormEvent) => void;
    onAgain?: () => void;
}

export function PasswordDimenticataView({ email, sent, minutes = 60, emailError, error, loading = false, onEmail, onSubmit, onAgain }: ViewProps) {
    if (sent) {
        const durata = minutes % 60 ? `${minutes} minuti` : minutes === 60 ? 'un\'ora' : `${minutes / 60} ore`;
        return (
            <AuthShell title="Controlla la posta" lead={SENT_TEXT}>
                <div className="acc-stack">
                    <p className="acc-muted">Il link vale {durata} e una volta sola. Non arriva? Controlla di aver scritto bene l'email.</p>
                    <button type="button" className="acc-btn acc-btn--ghost acc-btn--block" onClick={onAgain}>Usa un'altra email</button>
                    <p className="acc-auth__after"><Link className="acc-link" to="/login">Torna ad Accedi</Link></p>
                </div>
            </AuthShell>
        );
    }
    return (
        <AuthShell title="Password dimenticata?" lead="Scrivi l'email del tuo account: ti mandiamo un link per sceglierne una nuova.">
            <form onSubmit={onSubmit} noValidate className="acc-stack">
                {error && <div className="acc-note acc-note--error" role="alert">{error}</div>}
                <Field label="Email" type="email" autoComplete="email" inputMode="email" autoFocus
                    value={email} onChange={(e) => onEmail?.(e.target.value)} error={emailError} />
                <button type="submit" className="acc-btn acc-btn--block" disabled={loading}>
                    {loading ? 'Invio in corso...' : 'Mandami il link'}
                </button>
                <p className="acc-auth__after"><Link className="acc-link" to="/login">Torna ad Accedi</Link></p>
            </form>
        </AuthShell>
    );
}

/** /password-dimenticata: chiede il link per la nuova password. */
export default function PasswordDimenticata() {
    const location = useLocation();
    // dalla pagina di accesso arriva l'email già scritta (nello stato, non nell'URL)
    const initial = (location.state as { email?: string } | null)?.email ?? '';
    const [email, setEmail] = useState(initial);
    const [sent, setSent] = useState(false);
    const [minutes, setMinutes] = useState(60);
    const [emailError, setEmailError] = useState<string>();
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        const value = email.trim();
        if (!value) { setEmailError('Scrivi la tua email.'); return; }
        if (!EMAIL_RE.test(value)) { setEmailError('Controlla l\'email: manca qualcosa.'); return; }
        setEmailError(undefined);
        setLoading(true);
        try {
            const res = await api.post(API.resetRequest, { email: value });
            if (typeof res.data?.minutes === 'number') setMinutes(res.data.minutes);
            setSent(true);
        } catch (err) {
            const res = (err as { response?: { status?: number; data?: { email?: unknown } } }).response;
            if (res?.status === 400 && res.data?.email) {
                setEmailError(Array.isArray(res.data.email) ? res.data.email.join(' ') : String(res.data.email));
            } else {
                const r = readLinkError(err);
                setError(r.kind === 'message' ? r.message : 'Qualcosa non è andato: riprova.');
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <PasswordDimenticataView email={email} sent={sent} minutes={minutes} emailError={emailError} error={error}
            loading={loading} onEmail={setEmail} onSubmit={handleSubmit} onAgain={() => { setSent(false); setEmail(''); }} />
    );
}
