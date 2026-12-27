import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../api';
import { ACCESS_TOKEN, REFRESH_TOKEN } from '../constants';
import Field from '../components/form/Field';
import AuthShell from '../components/form/AuthShell';
import { afterLoginTarget, STAFF_PANEL_URL } from '../auth/redirect';
import {
    API, PROBLEM_TITLE, checkPasswords, readLinkError, submitUrl, tokenFromSearch,
    type LinkPurpose, type LinkState, type PasswordErrors,
} from '../auth/accountLink';

const TEXT = {
    setup: {
        title: 'Imposta la password',
        lead: 'Sei il proprietario di questo sito: scegli la password con cui entrerai nel pannello.',
        submit: 'Imposta la password ed entra',
        busy: 'Accesso in corso...',
    },
    reset: {
        title: 'Scegli una nuova password',
        lead: 'Dopo averla salvata entri subito; sugli altri dispositivi dovrai accedere di nuovo.',
        submit: 'Salva la nuova password',
        busy: 'Salvataggio in corso...',
    },
} as const;

const HINT = 'Almeno 8 caratteri, non solo numeri e non una password troppo comune.';

interface ViewProps {
    purpose: LinkPurpose;
    state: LinkState;
    password?: string;
    password2?: string;
    errors?: PasswordErrors;
    error?: string;
    loading?: boolean;
    onPassword?: (v: string) => void;
    onPassword2?: (v: string) => void;
    onSubmit?: (e: React.FormEvent) => void;
    onRetry?: () => void;
}

/** Pagina senza stato: verifica del link, modulo, link non valido, errore di rete. */
export function LinkPasswordView({
    purpose, state, password = '', password2 = '', errors = {}, error = '', loading = false,
    onPassword, onPassword2, onSubmit, onRetry,
}: ViewProps) {
    const t = TEXT[purpose];

    if (state.kind === 'problem') {
        return (
            <AuthShell title={PROBLEM_TITLE[state.problem]} lead={state.detail}>
                <div className="acc-stack">
                    {purpose === 'reset' ? (
                        <Link className="acc-btn acc-btn--block" to="/password-dimenticata">Chiedi un nuovo link</Link>
                    ) : (
                        <p className="acc-muted">
                            Il link per il primo accesso lo manda ELEFIX: dal portale puoi farti rimandare l'invito.
                            Se hai già scelto una password, accedi.
                        </p>
                    )}
                    <p className="acc-auth__after"><Link className="acc-link" to="/login">Vai ad Accedi</Link></p>
                </div>
            </AuthShell>
        );
    }

    if (state.kind === 'error') {
        return (
            <AuthShell title={t.title} lead="Non riusciamo a controllare il link adesso.">
                <div className="acc-stack">
                    <div className="acc-note acc-note--error" role="alert">Connessione assente o sito non raggiungibile.</div>
                    <button type="button" className="acc-btn acc-btn--block" onClick={onRetry}>Riprova</button>
                </div>
            </AuthShell>
        );
    }

    if (state.kind === 'checking') {
        return (
            <AuthShell title={t.title} lead={t.lead}>
                <p className="acc-muted" aria-busy="true">Controllo del link…</p>
            </AuthShell>
        );
    }

    return (
        <AuthShell title={t.title} lead={t.lead}>
            <form onSubmit={onSubmit} noValidate className="acc-stack">
                {error && <div className="acc-note acc-note--error" role="alert">{error}</div>}
                {/* l'email serve ai gestori di password per salvare la coppia giusta */}
                <Field label="Email" type="email" autoComplete="username" value={state.email} readOnly disabled />
                <Field label="Nuova password" type="password" autoComplete="new-password" autoFocus
                    value={password} onChange={(e) => onPassword?.(e.target.value)}
                    error={errors.password} hint={HINT} />
                <Field label="Ripeti la password" type="password" autoComplete="new-password"
                    value={password2} onChange={(e) => onPassword2?.(e.target.value)} error={errors.password2} />
                <button type="submit" className="acc-btn acc-btn--block" disabled={loading}>
                    {loading ? t.busy : t.submit}
                </button>
            </form>
        </AuthShell>
    );
}

/** /setup-account?token= (primo accesso, ELEFIX) e /reimposta-password?token= (reset). */
export default function LinkPassword({ purpose }: { purpose: LinkPurpose }) {
    const location = useLocation();
    const navigate = useNavigate();
    const token = tokenFromSearch(location.search);
    const [state, setState] = useState<LinkState>({ kind: 'checking' });
    const [attempt, setAttempt] = useState(0);
    const [password, setPassword] = useState('');
    const [password2, setPassword2] = useState('');
    const [errors, setErrors] = useState<PasswordErrors>({});
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        let alive = true;
        if (!token) {
            setState({ kind: 'problem', problem: 'invalid', detail: 'Nel link manca una parte: aprilo di nuovo dall\'email.' });
            return;
        }
        setState({ kind: 'checking' });
        api.post(API.check, { token, purpose })
            .then((res: { data: { email?: unknown } }) => { if (alive) setState({ kind: 'form', email: String(res.data.email ?? '') }); })
            .catch((err: unknown) => {
                if (!alive) return;
                const r = readLinkError(err);
                setState(r.kind === 'problem' ? r : { kind: 'error' });
            });
        return () => { alive = false; };
    }, [token, purpose, attempt]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const fe = checkPasswords(password, password2);
        setErrors(fe);
        setError('');
        if (fe.password || fe.password2) return;
        setLoading(true);
        try {
            const res = await api.post(submitUrl(purpose), { token, password });
            localStorage.setItem(ACCESS_TOKEN, res.data.access);
            localStorage.setItem(REFRESH_TOKEN, res.data.refresh);
            if (purpose === 'setup') {
                window.location.assign(STAFF_PANEL_URL);
                return;
            }
            const profile = await api.get('/api/user/profile/');
            const target = afterLoginTarget(profile.data, null);
            if (target.kind === 'external') window.location.assign(target.url);
            else navigate(target.path, { replace: true });
        } catch (err) {
            const r = readLinkError(err);
            if (r.kind === 'problem') setState(r);
            else if (r.kind === 'password') setErrors({ password: r.message });
            else setError(r.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <LinkPasswordView purpose={purpose} state={state} password={password} password2={password2}
            errors={errors} error={error} loading={loading}
            onPassword={setPassword} onPassword2={setPassword2} onSubmit={handleSubmit}
            onRetry={() => setAttempt((n) => n + 1)} />
    );
}
