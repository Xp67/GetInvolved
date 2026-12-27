import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api';
import Field from '../components/form/Field';
import { cleanRedirect } from '../auth/redirect';
import '../account.css';

interface OnboardingProps {
    embedded?: boolean;
    onComplete?: () => void;
}

/** Primo accesso: una sola domanda, facoltativa (come ti chiami). Poi si torna dove si era. */
function Onboarding({ embedded = false, onComplete }: OnboardingProps = {}) {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const redirectTo = cleanRedirect(searchParams.get('redirect')) ?? '/profile';
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState(false);

    const finish = async (save: boolean) => {
        setLoading(true);
        setError('');
        try {
            await api.patch('/api/user/onboarding/', {
                first_name: (save && firstName.trim()) || undefined,
                last_name: (save && lastName.trim()) || undefined,
                music_preferences: [],
            });
            if (embedded) {
                setDone(true);
                onComplete?.();
            } else {
                navigate(redirectTo);
            }
        } catch {
            setError('Non sono riuscito a salvare. Riprova.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className={`acc acc-onb${embedded ? ' acc-onb--embedded' : ''}`}>
            <div className="acc-onb__box">
                {done ? (
                    <div className="acc-panel" role="status">
                        <h2 className="acc-h2">Fatto</h2>
                        <p className="acc-lead">Il profilo è pronto.</p>
                    </div>
                ) : (
                    <form className="acc-stack" noValidate onSubmit={(e) => { e.preventDefault(); finish(true); }}>
                        <h1 className="acc-h1">Come ti chiami?</h1>
                        <p className="acc-lead">
                            Lo usiamo per compilare in automatico il nome sui tuoi biglietti. Puoi saltare: lo scrivi al momento dell'acquisto.
                        </p>
                        {error && <div className="acc-note acc-note--error" role="alert">{error}</div>}
                        <div className="acc-grid-2">
                            <Field label="Nome" autoComplete="given-name" autoFocus value={firstName}
                                onChange={(e) => setFirstName(e.target.value)} />
                            <Field label="Cognome" autoComplete="family-name" value={lastName}
                                onChange={(e) => setLastName(e.target.value)} />
                        </div>
                        <div className="acc-actions">
                            <button type="submit" className="acc-btn" disabled={loading || (!firstName.trim() && !lastName.trim())}>
                                {loading ? 'Salvataggio...' : 'Salva e continua'}
                            </button>
                            <button type="button" className="acc-btn acc-btn--text" disabled={loading} onClick={() => finish(false)}>
                                Salta
                            </button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
}

export default Onboarding;
