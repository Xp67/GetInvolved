import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Alert, Box, Button, Checkbox, CircularProgress, Collapse, Dialog, DialogActions, DialogContent, DialogContentText,
    DialogTitle, FormControlLabel, IconButton, Radio, RadioGroup, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import api from '../../api';
import { checkout, getOffer, validatePrCode, PR_REASON_MESSAGES } from '../../biglietteria/api';
import {
    OFFER_STALE_CODES, getTierChange, shouldKeepIdempotencyKey, toApiProblem, type ApiProblem, type TierChange,
} from '../../biglietteria/errors';
import { formatCents, newIdempotencyKey, saleStartText } from '../../biglietteria/format';
import { hasUsableSession, useBiglietteriaConfig } from '../../biglietteria/hooks';
import { readPrCode, safeLocalStorage } from '../../biglietteria/prCode';
import {
    buildCheckoutRequest, clampToOffer, clearDraft, emptySelection, hasErrors, isBuyable, loadDraft, maxSelectable,
    moveCategory, nameKey, safeSessionStorage, saveDraft, setHolderName, setQuantity, subtotalCents, totalQuantity,
    validateSelection, HOLDER_NAME_MAX, type Selection, type SelectionErrors,
} from '../../biglietteria/selection';
import type { Offer, OfferCategory, PrValidation } from '../../biglietteria/types';
import PendingOrdersNotice, { pendingOrderIds } from './PendingOrdersNotice';
// --- add-on documenti: bonifico e fattura al checkout ---
import FatturaForm from '../../documenti/FatturaForm';
import {
    erroriDalServer, fatturaVuota, haErrori, normalizzaFattura, validaFattura, type DatiFattura, type ErroriFattura,
} from '../../documenti/fattura';
// --- fine add-on documenti ---

interface Props {
    eventId: number;
    /** Dove tornare dopo login o registrazione (di solito /biglietti). */
    returnPath?: string;
    /** Avvisa chi contiene il blocco quando l'offerta è caricata (es. il prezzo per la barra del telefono). */
    onOffer?: (offer: Offer) => void;
}

const STATE_TEXT: Record<string, string> = {
    waiting: 'Prossima fascia',
    sold_out: 'Esaurita',
    not_started: 'Non ancora in vendita',
    ended: 'Vendita chiusa',
};

/**
 * Acquisto dalla pagina evento: fasce dell'offerta, quantità, titolari,
 * codice PR, poi checkout e passaggio alla pagina d'ordine per pagare.
 */
export default function TicketPurchase({ eventId, returnPath, onOffer }: Props) {
    const navigate = useNavigate();
    const config = useBiglietteriaConfig();
    const [offer, setOffer] = useState<Offer | null>(null);
    const [offerProblem, setOfferProblem] = useState<ApiProblem | null>(null);
    const [restored, setRestored] = useState(false);
    const [sel, setSel] = useState<Selection>(() => {
        const draft = loadDraft(eventId, safeSessionStorage());
        if (draft) return draft;
        return emptySelection(readPrCode(safeLocalStorage()));
    });
    const [errors, setErrors] = useState<SelectionErrors>({ names: {} });
    const [problem, setProblem] = useState<ApiProblem | null>(null);
    const [prError, setPrError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [tierChange, setTierChange] = useState<TierChange | null>(null);
    const [prPreview, setPrPreview] = useState<PrValidation | null>(null);
    const [prChecking, setPrChecking] = useState(false);
    const [profileName, setProfileName] = useState('');
    // --- add-on documenti ---
    const [metodo, setMetodo] = useState<'carta' | 'bonifico'>('carta');
    const [vuoleFattura, setVuoleFattura] = useState(false);
    const [fattura, setFattura] = useState<DatiFattura>(() => fatturaVuota());
    const [fatturaErrors, setFatturaErrors] = useState<ErroriFattura>({});
    const bonificoOk = !!config?.bonifico_available;
    const metodoScelto = bonificoOk ? metodo : 'carta';
    // --- fine add-on documenti ---
    const keyRef = useRef<{ key: string; fingerprint: string } | null>(null);
    const loggedIn = hasUsableSession();
    const problemRef = useRef<HTMLDivElement>(null);
    const onOfferRef = useRef(onOffer);
    useEffect(() => { onOfferRef.current = onOffer; });

    const loadOffer = useCallback(async () => {
        try {
            const o = await getOffer(eventId);
            setOffer(o);
            onOfferRef.current?.(o);
            setOfferProblem(null);
            setSel((s) => clampToOffer(s, o));
            return o;
        } catch (err) {
            setOfferProblem(toApiProblem(err));
            return null;
        }
    }, [eventId]);

    useEffect(() => {
        loadOffer();
    }, [loadOffer]);

    // Selezione ritrovata dopo il login: avvisare l'utente.
    useEffect(() => {
        if (loadDraft(eventId, safeSessionStorage())) setRestored(true);
    }, [eventId]);

    // Nome dell'account, per proporlo come primo titolare.
    useEffect(() => {
        if (!loggedIn) return;
        api.get('/api/user/profile/')
            .then((r: { data: { first_name?: string; last_name?: string } }) => {
                setProfileName(`${r.data.first_name ?? ''} ${r.data.last_name ?? ''}`.trim());
            })
            .catch(() => undefined);
    }, [loggedIn]);

    // Anteprima dello sconto PR (se l'endpoint del programma PR c'è).
    useEffect(() => {
        const code = sel.codicePr.trim();
        setPrPreview(null);
        if (!code) { setPrChecking(false); return undefined; }
        const ctrl = new AbortController();
        setPrChecking(true);
        const t = setTimeout(() => {
            validatePrCode(code.toUpperCase(), eventId, ctrl.signal).then((v) => {
                if (ctrl.signal.aborted) return;
                setPrPreview(v);
                setPrChecking(false);
            });
        }, 400);
        return () => { clearTimeout(t); ctrl.abort(); };
    }, [sel.codicePr, eventId]);

    const total = totalQuantity(sel);
    const subtotal = offer ? subtotalCents(sel, offer) : 0;

    const sortedCats = useMemo(() => {
        if (!offer) return [];
        // prima le fasce in sequenza (per gruppo), poi le categorie indipendenti
        return [...offer.categories].sort((a, b) =>
            Number(!a.tier_group) - Number(!b.tier_group)
            || a.tier_group.localeCompare(b.tier_group)
            || a.sort_order - b.sort_order);
    }, [offer]);

    const changeQty = (cat: OfferCategory, delta: number) => {
        if (!offer) return;
        setSel((s) => {
            const current = s.quantities[cat.id] ?? 0;
            const max = maxSelectable(cat, s, offer);
            const next = Math.max(0, Math.min(max, current + delta));
            let ns = setQuantity(s, cat.id, next);
            if (totalQuantity(s) === 0 && next > 0 && profileName && !ns.names[cat.id][0]) {
                ns = setHolderName(ns, cat.id, 0, profileName);
            }
            return ns;
        });
        setProblem(null);
        setErrors((e) => ({ ...e, general: undefined }));
    };

    const goToAuth = (path: '/login' | '/register') => {
        saveDraft(eventId, sel, safeSessionStorage());
        navigate(`${path}?redirect=${encodeURIComponent(returnPath ?? '/biglietti')}`);
    };

    const submit = async (selection: Selection = sel) => {
        if (!offer || submitting) return;
        const v = validateSelection(selection, offer);
        setErrors(v);
        setProblem(null);
        setPrError('');
        if (hasErrors(v)) {
            const first = Object.keys(v.names)[0];
            if (first) document.getElementById(`holder-${first.replace(':', '-')}`)?.focus();
            return;
        }
        const erroriFattura = vuoleFattura ? validaFattura(fattura) : {};
        setFatturaErrors(erroriFattura);
        if (haErrori(erroriFattura)) {
            document.getElementById(`fattura-${Object.keys(erroriFattura)[0]}`)?.focus();
            return;
        }
        if (!hasUsableSession()) { goToAuth('/login'); return; }

        const extra = {
            ...(metodoScelto === 'bonifico' ? { metodo: 'bonifico' as const } : {}),
            ...(vuoleFattura ? { fattura: normalizzaFattura(fattura) } : {}),
        };
        // Stessa chiave solo se si ripete lo stesso tentativo (doppio clic, rete caduta).
        const fingerprint = JSON.stringify({ ...buildCheckoutRequest(eventId, selection, ''), metodo: metodoScelto });
        if (!keyRef.current || keyRef.current.fingerprint !== fingerprint) {
            keyRef.current = { key: newIdempotencyKey(), fingerprint };
        }
        // Se il server ci rimanda al login, la selezione resta.
        saveDraft(eventId, selection, safeSessionStorage());
        setSubmitting(true);
        try {
            const res = await checkout({ ...buildCheckoutRequest(eventId, selection, keyRef.current.key), ...extra });
            keyRef.current = null;
            clearDraft(eventId, safeSessionStorage());
            navigate(`/ordini/${res.order.id}`, { state: { checkout: res } });
        } catch (err) {
            const p = toApiProblem(err);
            if (!shouldKeepIdempotencyKey(p)) keyRef.current = null;
            handleProblem(p);
        } finally {
            setSubmitting(false);
        }
    };

    const handleProblem = (problemIn: ApiProblem) => {
        let p = problemIn;
        if (p.code === 'unauthorized') { goToAuth('/login'); return; }
        if (p.code === 'tier_changed') {
            const tc = getTierChange(p);
            if (tc) { setTierChange(tc); loadOffer(); return; }
        }
        if (p.code === 'fattura_non_valida') {
            const e = erroriDalServer(p.data);
            setFatturaErrors(e);
            setVuoleFattura(true);
            setTimeout(() => document.getElementById(`fattura-${Object.keys(e)[0] ?? 'denominazione'}`)?.focus(), 0);
            return;
        }
        if (p.code === 'codice_pr_invalid') {
            setPrError(p.message);
            document.getElementById('codice-pr')?.focus();
            return;
        }
        if (p.code === 'idempotency_mismatch') {
            // La chiave del tentativo precedente non vale per questo carrello: già scartata
            // (keyRef = null). Nessun nuovo invio automatico, ci pensa l'utente.
            p = { ...p, message: 'Il carrello è cambiato rispetto al tentativo precedente. Controlla la scelta e premi di nuovo per continuare.' };
        }
        if (p.code === 'max_per_order' && offer && typeof p.data.max_per_order === 'number') {
            const max = p.data.max_per_order;
            setOffer({ ...offer, max_tickets_per_order: max });
        }
        setProblem(p);
        if (OFFER_STALE_CODES.has(p.code)) loadOffer();
        setTimeout(() => problemRef.current?.focus(), 0);
    };

    const acceptTierChange = () => {
        if (!tierChange) return;
        const moved = moveCategory(sel, tierChange.category, tierChange.current.id);
        setSel(moved);
        setTierChange(null);
        keyRef.current = null; // nuovo tentativo, nuova chiave
        submit(moved);
    };

    // --- render ---

    if (offerProblem && !offer) {
        return (
            <Alert severity={offerProblem.status === 404 ? 'info' : 'error'}
                action={offerProblem.status !== 404 ? <Button color="inherit" onClick={loadOffer} sx={{ minHeight: 44 }}>Riprova</Button> : undefined}>
                {offerProblem.status === 404 ? 'La vendita dei biglietti per questo evento non è ancora aperta.' : 'Non riesco a caricare i biglietti. Controlla la connessione.'}
            </Alert>
        );
    }
    if (!offer) {
        return (
            <Stack spacing={1.5} role="status" aria-label="Caricamento biglietti">
                <Skeleton variant="rounded" height={72} />
                <Skeleton variant="rounded" height={72} />
            </Stack>
        );
    }

    const canBuyAnything = offer.sales_open && offer.categories.some(isBuyable);
    const chosen = sortedCats.filter((c) => (sel.quantities[c.id] ?? 0) > 0);
    const prValid = prPreview?.valid ? prPreview : null;
    // Abbonamento Booking ELEFIX: solo fasce "all'ingresso" = si prenota, niente pagamento online
    const soloIngresso = chosen.length > 0 && chosen.every((c) => c.payment_mode === 'door');
    // Le fasce "all'ingresso" non si pagano con bonifico: il backend lo ignora, qui non si offre
    const bonificoScelto = metodoScelto === 'bonifico' && !soloIngresso;
    const submitLabel = submitting ? 'Prenoto i posti…' : total === 0 ? 'Scegli i biglietti'
        : soloIngresso ? 'Prenota, paghi all’ingresso'
        : bonificoScelto ? 'Prenota e paga con bonifico' : 'Vai al pagamento';
    const ticketsLabel = `${total} ${total === 1 ? 'biglietto' : 'biglietti'}`;

    // Impaginazione (docs/tavole/Biglietti-*.dc.html): a sinistra fasce, nomi e codice PR;
    // a destra il riepilogo come un biglietto con la linea perforata, fermo scorrendo.
    // Sul telefono il pulsante del riepilogo lascia il posto alla barra fissa in basso
    // (totale + "Vai al pagamento"), che invia lo stesso modulo.
    return (
        <Box component="form" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="Acquisto biglietti"
            className={`tp${canBuyAnything ? ' tp--barra' : ''}`}>
            <div className="tp-scelta">
                <h2 className="vetrina-sottotitolo tp-titolo">Scegli i biglietti</h2>
                {restored && total > 0 && (
                    <Alert severity="info" onClose={() => setRestored(false)}>
                        Abbiamo ritrovato la tua selezione. Controlla e continua.
                    </Alert>
                )}
                {!offer.sales_open && <Alert severity="info">Le vendite per questo evento sono chiuse.</Alert>}
                {offer.sales_open && offer.sold_out && <Alert severity="warning">Sold out: i biglietti sono finiti.</Alert>}

                <ul className="tp-fasce">
                    {sortedCats.map((cat) => (
                        <CategoryRow
                            key={cat.id}
                            cat={cat}
                            qty={sel.quantities[cat.id] ?? 0}
                            max={maxSelectable(cat, sel, offer)}
                            currency={config?.currency}
                            onChange={(d) => changeQty(cat, d)}
                        />
                    ))}
                </ul>

                {canBuyAnything && offer.max_tickets_per_order > 0 && (
                    <p className="tp-nota">Massimo {offer.max_tickets_per_order} biglietti per ordine.</p>
                )}

                {total > 0 && (
                    <div className="tp-nomi">
                        <h3 className="tp-sottotitolo">Nomi sui biglietti</h3>
                        <p className="tp-nota">Ogni biglietto è nominativo: scrivi nome e cognome di chi entrerà.</p>
                        <div className="tp-nomi__campi">
                            {chosen.flatMap((c) =>
                                Array.from({ length: sel.quantities[c.id] }, (_, i) => {
                                    const k = nameKey(c.id, i);
                                    return (
                                        <TextField
                                            key={k}
                                            id={`holder-${c.id}-${i}`}
                                            label={`Biglietto ${i + 1} · ${c.name}`}
                                            placeholder="Nome e cognome"
                                            value={sel.names[c.id]?.[i] ?? ''}
                                            onChange={(e) => {
                                                setSel((s) => setHolderName(s, c.id, i, e.target.value));
                                                if (errors.names[k]) setErrors((er) => { const n = { ...er.names }; delete n[k]; return { ...er, names: n }; });
                                            }}
                                            error={!!errors.names[k]}
                                            helperText={errors.names[k]}
                                            required
                                            fullWidth
                                            autoComplete={i === 0 ? 'name' : 'off'}
                                            slotProps={{ htmlInput: { maxLength: HOLDER_NAME_MAX + 10 } }}
                                        />
                                    );
                                }))}
                        </div>
                    </div>
                )}

                {canBuyAnything && (
                    <div className="tp-pr">
                        <TextField
                            id="codice-pr"
                            label="Codice PR (facoltativo)"
                            value={sel.codicePr}
                            onChange={(e) => { setSel((s) => ({ ...s, codicePr: e.target.value.toUpperCase() })); setPrError(''); }}
                            fullWidth
                            error={!!prError || prPreview?.valid === false}
                            helperText={prHelper(prError, prPreview, prChecking, sel.codicePr)}
                            slotProps={{
                                htmlInput: { autoCapitalize: 'characters', autoCorrect: 'off', spellCheck: false, maxLength: 40 },
                                input: { startAdornment: <LocalOfferOutlinedIcon sx={{ mr: 1, color: 'text.secondary' }} aria-hidden /> },
                            }}
                        />
                    </div>
                )}

                {/* --- add-on documenti --- */}
                {canBuyAnything && total > 0 && bonificoOk && !soloIngresso && (
                    <div className="tp-metodo">
                        <h3 className="tp-sottotitolo" id="tp-metodo-titolo">Come paghi</h3>
                        <RadioGroup aria-labelledby="tp-metodo-titolo" value={metodo}
                            onChange={(e) => setMetodo(e.target.value as 'carta' | 'bonifico')}>
                            <FormControlLabel value="carta" control={<Radio />} label="Carta, subito online" />
                            <FormControlLabel value="bonifico" control={<Radio />}
                                label={`Bonifico bancario: i posti restano tuoi per ${config?.bonifico_days ?? 3} giorni`} />
                        </RadioGroup>
                        {metodo === 'bonifico' && (
                            <p className="tp-nota">I biglietti arrivano quando il bonifico ci raggiunge: nel prossimo passo trovi IBAN e causale.</p>
                        )}
                    </div>
                )}
                {canBuyAnything && total > 0 && (
                    <div className="tp-fattura">
                        <FormControlLabel
                            control={<Checkbox checked={vuoleFattura} onChange={(e) => setVuoleFattura(e.target.checked)} />}
                            label="Mi serve la fattura"
                        />
                        <Collapse in={vuoleFattura} unmountOnExit>
                            <Box sx={{ pt: 1 }}>
                                <FatturaForm value={fattura} errors={fatturaErrors} onChange={(next, campo) => {
                                    setFattura(next);
                                    if (fatturaErrors[campo]) setFatturaErrors((e) => { const n = { ...e }; delete n[campo]; return n; });
                                }} />
                            </Box>
                        </Collapse>
                    </div>
                )}
                {/* --- fine add-on documenti --- */}
            </div>

            <aside className="tp-ordine gi-stub" aria-labelledby="tp-ordine-titolo">
                <div className="gi-stub__main tp-ordine__righe">
                    <h2 id="tp-ordine-titolo" className="tp-ordine__titolo">Il tuo ordine</h2>
                    {chosen.length === 0 ? (
                        <p className="tp-nota">Nessun biglietto scelto: aggiungine uno dalle fasce.</p>
                    ) : (
                        <ul className="tp-ordine__lista">
                            {chosen.map((c) => (
                                <li key={c.id}>
                                    <span>{sel.quantities[c.id]} × {c.name}</span>
                                    <span>{formatCents(sel.quantities[c.id] * c.price_cents, config?.currency)}</span>
                                </li>
                            ))}
                            {prValid && (
                                <li className="tp-ordine__sconto">
                                    <span>Codice {sel.codicePr.trim().toUpperCase()}</span>
                                    <span>sconto {prValid.discount.label}</span>
                                </li>
                            )}
                        </ul>
                    )}
                </div>
                <div className="gi-stub__tear" aria-hidden="true"></div>
                <div className="gi-stub__foot tp-ordine__piede">
                    <p className="tp-ordine__totale">
                        <span>{prValid ? 'Totale prima dello sconto' : 'Totale'}</span>
                        <strong>{formatCents(subtotal, config?.currency)}</strong>
                    </p>
                    {prValid && <p className="tp-nota">Lo sconto si applica al passo successivo, prima di pagare.</p>}

                    {errors.general && <Alert severity="warning">{errors.general}</Alert>}
                    {problem && (
                        <Alert severity={problem.status === 409 ? 'warning' : 'error'} ref={problemRef} tabIndex={-1} role="alert">
                            {problem.message}
                            {OFFER_STALE_CODES.has(problem.code) && ' Abbiamo aggiornato la disponibilità qui sopra.'}
                            {problem.code === 'too_many_pending' && (
                                <PendingOrdersNotice
                                    orderIds={pendingOrderIds(problem.data)}
                                    onAllClosed={() => { setProblem(null); loadOffer(); }}
                                />
                            )}
                        </Alert>
                    )}

                    {canBuyAnything && (
                        loggedIn ? (
                            <Button
                                type="submit"
                                variant="contained"
                                size="large"
                                fullWidth
                                className="tp-ordine__invia"
                                disabled={submitting || total === 0}
                                startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
                                sx={{ minHeight: 56, fontWeight: 800, fontSize: '1.0625rem' }}
                            >
                                {submitLabel}
                            </Button>
                        ) : (
                            <Box>
                                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                                    Per comprare serve un account: i biglietti saranno tuoi e li ritrovi in «I miei biglietti».
                                    La selezione resta salvata.
                                </Typography>
                                <Stack direction={{ xs: 'column', sm: 'row', md: 'column' }} spacing={1.5}>
                                    <Button variant="contained" fullWidth onClick={() => goToAuth('/login')} sx={{ minHeight: 48, textTransform: 'none', fontWeight: 700 }}>
                                        Accedi per continuare
                                    </Button>
                                    <Button variant="outlined" fullWidth onClick={() => goToAuth('/register')} sx={{ minHeight: 48, textTransform: 'none' }}>
                                        Crea un account
                                    </Button>
                                </Stack>
                            </Box>
                        )
                    )}

                    {canBuyAnything && (
                        <p className="tp-nota tp-ordine__tempo">
                            {bonificoScelto
                                ? `Dopo questo passo i posti restano tuoi per ${config?.bonifico_days ?? 3} giorni, il tempo di fare il bonifico.`
                                : `Dopo questo passo i posti restano tuoi per ${config?.reservation_minutes ?? 30} minuti mentre paghi.`}
                        </p>
                    )}
                </div>
            </aside>

            {canBuyAnything && (
                <div className="gi-barra-acquisto gi-barra-acquisto--strappo" data-testid="barra-pagamento">
                    <div className="gi-barra-acquisto__testo">
                        <span className="gi-barra-acquisto__etichetta">Totale, {ticketsLabel}</span>
                        <span className="gi-barra-acquisto__prezzo">{formatCents(subtotal, config?.currency)}</span>
                    </div>
                    <Button
                        type="submit"
                        variant="contained"
                        className="gi-barra-acquisto__azione"
                        disabled={submitting || total === 0}
                        sx={{ minHeight: 52, fontWeight: 800, fontSize: '1rem' }}
                    >
                        {submitLabel}
                    </Button>
                </div>
            )}

            <Dialog open={!!tierChange} onClose={() => setTierChange(null)} aria-labelledby="tier-title">
                <DialogTitle id="tier-title">La fascia di prezzo è cambiata</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        Mentre sceglievi, la fascia selezionata è terminata. Ora è in vendita
                        {' '}<strong>{tierChange?.current.name}</strong> a <strong>{formatCents(tierChange?.current.price_cents ?? 0, config?.currency)}</strong> a biglietto.
                    </DialogContentText>
                    <DialogContentText sx={{ mt: 1 }}>Vuoi continuare con la nuova fascia? I nomi dei titolari restano.</DialogContentText>
                </DialogContent>
                <DialogActions sx={{ p: 2, flexWrap: 'wrap', gap: 1 }}>
                    <Button onClick={() => setTierChange(null)} sx={{ minHeight: 44 }}>No, ci ripenso</Button>
                    <Button onClick={acceptTierChange} variant="contained" sx={{ minHeight: 44 }} autoFocus>
                        Sì, continua a {formatCents(tierChange?.current.price_cents ?? 0, config?.currency)}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

function prHelper(prError: string, preview: PrValidation | null, checking: boolean, code: string): string {
    if (prError) return prError;
    if (!code.trim()) return 'Se un PR ti ha dato un codice, scrivilo qui.';
    if (checking) return 'Controllo il codice…';
    if (preview?.valid) return `Codice valido: sconto ${preview.discount.label}.`;
    if (preview && !preview.valid) return PR_REASON_MESSAGES[preview.reason] ?? 'Codice non valido.';
    return 'Il codice verrà verificato al passo successivo.';
}

function CategoryRow({ cat, qty, max, currency, onChange }: {
    cat: OfferCategory; qty: number; max: number; currency?: string; onChange: (delta: number) => void;
}) {
    const buyable = isBuyable(cat);
    const soldOut = cat.state === 'sold_out' || (cat.on_sale && cat.remaining <= 0);
    const labelId = `cat-${cat.id}-name`;
    let stato: string;
    if (buyable) stato = cat.remaining <= 10 ? `In vendita, ultimi ${cat.remaining}` : `In vendita, restano ${cat.remaining}`;
    else if (soldOut) stato = 'Esaurita';
    else stato = (cat.state === 'not_started' && saleStartText(cat.sale_start)) || (STATE_TEXT[cat.state] ?? 'Non disponibile');
    const variant = buyable ? 'vendita' : soldOut || cat.state === 'ended' ? 'finita' : 'prossima';
    return (
        <li className={`tp-fascia tp-fascia--${variant}`}>
            <div className="tp-fascia__nome">
                <p id={labelId} className="tp-fascia__titolo">{cat.name}</p>
                <p className="tp-fascia__stato">{stato}</p>
                {cat.payment_mode === 'door' && (
                    <p className="tp-fascia__ingresso" data-testid={`ingresso-${cat.id}`}>Prenoti ora, paghi all’ingresso</p>
                )}
                {cat.description && <p className="tp-fascia__descrizione">{cat.description}</p>}
            </div>
            <p className="tp-fascia__prezzo">{formatCents(cat.price_cents, currency)}</p>
            {buyable ? (
                <div className="tp-fascia__quanti" role="group" aria-labelledby={labelId}>
                    <IconButton
                        onClick={() => onChange(-1)} disabled={qty === 0}
                        aria-label={`Togli un biglietto ${cat.name}`}
                        className="tp-fascia__passo"
                    >
                        <RemoveIcon />
                    </IconButton>
                    <span className="tp-fascia__qta" aria-live="polite" aria-label={`${qty} biglietti ${cat.name}`}>{qty}</span>
                    <IconButton
                        onClick={() => onChange(1)} disabled={qty >= max}
                        aria-label={`Aggiungi un biglietto ${cat.name}`}
                        className="tp-fascia__passo"
                    >
                        <AddIcon />
                    </IconButton>
                </div>
            ) : <span className="tp-fascia__vuoto" aria-hidden="true" />}
        </li>
    );
}
