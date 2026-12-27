import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { CircularProgress } from '@mui/material';
import TicketCard from '../../components/TicketCard';
import { getMyOrders, getMyTickets } from '../../biglietteria/api';
import { reservationOpen } from '../../biglietteria/clock';
import { formatCents } from '../../biglietteria/format';
import { ticketStatusOf } from '../../biglietteria/labels';
import type { MyTicket, Order } from '../../biglietteria/types';

/** "I miei biglietti": GET /api/tickets/my/ (sezione 5.8) più gli ordini ancora da pagare. */
export default function MyTickets() {
    const [tickets, setTickets] = useState<MyTicket[]>([]);
    const [pendingOrders, setPendingOrders] = useState<Order[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);

    const load = useCallback(() => {
        setLoading(true);
        setError(false);
        Promise.all([
            getMyTickets(),
            // gli ordini servono solo per "da completare": se non rispondono, pazienza
            getMyOrders().catch(() => [] as Order[]),
        ])
            .then(([t, o]) => {
                setTickets(t);
                setPendingOrders(o.filter((x) => x.status === 'pending' && reservationOpen(x)));
            })
            .catch(() => setError(true))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => { load(); }, [load]);

    // Prima i biglietti validi, poi usati, poi rimborsati/annullati.
    const rank = { valid: 0, used: 1, refunded: 2, void: 3 } as const;
    const sorted = [...tickets].sort((a, b) => rank[ticketStatusOf(a)] - rank[ticketStatusOf(b)]);

    return (
        <div>
            <header className="acc-section-head">
                <h1 className="acc-h1">I miei biglietti</h1>
                <p className="acc-lead">All'ingresso mostra il QR dal telefono o dal PDF.</p>
            </header>

            {pendingOrders.length > 0 && (
                <div className="acc-stack" style={{ marginBottom: 'var(--s-6)' }}>
                    {pendingOrders.map((o) => (
                        <div key={o.id} className="acc-note acc-note--warn acc-note__row">
                            <span>Ordine {o.reference} per {o.event.title} ({formatCents(o.total_cents, o.currency)}) in attesa di pagamento.</span>
                            <RouterLink to={`/ordini/${o.id}`} className="acc-btn acc-btn--small">Completa</RouterLink>
                        </div>
                    ))}
                </div>
            )}

            {loading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--s-9) 0' }} role="status" aria-label="Caricamento biglietti">
                    <CircularProgress sx={{ color: 'var(--a-ink)' }} />
                </div>
            ) : error ? (
                <div className="acc-note acc-note--error acc-note__row" role="alert">
                    <span>Non riesco a caricare i tuoi biglietti. Controlla la connessione.</span>
                    <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" onClick={load}>Riprova</button>
                </div>
            ) : sorted.length === 0 ? (
                <div className="acc-panel acc-stack">
                    <h2 className="acc-h2">Non hai ancora biglietti.</h2>
                    <p className="acc-muted">Quando ne compri uno lo trovi qui, con il QR per entrare.</p>
                    <div><RouterLink to="/" className="acc-btn">Vai all'evento</RouterLink></div>
                </div>
            ) : (
                <div className="acc-tickets">
                    {sorted.map((ticket) => <TicketCard key={ticket.id} ticket={ticket} />)}
                </div>
            )}
        </div>
    );
}
