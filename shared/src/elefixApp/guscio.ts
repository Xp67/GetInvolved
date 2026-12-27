// Riconoscimento dei gusci nativi di ELEFIX e accesso ai loro ponti, senza dipendenze npm
// (variante B della guida §26.5-bis): nel browser tutto è no-op.
//
// - App Android (§26): guscio Capacitor, User-Agent `ElefixApp/<versionCode>`,
//   plugin su `window.Capacitor.Plugins` (FirebaseMessaging, App, SplashScreen, ApkUpdater).
// - App Desktop Windows (§31): guscio Tauri, User-Agent `ElefixDesktop/<versione>`, ponte
//   `window.ElefixDesktop`. `ElefixWindows/` è ELEFIX Desktop, la app della piattaforma:
//   NON è il nostro guscio e la regex non deve prenderla (§31.4).
//
// Tutto legge `navigator`/`window`: da chiamare dopo il mount, non in render.

export interface CapacitorPlugin {
    addListener?: (evento: string, cb: (dati: never) => void) => Promise<{ remove: () => Promise<void> }>;
    [k: string]: unknown;
}

interface CapacitorBridge {
    isNativePlatform?: () => boolean;
    Plugins?: Record<string, CapacitorPlugin | undefined>;
}

export interface PonteDesktop {
    version: string;
    notify(titolo: string, corpo: string): void | Promise<void>;
    openExternal(url: string): void | Promise<void>;
    saveFile(nome: string, dati: Blob): Promise<void>;
    print?(url: string): Promise<void>;
    autostart?: {
        isEnabled(): Promise<boolean>;
        enable(): Promise<void>;
        disable(): Promise<void>;
    };
    app?: string;
}

declare global {
    interface Window {
        Capacitor?: CapacitorBridge;
        ElefixDesktop?: PonteDesktop;
    }
}

function ua(): string {
    try {
        return typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    } catch {
        return '';
    }
}

/** versionCode dell'APK installato, `null` fuori dall'app (o su un guscio senza `appendUserAgent`). */
export function versioneAndroid(userAgent: string = ua()): number | null {
    const m = userAgent.match(/ElefixApp\/(\d+)/);
    if (!m) return null;
    const n = Number.parseInt(m[1], 10);
    return Number.isFinite(n) ? n : null;
}

export const inAppAndroid = (userAgent?: string) => versioneAndroid(userAgent) !== null;

/** Versione del guscio Windows del prodotto, `null` fuori (e dentro ELEFIX Desktop). */
export function versioneDesktop(userAgent: string = ua()): string | null {
    const m = userAgent.match(/ElefixDesktop\/(\S+)/);
    return m ? m[1] : null;
}

export const inDesktop = (userAgent?: string) => versioneDesktop(userAgent) !== null;

/** Plugin Capacitor iniettato dal guscio Android, o null (browser, o APK senza quel plugin). */
export function pluginAndroid<T = CapacitorPlugin>(nome: string): T | null {
    try {
        const cap = typeof window !== 'undefined' ? window.Capacitor : undefined;
        if (!cap?.isNativePlatform?.()) return null;
        return (cap.Plugins?.[nome] as T | undefined) ?? null;
    } catch {
        return null;
    }
}

/** Ponte del guscio Windows del prodotto (non quello di ELEFIX Desktop, che ha `app`). */
export function ponteDesktop(): PonteDesktop | null {
    if (typeof window === 'undefined' || !inDesktop()) return null;
    const p = window.ElefixDesktop;
    return p && p.app !== 'elefix' ? p : null;
}

/** Splash nativo dell'app Android: il guscio lo tiene finché il sito non è montato (§26.8). */
export function nascondiSplash(): void {
    const sp = pluginAndroid<{ hide?: (o?: { fadeOutDuration?: number }) => Promise<void> }>('SplashScreen');
    try {
        void sp?.hide?.({ fadeOutDuration: 200 })?.catch?.(() => undefined);
    } catch {
        /* guscio vecchio: niente splash da nascondere */
    }
}

/** Gli URL passati ai ponti nativi devono essere assoluti (§31.5). */
export function assoluto(url: string): string {
    try {
        return new URL(url, window.location.origin).toString();
    } catch {
        return url;
    }
}
