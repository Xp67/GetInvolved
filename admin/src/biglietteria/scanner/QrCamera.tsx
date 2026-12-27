// Fotocamera che legge i QR, con html5-qrcode (già nel progetto). Fotocamera
// posteriore, solo formato QR, torcia dove il telefono la offre.

import { useEffect, useId, useRef, useState } from 'react';
import FlashlightOnIcon from '@mui/icons-material/FlashlightOn';
import FlashlightOffIcon from '@mui/icons-material/FlashlightOff';
import NoPhotographyIcon from '@mui/icons-material/NoPhotography';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

interface QrCameraProps {
    onDecode: (text: string) => void;
    /** Ignora le letture (es. mentre si mostra il risultato). */
    paused?: boolean;
}

export default function QrCamera({ onDecode, paused = false }: QrCameraProps) {
    const reactId = useId();
    const baseId = `qr-reader-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const hostRef = useRef<HTMLDivElement>(null);
    const onDecodeRef = useRef(onDecode);
    const pausedRef = useRef(paused);
    const qrRef = useRef<Html5Qrcode | null>(null);
    const [status, setStatus] = useState<'starting' | 'running' | 'error'>('starting');
    const [error, setError] = useState('');
    const [torchSupported, setTorchSupported] = useState(false);
    const [torchOn, setTorchOn] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => { onDecodeRef.current = onDecode; }, [onDecode]);
    useEffect(() => { pausedRef.current = paused; }, [paused]);

    useEffect(() => {
        let disposed = false;
        setStatus('starting');
        setError('');
        if (typeof window !== 'undefined' && !window.isSecureContext) {
            setStatus('error');
            setError('La fotocamera funziona solo su HTTPS. Usa la ricerca per nome o il codice.');
            return;
        }
        // Un elemento nuovo per ogni avvio: lo stop asincrono di un avvio precedente
        // (StrictMode, "Riprova") non deve svuotare quello in uso.
        const host = hostRef.current;
        if (!host) return;
        const el = document.createElement('div');
        el.id = `${baseId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        el.style.width = '100%';
        host.appendChild(el);
        const qr = new Html5Qrcode(el.id, { verbose: false, formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
        qrRef.current = qr;
        const started = qr.start(
            { facingMode: 'environment' },
            {
                fps: 12,
                qrbox: (w: number, h: number) => {
                    const side = Math.max(160, Math.floor(Math.min(w, h) * 0.72));
                    return { width: side, height: side };
                },
            },
            (text) => { if (!pausedRef.current) onDecodeRef.current(text); },
            () => { /* nessun QR in questo fotogramma */ },
        ).then(() => {
            if (disposed) return;
            setStatus('running');
            try {
                const torch = qr.getRunningTrackCameraCapabilities().torchFeature();
                setTorchSupported(torch.isSupported());
            } catch {
                setTorchSupported(false);
            }
        }).catch((err: unknown) => {
            if (disposed) return;
            const msg = String((err as Error)?.message || err || '');
            setStatus('error');
            setError(/permission|NotAllowed/i.test(msg)
                ? 'Permesso fotocamera negato. Consentilo dalle impostazioni del browser e riprova.'
                : 'Fotocamera non disponibile. Usa la ricerca per nome o il codice.');
        });
        return () => {
            disposed = true;
            started.finally(() => {
                const remove = () => el.remove();
                if (qr.isScanning) qr.stop().then(() => qr.clear()).catch(() => {}).finally(remove);
                else remove();
            });
        };
    }, [baseId, attempt]);

    const toggleTorch = async () => {
        const qr = qrRef.current;
        if (!qr) return;
        try {
            await qr.getRunningTrackCameraCapabilities().torchFeature().apply(!torchOn);
            setTorchOn(!torchOn);
        } catch {
            setTorchSupported(false);
        }
    };

    return (
        <div className="sc-cam">
            {/* Video con le proporzioni native: html5-qrcode calcola il riquadro di lettura
                sulle misure dell'elemento, un object-fit lo sfaserebbe. */}
            <div ref={hostRef} className="sc-cam__host" />
            {status === 'running' && !paused && <div className="sc-cam__hint" aria-hidden="true">Inquadra il QR</div>}
            {status === 'starting' && (
                <div className="sc-cam__state" role="status">
                    <div className="sc-spinner" aria-hidden="true" />
                    Avvio fotocamera…
                </div>
            )}
            {status === 'error' && (
                <div className="sc-cam__state">
                    <NoPhotographyIcon aria-hidden="true" />
                    <p data-testid="camera-error">{error}</p>
                    <button type="button" className="sc-btn sc-btn--line" onClick={() => setAttempt(a => a + 1)}>Riprova</button>
                </div>
            )}
            {torchSupported && status === 'running' && (
                <button type="button" className="sc-cam__torch" onClick={toggleTorch} aria-pressed={torchOn}
                    aria-label={torchOn ? 'Spegni torcia' : 'Accendi torcia'}>
                    {torchOn ? <FlashlightOffIcon /> : <FlashlightOnIcon />}
                </button>
            )}
        </div>
    );
}
