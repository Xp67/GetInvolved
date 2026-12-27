// Campo indirizzo con i suggerimenti dell'add-on Google Maps di ELEFIX.
//
// Il browser chiama solo le nostre API (/api/luoghi/, backend/luoghi/): la chiave
// Google resta in ELEFIX e il token dell'istanza nel backend. Per i costi (guida
// ELEFIX §25.6): debounce, almeno 3 caratteri, lo stesso `session` per tutta la
// digitazione e per il dettaglio, che si chiede solo alla selezione; dopo la
// selezione il `session` si rigenera. Senza add-on resta un campo di testo semplice.
import { useState, useEffect, useRef, useCallback, useId } from 'react';
import {
    TextField,
    Paper,
    List,
    ListItemButton,
    ListItemText,
    CircularProgress,
    Box,
    InputAdornment,
    Typography,
} from '@mui/material';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import api from '../apiClient';

interface AddressAutocompleteProps {
    value: string;
    onChange: (address: string) => void;
    onLocationSelect?: (data: LocationData) => void;
    label?: string;
    placeholder?: string;
    disabled?: boolean;
}

/** Suggerimento di /api/luoghi/suggerimenti/ (forma di ELEFIX, guida §25.2). */
export interface PlaceSuggestion {
    place_id: string;
    description: string;
    main_text: string;
    secondary_text: string;
}

/** Dettaglio di /api/luoghi/dettaglio/ (forma di ELEFIX, guida §25.2). */
export interface PlaceDetails {
    place_id: string;
    formatted_address: string;
    route: string;
    street_number: string;
    postal_code: string;
    locality: string;
    province: string;
    region: string;
    country: string;
    country_code: string;
    lat: number | null;
    lng: number | null;
}

export interface LocationData {
    place_id: string;
    address: string;
    latitude: number | null;
    longitude: number | null;
    country_code: string;
    route: string;
    street_number: string;
    postal_code: string;
    locality: string;
    province: string;
    region: string;
    country: string;
    raw: PlaceDetails;
}

const MIN_CHARS = 3;
const DEBOUNCE_MS = 300;
const BASE = '/api/luoghi';

// Stato dell'add-on: una sola richiesta per pagina, condivisa da tutti i campi.
let statoPromise: Promise<boolean> | null = null;

function loadAttivo(): Promise<boolean> {
    if (statoPromise) return statoPromise;
    const p = api
        .get<{ attivo: boolean }>(`${BASE}/stato/`, { timeout: 5000 })
        .then((r: { data?: { attivo?: boolean } }) => Boolean(r.data?.attivo))
        .catch(() => {
            statoPromise = null; // errore di rete: si riprova al prossimo campo
            return false;
        });
    statoPromise = p;
    return p;
}

function markInattivo() {
    statoPromise = Promise.resolve(false);
}

function newSession(): string {
    const c = typeof crypto !== 'undefined' ? crypto : undefined;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function errorCode(error: unknown): { status?: number; code?: string } {
    const resp = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
    return { status: resp?.status, code: resp?.data?.code };
}

export function toLocationData(d: PlaceDetails, fallbackAddress: string): LocationData {
    return {
        place_id: d.place_id,
        address: d.formatted_address || fallbackAddress,
        latitude: typeof d.lat === 'number' ? d.lat : null,
        longitude: typeof d.lng === 'number' ? d.lng : null,
        country_code: (d.country_code || '').toLowerCase(),
        route: d.route || '',
        street_number: d.street_number || '',
        postal_code: d.postal_code || '',
        locality: d.locality || '',
        province: d.province || '',
        region: d.region || '',
        country: d.country || '',
        raw: d,
    };
}

function AddressAutocomplete({
    value,
    onChange,
    onLocationSelect,
    label = 'Indirizzo',
    placeholder = 'Cerca un indirizzo...',
    disabled = false,
}: AddressAutocompleteProps) {
    const [inputValue, setInputValue] = useState(value || '');
    const [attivo, setAttivo] = useState<boolean | null>(null);
    const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
    const [loading, setLoading] = useState(false);
    const [open, setOpen] = useState(false);
    const [highlight, setHighlight] = useState(-1);
    const [notice, setNotice] = useState('');

    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const sessionRef = useRef<string>('');
    const requestRef = useRef(0);
    const listId = useId();

    useEffect(() => {
        setInputValue(value || '');
    }, [value]);

    useEffect(() => {
        let alive = true;
        loadAttivo().then((v: boolean) => { if (alive) setAttivo(v); });
        return () => { alive = false; };
    }, []);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, []);

    const session = () => {
        if (!sessionRef.current) sessionRef.current = newSession();
        return sessionRef.current;
    };

    const handleError = useCallback((error: unknown) => {
        const { status, code } = errorCode(error);
        if (status === 503 || code === 'non_attivo') {
            markInattivo();
            setAttivo(false);
        } else if (status === 429) {
            setNotice('Ricerca indirizzi in pausa: scrivi l\'indirizzo per intero.');
        }
        setSuggestions([]);
        setOpen(false);
    }, []);

    const search = async (query: string) => {
        const q = query.trim();
        const id = ++requestRef.current;
        if (q.length < MIN_CHARS) {
            setSuggestions([]);
            setOpen(false);
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const res = await api.get<{ suggerimenti: PlaceSuggestion[] }>(`${BASE}/suggerimenti/`, {
                params: { q, session: session() },
                timeout: 8000,
            });
            if (id !== requestRef.current) return;
            const list = res.data?.suggerimenti || [];
            setNotice('');
            setSuggestions(list);
            setHighlight(-1);
            setOpen(list.length > 0);
        } catch (error) {
            if (id === requestRef.current) handleError(error);
        } finally {
            if (id === requestRef.current) setLoading(false);
        }
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setInputValue(val);
        onChange(val);
        if (!attivo) return;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => search(val), DEBOUNCE_MS);
    };

    const handleSelect = async (s: PlaceSuggestion) => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        const id = ++requestRef.current;
        const fallback = s.description || s.main_text;
        setInputValue(fallback);
        onChange(fallback);
        setSuggestions([]);
        setOpen(false);
        setLoading(true);
        try {
            const res = await api.get<PlaceDetails>(`${BASE}/dettaglio/`, {
                params: { place_id: s.place_id, session: session() },
                timeout: 8000,
            });
            if (id !== requestRef.current) return;
            const data = toLocationData(res.data, fallback);
            setInputValue(data.address);
            onChange(data.address);
            onLocationSelect?.(data);
        } catch (error) {
            if (id === requestRef.current) handleError(error);
        } finally {
            // la sessione di Google si chiude col dettaglio: la prossima ricerca ne apre una nuova
            sessionRef.current = '';
            if (id === requestRef.current) setLoading(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (!open || suggestions.length === 0) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlight((h: number) => (h + 1) % suggestions.length);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlight((h: number) => (h <= 0 ? suggestions.length - 1 : h - 1));
        } else if (e.key === 'Enter' && highlight >= 0) {
            e.preventDefault();
            handleSelect(suggestions[highlight]);
        } else if (e.key === 'Escape') {
            setOpen(false);
        }
    };

    const helperText = attivo === false
        ? 'Scrivi l\'indirizzo per intero: la ricerca degli indirizzi non è attiva.'
        : notice || undefined;

    return (
        <Box ref={containerRef} sx={{ position: 'relative', width: '100%' }}>
            <TextField
                fullWidth
                label={label}
                placeholder={attivo === false ? undefined : placeholder}
                value={inputValue}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                disabled={disabled}
                helperText={helperText}
                onFocus={() => { if (suggestions.length > 0) setOpen(true); }}
                slotProps={{
                    htmlInput: attivo
                        ? {
                            role: 'combobox',
                            'aria-autocomplete': 'list',
                            'aria-expanded': open,
                            'aria-controls': listId,
                            'aria-activedescendant': highlight >= 0 ? `${listId}-${highlight}` : undefined,
                            autoComplete: 'off',
                        }
                        : undefined,
                    input: {
                        startAdornment: (
                            <InputAdornment position="start">
                                <LocationOnIcon color={attivo === false ? 'disabled' : 'primary'} />
                            </InputAdornment>
                        ),
                        endAdornment: loading ? (
                            <InputAdornment position="end">
                                <CircularProgress size={20} />
                            </InputAdornment>
                        ) : null,
                    },
                    formHelperText: { sx: { color: 'text.secondary' } },
                }}
            />
            {open && suggestions.length > 0 && (
                <Paper
                    elevation={8}
                    sx={{
                        position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 1300,
                        mt: 0.5, maxHeight: 300, overflow: 'auto', borderRadius: '10px',
                        border: '1px solid', borderColor: 'divider',
                    }}
                >
                    <List dense disablePadding id={listId} role="listbox" aria-label={label}>
                        {suggestions.map((s: PlaceSuggestion, i: number) => (
                            <ListItemButton
                                key={s.place_id}
                                id={`${listId}-${i}`}
                                role="option"
                                aria-selected={i === highlight}
                                selected={i === highlight}
                                onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
                                onClick={() => handleSelect(s)}
                                sx={{ py: 1.25, px: 2, minHeight: 44 }}
                            >
                                <LocationOnIcon sx={{ mr: 1.5, color: 'text.secondary', fontSize: 20 }} />
                                <ListItemText
                                    primary={<Typography variant="body2" noWrap>{s.main_text}</Typography>}
                                    secondary={s.secondary_text
                                        ? <Typography variant="caption" color="text.secondary" noWrap component="span">{s.secondary_text}</Typography>
                                        : undefined}
                                />
                            </ListItemButton>
                        ))}
                    </List>
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        component="div"
                        sx={{ px: 2, py: 0.75, textAlign: 'right', borderTop: '1px solid', borderColor: 'divider' }}
                    >
                        Powered by Google
                    </Typography>
                </Paper>
            )}
        </Box>
    );
}

export default AddressAutocomplete;
