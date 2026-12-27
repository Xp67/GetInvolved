import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { downloadOrderPdf, downloadTicketPdf } from '../biglietteria/api';
import { formatCents, formatTime } from '../biglietteria/format';
import { TICKET_STATUS, ticketStatusOf } from '../biglietteria/labels';
import type { MyTicket } from '../biglietteria/types';
import WalletButton from './biglietteria/WalletButton';
import '../account.css';

interface TicketCardProps {
    ticket: MyTicket;
    /** versione ridotta per la colonna della pagina evento */
    compact?: boolean;
}

function eventWhen(t: MyTicket): string {
    if (!t.event_date) return '';
    const d = new Date(`${t.event_date}T12:00:00`);
    const date = Number.isNaN(d.getTime()) ? t.event_date
        : d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
    return t.event_start_time ? `${date}, ${t.event_start_time.slice(0, 5)}` : date;
}

/** Biglietto di "I miei biglietti" (GET /api/tickets/my/): un biglietto vero, con QR, PDF, Wallet. */
function TicketCard({ ticket, compact = false }: TicketCardProps) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [renameOpen, setRenameOpen] = useState(false);
    const status = ticketStatusOf(ticket);
    const st = TICKET_STATUS[status];
    const usable = status === 'valid' || status === 'used';
    const when = eventWhen(ticket);
    const price = typeof ticket.unit_price_cents === 'number' ? formatCents(ticket.unit_price_cents) : '';

    const handlePdf = async () => {
        setBusy(true);
        setError('');
        try {
            await downloadTicketPdf(ticket);
        } catch {
            // ripiego: il PDF dell'ordine intero
            if (ticket.order_id) {
                try {
                    await downloadOrderPdf({ id: ticket.order_id, reference: ticket.order_reference ?? '' });
                    return;
                } catch { /* sotto */ }
            }
            setError('Non riesco a scaricare il PDF. Riprova tra poco.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <article className={`acc-scope gi-stub acc-ticket${compact ? ' acc-ticket--compact' : ''}`}
            aria-label={`Biglietto ${ticket.category_name} di ${ticket.holder_name || 'titolare'}`}>
            <div className="gi-stub__main">
                <div className="acc-ticket__head">
                    <div style={{ minWidth: 0 }}>
                        {!compact && <h2 className="acc-ticket__event">{ticket.event_title || 'Evento'}</h2>}
                        {!compact && (when || ticket.event_location) && (
                            <p className="acc-ticket__meta">{[when, ticket.event_location].filter(Boolean).join(', ')}</p>
                        )}
                    </div>
                    <span className={`acc-pill acc-pill--${status}`}>{st.label}</span>
                </div>
                <div className={compact ? '' : 'acc-ticket__holder'}>
                    <strong>{ticket.holder_name || 'Titolare non indicato'}</strong>
                    <span className="acc-muted acc-small">
                        {ticket.category_name}{price ? `, ${price}` : ''}
                    </span>
                </div>
                {status === 'used' && ticket.checked_in_at && (
                    <p className="acc-muted acc-small">Entrato alle {formatTime(ticket.checked_in_at)}</p>
                )}
            </div>
            <div className="gi-stub__tear" aria-hidden="true" />
            <div className="gi-stub__foot acc-ticket__foot">
                {usable && !compact && ticket.ticket_code && (
                    <div>
                        <div className={`acc-ticket__qr${status === 'used' ? ' acc-ticket__qr--used' : ''}`}>
                            <QRCodeSVG value={ticket.ticket_code} size={148} level="M" marginSize={1}
                                title={`Codice QR del biglietto di ${ticket.holder_name || 'titolare'}`} />
                        </div>
                        {ticket.order_reference && <p className="acc-ticket__code">Ordine {ticket.order_reference}</p>}
                    </div>
                )}
                <div className="acc-ticket__buttons">
                    {error && <div className="acc-note acc-note--error" role="alert">{error}</div>}
                    {usable && (
                        <button type="button" className="acc-btn" onClick={handlePdf} disabled={busy}>
                            {busy ? 'Scarico il PDF...' : 'Scarica PDF'}
                        </button>
                    )}
                    <WalletButton ticketCode={ticket.ticket_code} status={status} holderName={ticket.holder_name} />
                    {ticket.order_id && (
                        <RouterLink to={`/ordini/${ticket.order_id}`} className="acc-btn acc-btn--ghost">
                            {usable ? 'Mostra QR e ordine' : 'Dettagli ordine'}
                        </RouterLink>
                    )}
                    {status === 'valid' && !compact && (
                        <>
                            <button type="button" className="acc-btn acc-btn--text acc-btn--small"
                                aria-expanded={renameOpen} onClick={() => setRenameOpen((v) => !v)}>
                                Cambia nome
                            </button>
                            {renameOpen && (
                                <p className="acc-note acc-note--info">
                                    Il nome sul biglietto lo cambia l'organizzazione: rispondi all'email di conferma
                                    {ticket.order_reference ? ` dell'ordine ${ticket.order_reference}` : ''} con il nome nuovo.
                                    Il QR resta lo stesso.
                                </p>
                            )}
                        </>
                    )}
                </div>
            </div>
        </article>
    );
}

export default TicketCard;
