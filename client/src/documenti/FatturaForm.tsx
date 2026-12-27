import { Box, FormControlLabel, Radio, RadioGroup, TextField, Typography } from '@mui/material';
import type { DatiFattura, ErroriFattura, TipoFattura } from './fattura';

interface Props {
    value: DatiFattura;
    errors: ErroriFattura;
    onChange: (next: DatiFattura, campo: keyof DatiFattura) => void;
    idPrefix?: string;
}

/** Campi della fattura: azienda (P.IVA, codice destinatario o PEC) o privato (codice fiscale). */
export default function FatturaForm({ value, errors, onChange, idPrefix = 'fattura' }: Props) {
    const set = (campo: keyof DatiFattura) => (e: { target: { value: string } }) =>
        onChange({ ...value, [campo]: e.target.value }, campo);
    const campo = (nome: keyof DatiFattura, label: string, { helperText, ...extra }: Record<string, unknown> = {}) => (
        <TextField
            id={`${idPrefix}-${nome}`}
            label={label}
            value={value[nome]}
            onChange={set(nome)}
            error={!!errors[nome]}
            helperText={errors[nome] || (helperText as string | undefined)}
            fullWidth
            {...extra}
        />
    );
    const azienda = value.tipo === 'azienda';
    return (
        <Box sx={{ display: 'grid', gap: 2 }} data-testid="fattura-form">
            <RadioGroup row value={value.tipo} aria-label="Intestatario della fattura"
                onChange={(e) => onChange({ ...value, tipo: e.target.value as TipoFattura }, 'tipo')}>
                <FormControlLabel value="azienda" control={<Radio />} label="Azienda o partita IVA" />
                <FormControlLabel value="privato" control={<Radio />} label="Privato" />
            </RadioGroup>
            {campo('denominazione', azienda ? 'Ragione sociale' : 'Nome e cognome', { autoComplete: azienda ? 'organization' : 'name' })}
            {azienda ? (
                <>
                    {campo('partita_iva', 'Partita IVA', { slotProps: { htmlInput: { inputMode: 'numeric', maxLength: 16 } } })}
                    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                        {campo('codice_destinatario', 'Codice destinatario (SDI)', {
                            helperText: 'Oppure la PEC',
                            slotProps: { htmlInput: { maxLength: 7, autoCapitalize: 'characters' } },
                        })}
                        {campo('pec', 'PEC', { type: 'email' })}
                    </Box>
                    {campo('codice_fiscale', 'Codice fiscale dell’azienda (se diverso dalla P.IVA)', {
                        slotProps: { htmlInput: { maxLength: 16, autoCapitalize: 'characters' } },
                    })}
                </>
            ) : (
                campo('codice_fiscale', 'Codice fiscale', { slotProps: { htmlInput: { maxLength: 16, autoCapitalize: 'characters' } } })
            )}
            {campo('indirizzo', 'Indirizzo (via e numero)', { autoComplete: 'street-address' })}
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 2fr 1fr' } }}>
                {campo('cap', 'CAP', { autoComplete: 'postal-code', slotProps: { htmlInput: { inputMode: 'numeric', maxLength: 10 } } })}
                {campo('comune', 'Comune', { autoComplete: 'address-level2' })}
                {campo('provincia', 'Provincia', { slotProps: { htmlInput: { maxLength: 2, autoCapitalize: 'characters' } } })}
            </Box>
            <Typography variant="body2" color="text.secondary">
                La fattura vale per il biglietto pagato; il titolo d’accesso fiscale della serata resta a parte.
            </Typography>
        </Box>
    );
}
