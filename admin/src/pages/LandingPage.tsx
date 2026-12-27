// La radice del pannello porta alla dashboard (senza sessione, ProtectedRoute
// rimanda al login del sito).
import { Navigate } from 'react-router-dom';

function LandingPage() {
    return <Navigate to="/dashboard" replace />;
}

export default LandingPage;
