// In alto, sopra l'apertura di ogni pagina, c'è SOLO l'accesso, a destra (docs/DESIGN.md):
// niente nome del sito, niente voci del menu (quelle stanno sotto l'apertura, SiteMenu.tsx).
// Da sloggato "Accedi"; da loggato "Il mio profilo", "Pannello staff" (solo con
// is_staff_member) ed "Esci". Sotto i 1200px le voci da loggato stanno in un menu compatto.
// Colori dall'evento in vetrina (--v-* sulla radice, vedi SiteEvent).

import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ADMIN_BASE_URL } from '@shared/env';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';
import { deregistraPushNativa } from '@shared/elefixApp/push';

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

    // Menu compatto dell'account: si chiude con Esc o toccando fuori.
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

    const handleLogout = async () => {
        // Prima di togliere i token: il telefono smette di ricevere le push di questo account.
        await deregistraPushNativa();
        localStorage.clear();
        setIsLoggedIn(false);
        setMenuOpen(false);
        navigate('/');
    };

    const here = (path: string) => (location.pathname === path ? 'page' : undefined);

    return (
        <header className="gi-nav">
            <div className="gi-nav__in">
                <div className="gi-nav__account">
                        {isLoggedIn ? (
                            <div className="gi-nav__menu" ref={menuRef}>
                                <button
                                    type="button"
                                    className="gi-nav__link gi-nav__toggle"
                                    aria-expanded={menuOpen}
                                    aria-controls="gi-nav-voci"
                                    onClick={() => setMenuOpen((o) => !o)}
                                >
                                    Account
                                </button>
                                <ul id="gi-nav-voci" className={`gi-nav__links${menuOpen ? ' gi-nav__links--aperto' : ''}`}>
                                    <li><Link to="/profile" className="gi-nav__link" aria-current={here('/profile')}>Il mio profilo</Link></li>
                                    {isStaff && <li><a href={ADMIN_BASE_URL || '/gestione/'} className="gi-nav__link">Pannello staff</a></li>}
                                    <li><button type="button" className="gi-nav__link" onClick={handleLogout}>Esci</button></li>
                                </ul>
                            </div>
                        ) : (
                            <Link to="/login" className="gi-nav__link gi-nav__link--forte" aria-current={here('/login')}>Accedi</Link>
                        )}
                    </div>
            </div>
        </header>
    );
}

export default Navbar;
