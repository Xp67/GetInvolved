// Impaginazione comune delle quattro pagine (docs/DESIGN.md, tavole in docs/tavole/):
// 1. in alto solo l'accesso a destra (Navbar, in App.tsx);
// 2. l'apertura centrata: una riga di contesto e il titolo grande col font dei titoli
//    dell'evento (Apertura, la rende ogni pagina);
// 3. il menu delle sezioni centrato sotto l'apertura, che resta fermo in cima quando si
//    scorre (position: sticky; top: 0). Voce attiva sottolineata nel colore d'accento,
//    con aria-current="page" (lo mette NavLink). Sul telefono le voci vanno a capo se
//    serve, bersagli alti almeno 44px.
// Le pagine fuori dalle quattro (profilo, accesso, ordine, gioco) hanno solo il menu:
// lo mette App.tsx sotto l'accesso.

import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';

/** Le 4 voci, nell'ordine del menu. */
export const SITE_SECTIONS: { to: string; label: string }[] = [
    { to: '/', label: 'Evento' },
    { to: '/biglietti', label: 'Biglietti' },
    { to: '/giochi', label: 'Giochi' },
    { to: '/chi-siamo', label: 'Chi siamo' },
];

/** Le pagine che hanno la loro apertura (e quindi rendono il menu da sole). */
export const PAGINE_CON_APERTURA = new Set(SITE_SECTIONS.map((s) => s.to));

/** `?preview=true`: la pagina dentro l'anteprima del pannello, senza menu. */
export function useIsEmbeddedPreview(): boolean {
    const { search } = useLocation();
    return new URLSearchParams(search).get('preview') === 'true';
}

export function SiteMenu() {
    const embedded = useIsEmbeddedPreview();
    if (embedded) return null;
    return (
        <nav className="gi-menu" aria-label="Sezioni del sito">
            <ul className="gi-menu__voci">
                {SITE_SECTIONS.map((s) => (
                    <li key={s.to}>
                        <NavLink to={s.to} end={s.to === '/'} className="gi-menu__voce">{s.label}</NavLink>
                    </li>
                ))}
            </ul>
        </nav>
    );
}

interface AperturaProps {
    /** La riga sopra il titolo (data e luogo, a cosa serve la pagina...). */
    contesto?: ReactNode;
    titolo: ReactNode;
    /** Classe in più per il titolo (es. l'evento, più grande). */
    variante?: 'evento' | 'pagina';
    /** Sotto il titolo: il conto alla rovescia dell'evento. */
    children?: ReactNode;
    /** Sopra il titolo: il logo dell'evento. */
    sopra?: ReactNode;
}

/** Apertura centrata e, subito sotto, il menu delle sezioni. */
export function Apertura({ contesto, titolo, variante = 'pagina', children, sopra }: AperturaProps) {
    return (
        <>
            <header className={`gi-apertura gi-apertura--${variante}`}>
                {sopra}
                {contesto && <p className="gi-apertura__contesto">{contesto}</p>}
                <h1 className="vetrina-titolo gi-apertura__titolo">{titolo}</h1>
                {children}
            </header>
            <SiteMenu />
        </>
    );
}
