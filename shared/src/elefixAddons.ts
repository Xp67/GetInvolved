// Add-on ELEFIX lato browser: "l'add-on X è attivo?" e "la sezione X va nascosta?".
// Guida prodotti ELEFIX §19-§20; backend: backend/piattaforma/addons.py, API pubblica
// GET /api/elefix/addons/ → { addons: { <slug>: { attivo, visibile } } }.
//
// Regole che valgono per tutte le funzioni qui sotto:
// - fail-open: ELEFIX o il nostro backend giù = nessun dato = tutto visibile (§20.5);
// - una sezione si nasconde solo con `visibile === false`, mai con un "falsy" (§20.6);
// - `attivo` serve per non mostrare funzioni che senza l'add-on non esistono (il
//   fallback della guida resta sempre disponibile: qui si decide solo cosa mostrare).
// Modulo senza React: lo usano anche i test di Node. L'hook è in useAddonFlags.ts.

/** Slug della tabella "Add-on a pagamento" della guida ELEFIX (ELEFIX può aggiungerne). */
export const ADDON_SLUGS = [
    'invoicing_sdi',
    'booking_subscription',
    'whatsapp',
    'google_business',
    'email_notifications',
    'google_maps',
    'android_app',
    'signature',
    'open_banking',
    'ai',
    'desktop_app',
    'google_wallet',
] as const;

export type AddonSlug = (typeof ADDON_SLUGS)[number];

export interface AddonFlag {
    attivo: boolean;
    visibile: boolean;
}

export type AddonFlags = Record<string, AddonFlag>;

/** Risposta di /api/elefix/addons/ letta in modo difensivo: un valore strano non è un flag. */
export function normalizzaFlags(data: unknown): AddonFlags {
    const raw = (data as { addons?: unknown } | null)?.addons;
    if (!raw || typeof raw !== 'object') return {};
    const out: AddonFlags = {};
    for (const [slug, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const f = v as Record<string, unknown>;
        out[slug] = { attivo: f.attivo === true, visibile: f.visibile !== false };
    }
    return out;
}

/** Visibile salvo `visibile === false` esplicito (chiave mancante, dati assenti = visibile). */
export function sezioneVisibile(flags: AddonFlags | null | undefined, slug: AddonSlug | string): boolean {
    return flags?.[slug]?.visibile !== false;
}

/** Attivo solo se il backend lo dice esplicitamente. */
export function addonAttivo(flags: AddonFlags | null | undefined, slug: AddonSlug | string): boolean {
    return flags?.[slug]?.attivo === true;
}

/** Per le sezioni che esistono solo con l'add-on: attivo e non nascosto dal cliente. */
export function mostraSezione(flags: AddonFlags | null | undefined, slug: AddonSlug | string): boolean {
    return addonAttivo(flags, slug) && sezioneVisibile(flags, slug);
}

export interface AddonFlagsLoader {
    /** Flag in cache per `ttlMs`; mai un rifiuto: in caso d'errore `{}` (tutto visibile). */
    load(): Promise<AddonFlags>;
    /** Ultimo valore già caricato (o null), per il primo render senza attese. */
    peek(): AddonFlags | null;
    reset(): void;
}

/** Cache in memoria (60 s come consiglia la guida, §20.4) attorno a un fetch qualsiasi. */
export function createAddonFlagsLoader(
    fetcher: () => Promise<unknown>,
    ttlMs = 60_000,
    now: () => number = () => Date.now(),
): AddonFlagsLoader {
    let value: AddonFlags | null = null;
    let at = 0;
    let pending: Promise<AddonFlags> | null = null;
    return {
        load() {
            if (value && now() - at < ttlMs) return Promise.resolve(value);
            if (pending) return pending;
            pending = fetcher()
                .then((data) => normalizzaFlags(data))
                .catch(() => ({} as AddonFlags))
                .then((flags) => {
                    value = flags;
                    at = now();
                    pending = null;
                    return flags;
                });
            return pending;
        },
        peek: () => value,
        reset() {
            value = null;
            at = 0;
            pending = null;
        },
    };
}
