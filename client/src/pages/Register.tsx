import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api';
import { ACCESS_TOKEN, REFRESH_TOKEN } from '../constants';
import Field from '../components/form/Field';
import AuthShell from '../components/form/AuthShell';
import GoogleButton from '../components/form/GoogleButton';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type Errors = { email?: string; password?: string; password2?: string };

const asText = (v: unknown) => (Array.isArray(v) ? v.join(' ') : typeof v === 'string' ? v : '');

function Register() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const redirectTo = searchParams.get('redirect') || '/';
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [password2, setPassword2] = useState('');
    const [error, setError] = useState('');
    const [fieldErrors, setFieldErrors] = useState<Errors>({});
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const fe: Errors = {};
        if (!email.trim()) fe.email = 'Scrivi la tua email.';
        else if (!EMAIL_RE.test(email.trim())) fe.email = 'Controlla l\'email: manca qualcosa.';
        if (!password) fe.password = 'Scegli una password.';
        if (password && password !== password2) fe.password2 = 'Le password non coincidono.';
        setFieldErrors(fe);
        setError('');
        if (fe.email || fe.password || fe.password2) return;

        setLoading(true);
        try {
            const affiliate_code = localStorage.getItem('affiliate_code');
            const affiliate_expiry = localStorage.getItem('affiliate_expiry');
            const payload: any = { email, password };

            if (affiliate_code && affiliate_expiry && parseInt(affiliate_expiry) > Date.now()) {
                payload.affiliated_to_code = affiliate_code;
            }

            const res = await api.post('/api/user/register/', payload);

            localStorage.removeItem('affiliate_code');
            localStorage.removeItem('affiliate_expiry');

            // Auto-login: save JWT tokens
            localStorage.setItem(ACCESS_TOKEN, res.data.access);
            localStorage.setItem(REFRESH_TOKEN, res.data.refresh);
            // Navigate to onboarding for first-time users
            navigate(`/onboarding${redirectTo !== '/' ? `?redirect=${encodeURIComponent(redirectTo)}` : ''}`);
        } catch (err: any) {
            const data = err.response?.data;
            if (data && typeof data === 'object') {
                // errori del server sotto il campo giusto, il resto in alto
                const { email: em, password: pw, ...others } = data as Record<string, unknown>;
                setFieldErrors({ email: asText(em) || undefined, password: asText(pw) || undefined });
                const rest = Object.values(others).flat().join(' ');
                setError(rest || (!em && !pw ? 'Errore durante la registrazione.' : ''));
            } else {
                setError('Errore durante la registrazione.');
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <AuthShell mode="register" redirectTo={redirectTo} title="Crea un account"
            lead="Ti servono solo email e password. Il resto, se vuoi, dopo.">
            <form onSubmit={handleSubmit} noValidate className="acc-stack">
                {error && <div className="acc-note acc-note--error" role="alert">{error}</div>}
                <Field label="Email" type="email" autoComplete="email" inputMode="email" autoFocus
                    value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} />
                <Field label="Password" type="password" autoComplete="new-password"
                    value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} />
                <Field label="Ripeti la password" type="password" autoComplete="new-password"
                    value={password2} onChange={(e) => setPassword2(e.target.value)} error={fieldErrors.password2} />
                <button type="submit" className="acc-btn acc-btn--block" disabled={loading}>
                    {loading ? 'Creazione in corso...' : 'Crea l\'account'}
                </button>
            </form>
            <div className="acc-stack" style={{ marginTop: 'var(--s-4)' }}>
                <GoogleButton next={redirectTo} testo="Continua con Google" />
            </div>
        </AuthShell>
    );
}

export default Register;
