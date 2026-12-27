// Configurazione pubblica dei gusci, dal backend (`GET /api/comunicazione/app/`): indirizzo
// PUBBLICO di ELEFIX (regola zero, §26.0: dal browser mai `ELEFIX_BASE_URL`), slug, stato
// degli add-on App Android e App Desktop. Un solo fetch per caricamento della pagina.

import { API_BASE_URL } from '../env';

export interface ConfigApp {
    elefix_public_base_url: string;
    slug: string;
    android: { stato: string; push: boolean; app_id: string; versione: string };
    desktop: { stato: string; attivo: boolean; app_id: string; versione: string };
    whatsapp: { attivo: boolean };
}

let inCorso: Promise<ConfigApp | null> | null = null;

export function caricaConfigApp(): Promise<ConfigApp | null> {
    if (!inCorso) {
        inCorso = fetch(`${API_BASE_URL}/api/comunicazione/app/`, { credentials: 'omit' })
            .then((r) => (r.ok ? (r.json() as Promise<ConfigApp>) : null))
            .catch(() => {
                inCorso = null; // la prossima volta si riprova
                return null;
            });
    }
    return inCorso;
}

/** Solo per i test. */
export function _azzeraConfigApp() {
    inCorso = null;
}

/** Embed d'installazione servito da ELEFIX (§26.11 e §31.4): una riga, stato gestito da loro. */
export function urlEmbedInstallazione(cfg: ConfigApp | null, guscio: 'android' | 'desktop'): string | null {
    const base = (cfg?.elefix_public_base_url || '').replace(/\/+$/, '');
    const slug = (cfg?.slug || '').trim();
    if (!base || !slug || base.includes('web:8000')) return null;
    return `${base}/api/v1/${guscio === 'android' ? 'push' : 'desktop'}/embed/install-app/${encodeURIComponent(slug)}/`;
}
