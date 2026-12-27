import { useEffect } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import Login from "./pages/Login";
import Register from "./pages/Register";
import NotFound from "./pages/NotFound";
import LandingPage from "./pages/LandingPage";
import Dashboard from "./pages/Dashboard";
import EventDetail from "./pages/EventDetail";
import EventEdit from "./pages/EventEdit";
import Profile from "./pages/Profile";
import PanelShell from "./components/shell/PanelShell";
import { resetPanelSession } from "./components/shell/usePanelSession";
import { goToSite } from "./components/shell/siteLinks";
// --- biglietteria ---
import ScannerPage from "./biglietteria/scanner/ScannerPage";
// --- fine biglietteria ---
import { ROUTER_BASENAME } from "@shared/env";
import { deregistraPushNativa, registraPushNativa } from "@shared/elefixApp/push";
import GuscioGate from "@shared/elefixApp/GuscioGate";

// Un solo accesso, quello del sito: uscire chiude la sessione di entrambe le app
// (stessi token in localStorage, shared/src/authTokens.ts) e torna alla home del sito.
function Logout() {
    useEffect(() => {
        // Prima di togliere i token: il telefono smette di ricevere le push di questo account.
        void deregistraPushNativa().finally(() => {
            localStorage.clear();
            resetPanelSession();
            goToSite("/");
        });
    }, []);
    return null;
}

function AppContent() {
    return (
        <>
            <Routes>
                {/* Login, registrazione e landing sono del sito: qui solo rimandi */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/logout" element={<Logout />} />

                {/* Protected Routes */}
                <Route
                    path="/dashboard"
                    element={
                        <ProtectedRoute>
                            <Dashboard />
                        </ProtectedRoute>
                    }
                />
                <Route
                    path="/dashboard/eventi/:id/edit"
                    element={
                        <ProtectedRoute>
                            <PanelShell>
                                <EventEdit />
                            </PanelShell>
                        </ProtectedRoute>
                    }
                />
                <Route
                    path="/dashboard/eventi/:id"
                    element={
                        <ProtectedRoute>
                            <PanelShell>
                                <EventDetail />
                            </PanelShell>
                        </ProtectedRoute>
                    }
                />
                <Route
                    path="/profile"
                    element={
                        <ProtectedRoute>
                            <PanelShell>
                                <Profile />
                            </PanelShell>
                        </ProtectedRoute>
                    }
                />

                {/* --- biglietteria --- */}
                <Route
                    path="/scanner/:eventId"
                    element={
                        <ProtectedRoute>
                            <ScannerPage />
                        </ProtectedRoute>
                    }
                />
                {/* --- fine biglietteria --- */}

                {/* Catch-all */}
                <Route path="*" element={<NotFound />} />
            </Routes>
        </>
    );
}

// Gusci ELEFIX (App Android §26, App Desktop §31): gate dell'add-on e push dell'app.
// Lo scanner all'ingresso non si blocca per la rete: lavora offline per costruzione.
const SCANNER = /\/scanner\//.test(window.location.pathname);

function App() {
    useEffect(() => {
        if (localStorage.getItem("access")) void registraPushNativa();
    }, []);
    return (
        <GuscioGate consentiSenzaRete={SCANNER}>
            <BrowserRouter basename={ROUTER_BASENAME}>
                <AppContent />
            </BrowserRouter>
        </GuscioGate>
    );
}

export default App;

