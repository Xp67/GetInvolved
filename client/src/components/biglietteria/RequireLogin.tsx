import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { hasUsableSession } from '../../biglietteria/hooks';

/**
 * Come ProtectedRoute, ma dopo il login riporta alla pagina richiesta
 * (es. il link dell'ordine nell'email: /ordini/<id>).
 */
export default function RequireLogin({ children }: { children: ReactNode }) {
    const location = useLocation();
    if (!hasUsableSession()) {
        const back = `${location.pathname}${location.search}`;
        return <Navigate to={`/login?redirect=${encodeURIComponent(back)}`} replace />;
    }
    return <>{children}</>;
}
