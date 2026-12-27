import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import '../../account.css';

interface Props {
    /** Senza mode (link monouso: primo accesso, nuova password) niente scelta Accedi / Crea un account. */
    mode?: 'login' | 'register';
    redirectTo?: string;
    title: string;
    lead: string;
    children: ReactNode;
}

/** Pagina unica di accesso e registrazione: stesso riquadro, si passa dall'una all'altra. */
export default function AuthShell({ mode, redirectTo = '/', title, lead, children }: Props) {
    const q = redirectTo !== '/' ? `?redirect=${encodeURIComponent(redirectTo)}` : '';
    return (
        <div className="acc acc-auth">
            <div className={`acc-auth__box${mode ? '' : ' acc-auth__box--solo'}`}>
                <h1 className="acc-h1">{title}</h1>
                <p className="acc-lead">{lead}</p>
                {mode && (
                    <nav className="acc-auth__switch" aria-label="Accedi o crea un account">
                        <Link to={`/login${q}`} aria-current={mode === 'login' ? 'page' : undefined}>Accedi</Link>
                        <Link to={`/register${q}`} aria-current={mode === 'register' ? 'page' : undefined}>Crea un account</Link>
                    </nav>
                )}
                {children}
            </div>
        </div>
    );
}
