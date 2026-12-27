// Barra del sito: nome a sinistra, accesso o profilo a destra. Un solo accesso:
// da sloggato "Accedi"; da loggato "Il mio profilo", "Pannello staff" (solo se
// l'utente corrente ha is_staff_member) ed "Esci". Sul telefono le voci da
// loggato stanno in un menu compatto. Sulla home prende i colori dell'evento
// in vetrina (variabili --v-* che Home.tsx mette sulla radice).

import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ADMIN_BASE_URL } from '@shared/env';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';

function siteName(): string {
    if (typeof document === 'undefined') return 'GetInvolved';
    return document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content || 'GetInvolved';
}

function Navbar() {
    const navigate = useNavigate();
    const location = useLocation();
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [isStaff, setIsStaff] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setIsLoggedIn(!!localStorage.getItem(ACCESS_TOKEN));
        setMenuOpen(false);
    }, [location]);

    // Utente corrente: la voce "Pannello staff" compare solo per lo staff.
    useEffect(() => {
        if (!isLoggedIn) { setIsStaff(false); return undefined; }
        let cancelled = false;
        api.get('/api/user/profile/')
            .then((r: { data: { is_staff_member?: boolean } }) => { if (!cancelled) setIsStaff(r.data?.is_staff_member === true); })
            .catch(() => { if (!cancelled) setIsStaff(false); });
        return () => { cancelled = true; };
    }, [isLoggedIn]);

    // Menu del telefono: si chiude con Esc o toccando fuori.
    useEffect(() => {
        if (!menuOpen) return undefined;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
        const onDown = (e: PointerEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('pointerdown', onDown);
        return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
    }, [menuOpen]);

    const handleLogout = () => {
        localStorage.clear();
        setIsLoggedIn(false);
        setMenuOpen(false);
        navigate('/');
    };

    const here = (path: string) => (location.pathname === path ? 'page' : undefined);

    return (
        <header className="gi-nav">
            <nav className="gi-nav__in" aria-label="Principale">
                <Link to="/" className="gi-nav__brand">{siteName()}</Link>
                {isLoggedIn ? (
                    <div className="gi-nav__menu" ref={menuRef}>
                        <button
                            type="button"
                            className="gi-nav__link gi-nav__toggle"
                            aria-expanded={menuOpen}
                            aria-controls="gi-nav-voci"
                            onClick={() => setMenuOpen((o) => !o)}
                        >
                            Menu
                        </button>
                        <ul id="gi-nav-voci" className={`gi-nav__links${menuOpen ? ' gi-nav__links--aperto' : ''}`}>
                            <li><Link to="/profile" className="gi-nav__link" aria-current={here('/profile')}>Il mio profilo</Link></li>
                            {isStaff && <li><a href={ADMIN_BASE_URL} className="gi-nav__link">Pannello staff</a></li>}
                            <li><button type="button" className="gi-nav__link" onClick={handleLogout}>Esci</button></li>
                        </ul>
                    </div>
                ) : (
                    <Link to="/login" className="gi-nav__link gi-nav__link--forte" aria-current={here('/login')}>Accedi</Link>
                )}
            </nav>
        </header>
    );
}

export default Navbar;
