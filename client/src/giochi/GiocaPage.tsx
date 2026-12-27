// Il gioco a tutto schermo: /giochi/:slug. Rotta da aggiungere in App.tsx (con lazy import, come /giochi):
//
//   const GiocaPage = lazy(() => import('./giochi/GiocaPage'));
//   <Route path="/giochi/:slug" element={<Suspense fallback={null}><GiocaPage /></Suspense>} />
//
// Il gioco gira in un <iframe> sulla sua copia statica (public/giochi/<slug>/<impronta>/index.html, vedi
// zucco/aggiorna.mjs), sulla stessa origine del sito: giochi-sdk.js lì dentro legge lo stesso accesso del sito
// (localStorage "access"/"refresh") e opzioniSito() del gioco apre le partite verificate e legge la classifica.
// Così il gioco tiene la sua pagina (mappa degli import, stile, tasti) senza toccare l'app React, e uscendo
// l'iframe si smonta e il gioco si ferma.

import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { trovaGioco, type VoceCatalogo } from './catalogo';
import './giochi.css';

export function GiocaView({ gioco, onCaricato }: { gioco: VoceCatalogo | undefined; onCaricato?: (f: HTMLIFrameElement) => void }) {
    const iframe = useRef<HTMLIFrameElement>(null);
    if (!gioco || gioco.stato !== 'giocabile' || !gioco.percorso) {
        return (
            <div className="gch gch-pagina">
                <div className="gch-in gch-assente">
                    <h1 className="gch-h1">{gioco ? gioco.titolo : 'Gioco non trovato'}</h1>
                    <p className="gch-lead">{gioco ? 'Questo gioco è in arrivo: non si può ancora giocare.' : 'Questo gioco non esiste.'}</p>
                    <Link className="gch-btn" to="/giochi">Torna ai giochi</Link>
                </div>
            </div>
        );
    }
    return (
        <div className="gch gch-player">
            <div className="gch-player__barra">
                <Link className="gch-player__esci" to="/giochi" aria-label="Esci dal gioco">Esci<span className="gch-player__esteso">dal gioco</span></Link>
                <h1 className="gch-player__titolo">{gioco.titolo}</h1>
            </div>
            <iframe ref={iframe} className="gch-player__gioco" src={gioco.percorso} title={gioco.titolo}
                allow="autoplay; fullscreen" onLoad={() => iframe.current && onCaricato?.(iframe.current)} />
        </div>
    );
}

export default function GiocaPage() {
    const { slug } = useParams();
    const gioco = trovaGioco(slug);

    useEffect(() => {
        if (gioco) document.title = gioco.titolo;
        // A tutto schermo: la pagina sotto non scorre (sul telefono il trascinamento non sposta il gioco).
        const html = document.documentElement;
        html.classList.add('gch-bloccato');
        return () => html.classList.remove('gch-bloccato');
    }, [gioco]);

    // I tasti vanno al gioco senza doverci prima toccare sopra.
    return <GiocaView gioco={gioco} onCaricato={(f) => f.contentWindow?.focus()} />;
}
