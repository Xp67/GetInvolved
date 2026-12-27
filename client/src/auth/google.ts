// "Accedi con Google" tramite il broker SSO di ELEFIX (guida §29) e rientro nell'app Android
// (§29.12). Il pulsante è un semplice link: navigazione top-level verso ELEFIX, nessuna fetch.
//
// Giro nel browser: ELEFIX → Google → ELEFIX → /api/v1/auth/social/complete/ → /accesso-google
// con un codice monouso nel fragment, che la pagina scambia con i token JWT.
//
// Dentro l'app Android il giro gira in Chrome (Google rifiuta l'OAuth in una WebView): prima di
// partire si genera un verifier (in localStorage: Android può uccidere l'app mentre Chrome è in
// primo piano), si mette la sua S256 nel `next` come `elefix_app=<challenge>` e Chrome viene
// rimandato a `<applicationId>://auth/social?code=…`; il plugin App lo consegna all'app, che
// apre `/api/v1/auth/social/app/?code=&v=<verifier>`. Sugli APK senza il plugin App il
// marcatore NON si mette: Chrome finirebbe su uno schema che nessuno gestisce.

import { API_BASE_URL } from '@shared/env';
import { inAppAndroid, pluginAndroid } from '@shared/elefixApp/guscio';

export interface ConfigGoogle {
    enabled: boolean;
    base_url: string;
    providers: string[];
    slug: string;
    app_handoff: boolean;
}

const CHIAVE_VERIFIER = 'gi-sso-app-verifier';
const CHIAVE_CONSUMATO = 'gi-sso-app-consumato';
export const PARAM_HANDOFF = 'elefix_app';

let config: Promise<ConfigGoogle | null> | null = null;

export function caricaConfigGoogle(): Promise<ConfigGoogle | null> {
    if (!config) {
        config = fetch(`${API_BASE_URL}/api/v1/auth/social/config/`, { credentials: 'omit' })
            .then((r) => (r.ok ? (r.json() as Promise<ConfigGoogle>) : null))
            .catch(() => {
                config = null;
                return null;
            });
    }
    return config;
}

export function _azzeraConfigGoogle() {
    config = null;
}

export function googleDisponibile(cfg: ConfigGoogle | null): cfg is ConfigGoogle {
    return !!(cfg?.enabled && cfg.base_url && cfg.slug && (cfg.providers || []).includes('google'));
}

/** Link del pulsante (§29.5). `next` è il percorso interno dove tornare dopo l'accesso. */
export function linkGoogle(cfg: ConfigGoogle, next: string, challenge: string | null = null): string {
    const base = cfg.base_url.endsWith('/') ? cfg.base_url : `${cfg.base_url}/`;
    const q = new URLSearchParams({ audience: 'instance', slug: cfg.slug, next: nextConHandoff(next, challenge) });
    return `${base}google/init/?${q.toString()}`;
}

export function nextConHandoff(next: string, challenge: string | null): string {
    const pulito = next.startsWith('/') && !next.startsWith('//') ? next : '/';
    if (!challenge) return pulito;
    return `${pulito}${pulito.includes('?') ? '&' : '?'}${PARAM_HANDOFF}=${encodeURIComponent(challenge)}`;
}

function b64url(bytes: Uint8Array): string {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface AppPlugin {
    getLaunchUrl(): Promise<{ url?: string } | null | undefined>;
    addListener(e: 'appUrlOpen', cb: (d: { url: string }) => void): Promise<{ remove: () => Promise<void> }>;
}

export function rientroDisponibile(cfg: ConfigGoogle | null): boolean {
    return !!cfg?.app_handoff && inAppAndroid() && pluginAndroid<AppPlugin>('App') !== null;
}

/** Verifier + challenge per un giro che parte dall'app; null nel browser. */
export async function preparaHandoff(cfg: ConfigGoogle | null): Promise<string | null> {
    if (!rientroDisponibile(cfg)) return null;
    try {
        const raw = new Uint8Array(32);
        crypto.getRandomValues(raw);
        const verifier = b64url(raw);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
        localStorage.setItem(CHIAVE_VERIFIER, verifier);
        return b64url(new Uint8Array(digest));
    } catch {
        return null;
    }
}

/** Il codice dentro `<schema>://auth/social?code=…`, o null. */
export function codiceDaUrl(url: string | null | undefined): string | null {
    if (!url || !/:\/\/auth\/social/.test(url)) return null;
    const m = /[?&]code=([^&#]+)/.exec(url);
    if (!m) return null;
    try {
        return decodeURIComponent(m[1]);
    } catch {
        return null;
    }
}

/** Nella pagina di login: ascolta il rientro dall'app (viva o avviata a freddo). */
export function armaRientroApp(): () => void {
    const app = pluginAndroid<AppPlugin>('App');
    if (!app) return () => undefined;
    let handle: { remove: () => Promise<void> } | null = null;
    let fatto = false;
    const gestisci = (url?: string | null) => {
        const code = codiceDaUrl(url);
        if (!code || fatto) return;
        try {
            // getLaunchUrl resta lo stesso per tutta la vita del processo: un codice già usato si ignora
            if (sessionStorage.getItem(CHIAVE_CONSUMATO) === code) return;
            sessionStorage.setItem(CHIAVE_CONSUMATO, code);
        } catch { /* no-op */ }
        fatto = true;
        let v = '';
        try {
            v = localStorage.getItem(CHIAVE_VERIFIER) || '';
            localStorage.removeItem(CHIAVE_VERIFIER);
        } catch { /* il backend rifiuterà: errore leggibile */ }
        const q = new URLSearchParams({ code, v });
        window.location.replace(`${API_BASE_URL}/api/v1/auth/social/app/?${q.toString()}`);
    };
    app.addListener('appUrlOpen', (d) => gestisci(d?.url)).then((h) => { handle = h; }).catch(() => undefined);
    app.getLaunchUrl().then((r) => gestisci(r?.url)).catch(() => undefined);
    return () => { void handle?.remove(); };
}

/** Messaggi per `?social_error=` (§29.7, §29.12). */
export const ERRORI_GOOGLE: Record<string, string> = {
    no_account: 'Con questa email non c\'è ancora un account: crealo con email e password.',
    domain_not_allowed: 'Questo indirizzo Google non è tra quelli ammessi.',
    email_not_verified: 'Google non ha verificato questa email: usa email e password.',
    account_disabled: 'Questo account è disattivato.',
    invalid_assertion: 'Accesso con Google non riuscito: riprova.',
    access_denied: 'Accesso con Google annullato.',
    not_enabled: 'L\'accesso con Google non è attivo su questo sito.',
    app_handoff_expired: 'Il rientro nell\'app è scaduto: tocca di nuovo «Accedi con Google».',
    app_handoff_invalid: 'Rientro nell\'app non valido: tocca di nuovo «Accedi con Google».',
    app_handoff_unavailable: 'Da questa app l\'accesso con Google non è disponibile: usa email e password.',
};

export function messaggioErroreGoogle(codice: string | null): string {
    if (!codice) return '';
    return ERRORI_GOOGLE[codice] ?? 'Accesso con Google non riuscito: riprova o usa email e password.';
}
