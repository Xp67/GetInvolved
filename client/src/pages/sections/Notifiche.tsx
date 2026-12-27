// Profilo → "Notifiche e app": consenso WhatsApp (add-on §18) e app Android (add-on §26).
// Senza add-on la sezione dice soltanto che tutto arriva per email e sul sito.

import { useEffect, useState } from 'react';
import WhatsAppConsenso from '../../comunicazione/WhatsAppConsenso';
import { caricaConfigApp, urlEmbedInstallazione, type ConfigApp } from '@shared/elefixApp/config';
import { inAppAndroid } from '@shared/elefixApp/guscio';

interface Props {
    profile?: { phone_number?: string };
}

export default function Notifiche({ profile }: Props) {
    const [cfg, setCfg] = useState<ConfigApp | null>(null);
    const [nellApp, setNellApp] = useState(false);

    useEffect(() => {
        setNellApp(inAppAndroid()); // in effect: la User-Agent si legge dopo il mount
        void caricaConfigApp().then(setCfg);
    }, []);

    // L'embed di ELEFIX gestisce da sé "non attiva / in preparazione / scarica" (§26.11).
    const embed = cfg?.android.app_id && !nellApp ? urlEmbedInstallazione(cfg, 'android') : null;

    return (
        <div className="acc-stack-lg">
            <header>
                <h1 className="acc-h1">Notifiche e app</h1>
                <p className="acc-lead">Come ti avvisiamo della festa: conferme, promemoria, cambi d'orario o d'ingresso.</p>
            </header>
            <WhatsAppConsenso origine="profilo" numeroIniziale={profile?.phone_number || ''} />
            {nellApp && cfg?.android.push && (
                <p className="acc-muted" data-testid="push-attive">Stai usando l'app: le notifiche arrivano anche qui, se le hai permesse.</p>
            )}
            {embed && (
                <section aria-labelledby="app-titolo">
                    <h2 id="app-titolo" className="acc-h3">L'app per Android</h2>
                    <p className="acc-muted">Biglietti a portata di mano e una notifica quando il cancello apre.</p>
                    <iframe className="acc-embed" src={embed} title="Installa l'app per Android" loading="lazy" />
                </section>
            )}
        </div>
    );
}
