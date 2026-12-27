import { Box, Chip, Stack, Typography } from '@mui/material';
import { QRCodeSVG } from 'qrcode.react';
import { formatCents, formatTime } from '../../biglietteria/format';
import { TICKET_STATUS } from '../../biglietteria/labels';
import type { OrderTicket } from '../../biglietteria/types';
import WalletButton from './WalletButton';

interface Props {
    ticket: OrderTicket;
    index: number;
    currency: string;
}

/** Un biglietto dell'ordine: QR (valore = ticket_code), titolare, fascia, stato, Wallet. */
export default function OrderTicketCard({ ticket, index, currency }: Props) {
    const st = TICKET_STATUS[ticket.status] ?? TICKET_STATUS.valid;
    const showQr = ticket.status === 'valid' || ticket.status === 'used';
    return (
        <article className="gi-stub" aria-labelledby={`ticket-${ticket.id}-title`}>
            <Box className="gi-stub__main">
                <Typography variant="overline" color="text.secondary" component="p">Biglietto {index + 1}</Typography>
                <Typography id={`ticket-${ticket.id}-title`} variant="h4" component="h3" fontWeight={700} sx={{ wordBreak: 'break-word' }}>
                    {ticket.holder_name || 'Titolare non indicato'}
                </Typography>
                <Typography color="text.secondary">{ticket.category_name}</Typography>
                <Typography color="text.secondary">{formatCents(ticket.unit_price_cents, currency)}</Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
                    <Chip label={st.label} color={st.color} size="small" />
                    {ticket.status === 'used' && ticket.checked_in_at && (
                        <Chip label={`Entrato alle ${formatTime(ticket.checked_in_at)}`} size="small" variant="outlined" />
                    )}
                </Stack>
                {ticket.status === 'refunded' && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                        Questo biglietto è stato rimborsato e non vale più per l’ingresso.
                    </Typography>
                )}
                {ticket.status === 'void' && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                        Questo biglietto è stato annullato dall’organizzatore e non vale per l’ingresso.
                    </Typography>
                )}
            </Box>
            <div className="gi-stub__tear" aria-hidden="true"></div>
            <Stack className="gi-stub__foot" spacing={2} alignItems="center">
                {showQr && (
                    <Box sx={{ bgcolor: '#fff', p: 1.5, borderRadius: '4px', lineHeight: 0, opacity: ticket.status === 'used' ? 0.45 : 1 }}>
                        <QRCodeSVG
                            value={ticket.ticket_code}
                            size={220}
                            level="M"
                            marginSize={2}
                            title={`Codice QR del biglietto di ${ticket.holder_name}`}
                            style={{ width: 'min(220px, 60vw)', height: 'auto' }}
                        />
                    </Box>
                )}
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', wordBreak: 'break-all', textAlign: 'center' }}>
                    {ticket.ticket_code}
                </Typography>
                <WalletButton ticketCode={ticket.ticket_code} status={ticket.status} holderName={ticket.holder_name} />
            </Stack>
        </article>
    );
}
