// Schermo del gate dei gusci (logica in gate.ts). Montato in cima al sito e al pannello:
// dentro l'app Android o il guscio Windows blocca se l'add-on è stato revocato e, su
// Android, propone l'aggiornamento se ELEFIX ha pubblicato un APK più nuovo.
// Il controllo si ripete ogni 30 minuti: un PC alla cassa resta acceso tutta la sera.

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { caricaConfigApp } from './config';
import {
    daRisposta, endpointGate, leggiCache, risolvi, scriviCache, senzaRete, svuotaCache, TTL_MS,
    type EsitoGate, type Guscio,
} from './gate';
import { inDesktop, nascondiSplash, pluginAndroid, versioneAndroid } from './guscio';

function sessione(): Storage | null {
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
}

function guscioCorrente(): Guscio | null {
    if (versioneAndroid() !== null) return 'android';
    if (inDesktop()) return 'desktop';
    return null;
}

const box: CSSProperties = {
    minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24,
    background: '#f4f5f7', color: '#1d2433', fontFamily: 'inherit',
};
const card: CSSProperties = {
    maxWidth: 380, width: '100%', background: '#fff', borderRadius: 10, padding: 24,
    borderLeft: '3px solid #b3302f', boxShadow: '0 1px 2px rgba(0,0,0,.08)',
};
const bottone: CSSProperties = {
    marginTop: 16, width: '100%', minHeight: 48, border: 0, borderRadius: 4, background: '#1d2433',
    color: '#fff', font: 'inherit', fontWeight: 650, cursor: 'pointer',
};

interface ApkUpdater {
    canInstall(): Promise<{ allowed: boolean }>;
    openInstallSettings(): Promise<void>;
    downloadAndInstall(o: { url: string }): Promise<{ status?: string }>;
    addListener(e: string, cb: (d: { percent: number }) => void): Promise<{ remove: () => Promise<void> }>;
}

/** "Aggiorna l'app": download dentro l'app se il guscio ha ApkUpdater (§26.14), altrimenti
 *  una navigazione vera verso l'APK, mai `window.open(url, "_system")` (non fa nulla). */
function Aggiorna({ apkUrl, onFatto }: { apkUrl: string; onFatto: () => void }) {
    const [percentuale, setPercentuale] = useState<number | null>(null);
    const [errore, setErrore] = useState('');
    const updater = pluginAndroid<ApkUpdater>('ApkUpdater');

    const aggiorna = async () => {
        setErrore('');
        if (!updater) {
            window.location.href = apkUrl;
            return;
        }
        try {
            const { allowed } = await updater.canInstall();
            if (!allowed) {
                await updater.openInstallSettings();
                setErrore('Consenti a questa app di installare aggiornamenti, poi torna qui e tocca di nuovo «Aggiorna».');
                return;
            }
            setPercentuale(0);
            const h = await updater.addListener('apkDownloadProgress', (d) => setPercentuale(d.percent));
            try {
                const r = await updater.downloadAndInstall({ url: apkUrl });
                if (r?.status === 'permission_required') setErrore('Serve il permesso di installare: riprova.');
            } finally {
                await h.remove();
            }
        } catch {
            setErrore('Download non riuscito. Puoi scaricarlo anche da qui:');
        } finally {
            setPercentuale(null);
        }
    };

    return (
        <div style={box} role="alertdialog" aria-labelledby="gate-titolo">
            <div style={{ ...card, borderLeftColor: '#2f4fd6' }}>
                <h1 id="gate-titolo" style={{ fontSize: 20, margin: '0 0 8px' }}>C'è una nuova versione dell'app</h1>
                <p style={{ margin: 0 }}>Aggiornala per continuare: ci vuole un minuto.</p>
                <button type="button" style={bottone} onClick={aggiorna} disabled={percentuale !== null}>
                    {percentuale === null ? 'Aggiorna' : percentuale < 0 ? 'Download…' : `Download ${percentuale}%`}
                </button>
                {errore && <p role="alert" style={{ marginTop: 12 }}>{errore}</p>}
                <p style={{ marginTop: 12, fontSize: 12, wordBreak: 'break-all', color: '#4a5568' }}>{apkUrl}</p>
                <button type="button" style={{ ...bottone, background: 'transparent', color: '#1d2433', border: '1px solid #c5cbd6' }}
                    onClick={onFatto}>L'ho già aggiornata</button>
            </div>
        </div>
    );
}

interface PropsGate {
    children: ReactNode;
    /** Senza rete e senza cache non bloccare (lo scanner all'ingresso lavora offline). */
    consentiSenzaRete?: boolean;
}

export default function GuscioGate({ children, consentiSenzaRete = false }: PropsGate) {
    // SPA senza render lato server: la User-Agent si può leggere subito, così nel browser i
    // figli escono al primo render (nessun passaggio in più prima di redirect e pagine).
    const [esito, setEsito] = useState<EsitoGate | 'attesa'>(() => (guscioCorrente() ? 'attesa' : { kind: 'ok' }));

    useEffect(() => {
        const g = guscioCorrente();
        nascondiSplash();
        if (!g) return;
        let annullato = false;
        let timer: number | undefined;
        const installata = versioneAndroid();

        void caricaConfigApp().then((cfg) => {
            if (annullato) return;
            if (!cfg?.elefix_public_base_url || !cfg.slug) {
                setEsito({ kind: 'ok' }); // istanza senza ELEFIX (sviluppo): niente da verificare
                return;
            }
            const endpoint = endpointGate(g, cfg.elefix_public_base_url, cfg.slug);
            const verifica = async () => {
                const cache = leggiCache(g, sessione());
                if (cache && !annullato) setEsito(risolvi(g, cache, installata));
                try {
                    const r = await fetch(endpoint, { cache: 'no-store', credentials: 'omit' });
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    const fresco = daRisposta(await r.json());
                    scriviCache(g, fresco, sessione());
                    if (!annullato) setEsito(risolvi(g, fresco, installata));
                } catch {
                    if (annullato) return;
                    const e = senzaRete(g, cache, installata, endpoint);
                    setEsito(consentiSenzaRete && e.kind === 'bloccato' && e.reason === 'unreachable' ? { kind: 'ok' } : e);
                }
            };
            void verifica();
            timer = window.setInterval(() => void verifica(), TTL_MS);
        });
        return () => {
            annullato = true;
            if (timer) window.clearInterval(timer);
        };
    }, [consentiSenzaRete]);

    if (esito === 'attesa') {
        return <div style={box} role="status" aria-live="polite">Verifica dell'app in corso…</div>;
    }
    const riprova = () => {
        svuotaCache(sessione());
        window.location.reload();
    };
    if (esito.kind === 'aggiorna') return <Aggiorna apkUrl={esito.apkUrl} onFatto={riprova} />;
    if (esito.kind === 'bloccato') {
        const nome = esito.guscio === 'android' ? 'App Android' : 'App Desktop';
        const irraggiungibile = esito.reason === 'unreachable';
        return (
            <div style={box} role="alertdialog" aria-labelledby="gate-titolo">
                <div style={card}>
                    <p style={{ margin: 0, fontSize: 12, fontWeight: 650, color: '#4a5568' }}>{nome}</p>
                    <h1 id="gate-titolo" style={{ fontSize: 20, margin: '4px 0 8px' }}>
                        {irraggiungibile ? "Impossibile verificare l'app" : 'App disattivata'}
                    </h1>
                    {irraggiungibile ? (
                        <>
                            <p style={{ margin: 0 }}>Al primo avvio l'app deve verificare di essere attiva e il server non ha risposto. Controlla la connessione e riprova.</p>
                            {/* §26.0: dire quale indirizzo non ha risposto */}
                            <p style={{ marginTop: 8, fontSize: 12, wordBreak: 'break-all', color: '#4a5568' }}>Non risponde: {esito.endpoint}</p>
                        </>
                    ) : (
                        <>
                            <p style={{ margin: 0 }}>L'app installata è bloccata finché il servizio non viene riattivato. Il sito resta aperto dal browser.</p>
                            <p style={{ marginTop: 8, fontSize: 12, color: '#4a5568' }}>stato: {esito.status || 'sconosciuto'}{esito.reason && esito.reason !== esito.status ? ` · ${esito.reason}` : ''}</p>
                        </>
                    )}
                    <button type="button" style={bottone} onClick={riprova}>Riprova</button>
                </div>
            </div>
        );
    }
    return <>{children}</>;
}
