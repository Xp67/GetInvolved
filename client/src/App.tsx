import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import Navbar from './components/Navbar';
import { PAGINE_CON_APERTURA, SiteMenu } from './components/SiteMenu';
import Home from './pages/Home';
import Login from './pages/Login';
import Register from './pages/Register';
import PasswordDimenticata from './pages/PasswordDimenticata';
import LinkPassword from './pages/LinkPassword';
import Profile from './pages/Profile';
import Biglietti from './pages/Biglietti';
import ChiSiamo from './pages/ChiSiamo';
import { SiteEventProvider } from './vetrina/SiteEvent';
import Onboarding from './pages/Onboarding';
import ProtectedRoute from './components/ProtectedRoute';
// --- biglietteria ---
import OrderPage from './pages/OrderPage';
import RequireLogin from './components/biglietteria/RequireLogin';
// --- fine biglietteria ---
import { ROUTER_BASENAME } from '@shared/env';

// La pagina dei giochi (classifiche, player) si carica solo quando serve.
const GiochiPage = lazy(() => import('./giochi/GiochiPage'));
const GiocaPage = lazy(() => import('./giochi/GiocaPage'));
const ClassificaPage = lazy(() => import('./giochi/ClassificaPage'));
const InvitoPage = lazy(() => import('./amici/InvitoPage'));

function AppContent() {
    const location = useLocation();
    const queryParams = new URLSearchParams(location.search);
    const isPreview = queryParams.get('preview') === 'true';
    const hideNavbar = location.pathname === '/onboarding' || isPreview;

    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const ref = params.get('ref');
        if (ref) {
            localStorage.setItem('affiliate_code', ref);
            localStorage.setItem('affiliate_expiry', (Date.now() + 7 * 24 * 60 * 60 * 1000).toString());
        }
    }, [location.search]);

    return (
        <div className="gi-shell">
            {!hideNavbar && <Navbar />}
            {/* Evento, Biglietti, Giochi e Chi siamo mettono il menu sotto la loro apertura */}
            {!hideNavbar && !PAGINE_CON_APERTURA.has(location.pathname) && <SiteMenu />}
            <main>
                <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    <Route path="/password-dimenticata" element={<PasswordDimenticata />} />
                    <Route path="/reimposta-password" element={<LinkPassword key="reset" purpose="reset" />} />
                    {/* Magic-link del primo amministratore: percorso fisso del contratto ELEFIX (§10) */}
                    <Route path="/setup-account" element={<LinkPassword key="setup" purpose="setup" />} />
                    <Route path="/biglietti" element={<Biglietti />} />
                    <Route
                        path="/giochi"
                        element={
                            <Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}>
                                <GiochiPage />
                            </Suspense>
                        }
                    />
                    <Route
                        path="/giochi/:slug/classifica"
                        element={
                            <Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}>
                                <ClassificaPage />
                            </Suspense>
                        }
                    />
                    <Route
                        path="/amici/invito/:codice"
                        element={
                            <Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}>
                                <InvitoPage />
                            </Suspense>
                        }
                    />
                    <Route
                        path="/giochi/:slug"
                        element={
                            <Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}>
                                <GiocaPage />
                            </Suspense>
                        }
                    />
                    <Route path="/chi-siamo" element={<ChiSiamo />} />
                    {/* Un evento solo: i vecchi link /event/<id> portano alla pagina Evento */}
                    <Route path="/event/*" element={<Navigate to="/" replace />} />
                    <Route
                        path="/onboarding"
                        element={
                            <ProtectedRoute>
                                <Onboarding />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/profile"
                        element={
                            <ProtectedRoute>
                                <Profile />
                            </ProtectedRoute>
                        }
                    />
                    {/* --- biglietteria --- */}
                    {/* Pagina d'ordine, anche dal link dell'email: {FRONTEND_URL}/ordini/<id> */}
                    <Route
                        path="/ordini/:orderId"
                        element={
                            <RequireLogin>
                                <OrderPage />
                            </RequireLogin>
                        }
                    />
                    {/* --- fine biglietteria --- */}
                    <Route path="*" element={<Navigate to="/" />} />
                </Routes>
            </main>
        </div>
    );
}

function App() {
    return (
        <BrowserRouter basename={ROUTER_BASENAME}>
            <SiteEventProvider>
                <AppContent />
            </SiteEventProvider>
        </BrowserRouter>
    );
}

export default App;
