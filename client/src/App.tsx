import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import Navbar from './components/Navbar';
import { PAGINE_CON_APERTURA, SiteMenu } from './components/SiteMenu';
import Home from './pages/Home';
import { SiteEventProvider } from './vetrina/SiteEvent';
// controllo d'accesso del profilo (usa Material UI): solo con le pagine che lo usano
const ProtectedRoute = lazy(() => import('./components/ProtectedRoute'));
// --- biglietteria ---
import RequireLogin from './components/biglietteria/RequireLogin';
// --- fine biglietteria ---
import { ROUTER_BASENAME } from '@shared/env';
// --- comunicazione e app ---
import GuscioGate from '@shared/elefixApp/GuscioGate';
import { registraPushNativa } from '@shared/elefixApp/push';
import { ACCESS_TOKEN } from './constants';
const AccessoGoogle = lazy(() => import('./pages/AccessoGoogle'));
// --- fine comunicazione e app ---

// Solo la pagina Evento (/) è nel bundle principale: le altre si caricano quando
// servono, così la home non scarica il codice di profilo, accesso, biglietteria
// (Material UI, Stripe, QR) e giochi.
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const PasswordDimenticata = lazy(() => import('./pages/PasswordDimenticata'));
const LinkPassword = lazy(() => import('./pages/LinkPassword'));
const Profile = lazy(() => import('./pages/Profile'));
const Biglietti = lazy(() => import('./pages/Biglietti'));
const ChiSiamo = lazy(() => import('./pages/ChiSiamo'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
// --- biglietteria ---
const OrderPage = lazy(() => import('./pages/OrderPage'));
// --- fine biglietteria ---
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
                <Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}>
                <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    {/* Ultimo passo di "Accedi con Google" (broker ELEFIX §29) */}
                    <Route
                        path="/accesso-google"
                        element={
                            <Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}>
                                <AccessoGoogle />
                            </Suspense>
                        }
                    />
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
                </Suspense>
            </main>
        </div>
    );
}

function App() {
    // App Android: con la sessione aperta, il telefono si registra per le push (no-op nel browser).
    useEffect(() => {
        if (localStorage.getItem(ACCESS_TOKEN)) void registraPushNativa();
    }, []);
    return (
        <GuscioGate>
            <BrowserRouter basename={ROUTER_BASENAME}>
                <SiteEventProvider>
                    <AppContent />
                </SiteEventProvider>
            </BrowserRouter>
        </GuscioGate>
    );
}

export default App;
