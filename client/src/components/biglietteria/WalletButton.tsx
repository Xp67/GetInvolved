import { useEffect, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import { forgetWalletLink, getWalletLink } from '../../biglietteria/api';
import { isAppleMobile } from '../../biglietteria/format';
import { useBiglietteriaConfig } from '../../biglietteria/hooks';
import type { TicketStatus, WalletLink } from '../../biglietteria/types';
import { sezioneVisibile, useAddons } from '../../elefix/addons';

interface Props {
    ticketCode: string;
    status: TicketStatus | undefined;
    holderName?: string;
}

/**
 * "Aggiungi a Google Wallet": compare solo se la biglietteria lo abilita e
 * l'API restituisce davvero un link di salvataggio. Mai su iPhone/iPad
 * (lì vale il PDF). Nessuna offerta dell'add-on se non è attivo.
 */
export default function WalletButton({ ticketCode, status, holderName }: Props) {
    const config = useBiglietteriaConfig();
    // ui-flags ELEFIX (§20): il cliente può nascondere il pulsante Wallet dal portale
    const { flags } = useAddons();
    const eligible = !!config?.wallet_available && sezioneVisibile(flags, 'google_wallet')
        && (status === 'valid' || status === 'used') && !isAppleMobile();
    const [link, setLink] = useState<WalletLink | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!eligible || !ticketCode) return undefined;
        let alive = true;
        getWalletLink(ticketCode).then((l) => { if (alive) setLink(l); });
        return () => { alive = false; };
    }, [eligible, ticketCode, attempt]);

    if (!eligible || !link || link.kind === 'hidden') return null;

    if (link.kind === 'unavailable') {
        return (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="body2" color="text.secondary">
                    Google Wallet non risponde: riprova tra qualche minuto. Il PDF è comunque valido.
                </Typography>
                <Button
                    size="small"
                    onClick={() => { forgetWalletLink(ticketCode); setLink(null); setAttempt((a) => a + 1); }}
                    sx={{ minHeight: 44, textTransform: 'none' }}
                >
                    Riprova
                </Button>
            </Box>
        );
    }

    return (
        <Button
            component="a"
            href={link.saveUrl}
            target="_blank"
            rel="noopener noreferrer"
            variant="contained"
            startIcon={<AccountBalanceWalletIcon />}
            aria-label={holderName ? `Aggiungi a Google Wallet il biglietto di ${holderName}` : 'Aggiungi a Google Wallet'}
            sx={{
                minHeight: 48, textTransform: 'none', fontWeight: 600, borderRadius: 6,
                bgcolor: '#000', color: '#fff', '&:hover': { bgcolor: '#222' },
                '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }}
        >
            Aggiungi a Google Wallet
        </Button>
    );
}
