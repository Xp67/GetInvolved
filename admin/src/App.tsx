import React from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import Login from "./pages/Login";
import Register from "./pages/Register";
import NotFound from "./pages/NotFound";
import LandingPage from "./pages/LandingPage";
import Dashboard from "./pages/Dashboard";
import EventDetail from "./pages/EventDetail";
import EventEdit from "./pages/EventEdit";
import Profile from "./pages/Profile";
import AdminOnboarding from "./pages/AdminOnboarding";
import Navbar from "./components/Navbar";
// --- biglietteria ---
import ScannerPage from "./biglietteria/scanner/ScannerPage";
// --- fine biglietteria ---
import { ROUTER_BASENAME } from "@shared/env";
import '@fontsource/roboto/300.css';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';

function Logout() {
    localStorage.clear();
    return <Navigate to="/" />;
}

function AppContent() {
    const location = useLocation();
    // Lo scanner è a schermo intero (telefono all'ingresso)
    const hideNavbar = location.pathname === '/onboarding' || location.pathname.startsWith('/scanner/');

    return (
        <>
            {!hideNavbar && <Navbar />}
            <Routes>
                {/* Public Routes */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/logout" element={<Logout />} />

                {/* Onboarding */}
                <Route
                    path="/onboarding"
                    element={
                        <ProtectedRoute>
                            <AdminOnboarding />
                        </ProtectedRoute>
                    }
                />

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
                            <EventEdit />
                        </ProtectedRoute>
                    }
                />
                <Route
                    path="/dashboard/eventi/:id"
                    element={
                        <ProtectedRoute>
                            <EventDetail />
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

function App() {
    return (
        <BrowserRouter basename={ROUTER_BASENAME}>
            <AppContent />
        </BrowserRouter>
    );
}

export default App;

