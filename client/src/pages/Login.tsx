import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api';
import { ACCESS_TOKEN, REFRESH_TOKEN } from '../constants';
import Field from '../components/form/Field';
import AuthShell from '../components/form/AuthShell';
import { afterLoginTarget } from '../auth/redirect';
import GoogleButton from '../components/form/GoogleButton';
import { registraPushNativa } from '@shared/elefixApp/push';
import { messaggioErroreGoogle } from '../auth/google';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Login() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const redirectTo = searchParams.get('redirect') || '/';
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState(() => messaggioErroreGoogle(searchParams.get('social_error')));
    const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const fe: typeof fieldErrors = {};
        if (!email.trim()) fe.email = 'Scrivi la tua email.';
        else if (!EMAIL_RE.test(email.trim())) fe.email = 'Controlla l\'email: manca qualcosa.';
        if (!password) fe.password = 'Scrivi la password.';
        setFieldErrors(fe);
        if (fe.email || fe.password) return;

        setLoading(true);
        setError('');
        try {
            const res = await api.post('/api/token/', { email, password });
            localStorage.setItem(ACCESS_TOKEN, res.data.access);
            localStorage.setItem(REFRESH_TOKEN, res.data.refresh);
            void registraPushNativa(); // solo dentro l'app Android

            // Un solo accesso: staff al pannello, clienti al profilo o alla pagina di provenienza.
            const profileRes = await api.get('/api/user/profile/');
            const target = afterLoginTarget(profileRes.data, searchParams.get('redirect'));
            if (target.kind === 'external') window.location.assign(target.url);
            else navigate(target.path);
        } catch {
            setError('Email o password non validi.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <AuthShell mode="login" redirectTo={redirectTo} title="Accedi"
            lead="Entra per vedere i tuoi biglietti e comprarne altri.">
            <form onSubmit={handleSubmit} noValidate className="acc-stack">
                {error && <div className="acc-note acc-note--error" role="alert">{error}</div>}
                <Field label="Email" type="email" autoComplete="email" inputMode="email" autoFocus
                    value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} />
                <Field label="Password" type="password" autoComplete="current-password"
                    value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} />
                {/* l'email già scritta passa nello stato della navigazione, non nell'URL */}
                <div className="acc-auth__forgot">
                    <Link className="acc-link" to="/password-dimenticata" state={{ email: email.trim() }}>Password dimenticata?</Link>
                </div>
                <button type="submit" className="acc-btn acc-btn--block" disabled={loading}>
                    {loading ? 'Accesso in corso...' : 'Accedi'}
                </button>
            </form>
            <div className="acc-stack" style={{ marginTop: 'var(--s-4)' }}>
                <GoogleButton next={searchParams.get('redirect') || searchParams.get('next') || '/'} />
            </div>
        </AuthShell>
    );
}

export default Login;
