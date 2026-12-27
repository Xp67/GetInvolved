// Avvisi dell'evento scritti dallo staff (cambio d'orario, d'ingresso, cancello aperto).
// È il canale che c'è sempre, anche senza WhatsApp, app o Servizio email: chi apre il sito
// li vede in alto. Si aggiornano ogni 2 minuti finché la pagina è aperta.

import { useEffect, useState } from 'react';
import { avvisi as caricaAvvisi, type Avviso } from './api';
import './comunicazione.css';

const ETICHETTA: Record<Avviso['tipo'], string> = {
    orario: "Cambio d'orario",
    ingresso: "Cambio d'ingresso",
    cancello: 'Ci siamo',
    altro: 'Avviso',
};

export default function AvvisiEvento({ eventoId }: { eventoId?: number }) {
    const [lista, setLista] = useState<Avviso[]>([]);

    useEffect(() => {
        let vivo = true;
        const carica = () => caricaAvvisi(eventoId).then((a) => { if (vivo) setLista(a); });
        void carica();
        const t = window.setInterval(() => void carica(), 120_000);
        return () => { vivo = false; window.clearInterval(t); };
    }, [eventoId]);

    if (!lista.length) return null;
    return (
        <section className="gi-avvisi" aria-label="Avvisi della festa" data-testid="avvisi-evento">
            {lista.slice(0, 3).map((a) => (
                <article key={a.id} className={`gi-avviso gi-avviso--${a.tipo}`} role={a.tipo === 'cancello' ? 'status' : undefined}>
                    <p className="gi-avviso__tipo">{ETICHETTA[a.tipo] ?? 'Avviso'}</p>
                    <h2 className="gi-avviso__titolo">{a.titolo}</h2>
                    {a.testo && <p className="gi-avviso__testo">{a.testo}</p>}
                </article>
            ))}
        </section>
    );
}
