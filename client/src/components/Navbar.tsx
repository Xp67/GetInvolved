// Menu del sito della serata. Quattro pagine: Evento (/), Biglietti, Giochi, Chi siamo.
// - Tablet e desktop: barra in alto con il nome (o il logo) dell'evento, le 4 voci
//   e l'account a destra.
// - Telefono: in alto nome e account, le 4 voci in una barra fissa in basso, a
//   portata di pollice (bersagli alti 64px).
// Account, un solo accesso (docs/DESIGN.md): da sloggato "Accedi"; da loggato
// "Il mio profilo", "Pannello staff" (solo con is_staff_member) ed "Esci". Sotto i
// 1200px le voci da loggato stanno in un menu compatto.
// Colori e font dei titoli dall'evento in vetrina (--v-* sulla radice, vedi SiteEvent).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';
import { siteName, useSiteEvent } from '../vetrina/SiteEvent';
import { resolveMediaUrl } from '../vetrina/theme';

const ICON = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Le 4 voci, nell'ordine del menu. Icone disegnate qui: niente librerie per 4 segni. */
export const SITE_SECTIONS: { to: string; label: string; icon: ReactNode }[] = [
    {
        to: '/', label: 'Evento',
        icon: <svg {...ICON} aria-hidden="true"><path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z" /></svg>,
    },
    {
        to: '/biglietti', label: 'Biglietti',
        icon: <svg {...ICON} aria-hidden="true"><path d="M3.5 6.5h17v3.2a2.3 2.3 0 0 0 0 4.6v3.2h-17v-3.2a2.3 2.3 0 0 0 0-4.6z" /><path d="M14.5 7v10" strokeDasharray="1.6 2.2" /></svg>,
    },
    {
        to: '/giochi', label: 'Giochi',
        icon: <svg {...ICON} aria-hidden="true"><path d="M7 8.5h10a4.5 4.5 0 0 1 0 9c-1.6 0-2.5-.9-3.2-2h-3.6c-.7 1.1-1.6 2-3.2 2a4.5 4.5 0 0 1 0-9z" /><path d="M7.5 11.5v3M6 13h3" /><circle cx="16.5" cy="13" r="0.9" fill="currentColor" stroke="none" /></svg>,
    },
    {
        to: '/chi-siamo', label: 'Chi siamo',
        icon: <svg {...ICON} aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
    },
];

function SectionLinks({ variant }: { variant: 'top' | 'tab' }) {
    const cls = variant === 'top' ? 'gi-nav__voce' : 'gi-tabbar__voce';
    return (
        <ul className={variant === 'top' ? 'gi-nav__voci' : 'gi-tabbar__voci'}>
            {SITE_SECTIONS.map((s) => (
                <li key={s.to}>
                    {/* NavLink mette aria-current="page" sulla voce attiva */}
                    <NavLink to={s.to} end={s.to === '/'} className={cls}>
                        {variant === 'tab' && <span className="gi-tabbar__icona">{s.icon}</span>}
                        <span className={`${cls}-testo`}>{s.label}</span>
                    </NavLink>
                </li>
            ))}
        </ul>
    );
}

function Navbar() {
    const navigate = useNavigate();
    const location = useLocation();
    const { state } = useSiteEvent();
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [isStaff, setIsStaff] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);

    const event = state.kind === 'ready' ? state.data.event : null;
    const logo = event && state.kind === 'ready' ? resolveMediaUrl(state.data.theme?.logo, API_BASE_URL) : null;
    const brand = event?.title || siteName() || 'GetInvolved';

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

    const handleLogout = () => {
        localStorage.clear();
        setIsLoggedIn(false);
        setMenuOpen(false);
        navigate('/');
    };

    const here = (path: string) => (location.pathname === path ? 'page' : undefined);

    return (
        <>
            <header className="gi-nav">
                <div className="gi-nav__in">
                    <Link to="/" className="gi-nav__brand" aria-label={`${brand}, pagina dell'evento`}>
                        {logo && <img className="gi-nav__logo" src={logo} alt="" />}
                        <span className="gi-nav__nome">{brand}</span>
                    </Link>
                    <nav className="gi-nav__sezioni" aria-label="Sezioni del sito">
                        <SectionLinks variant="top" />
                    </nav>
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
            <nav className="gi-tabbar" aria-label="Sezioni del sito">
                <SectionLinks variant="tab" />
            </nav>
        </>
    );
}

export default Navbar;
