// Hook React sopra createAddonFlagsLoader (shared/src/elefixAddons.ts). Ogni app ha il
// suo loader (il suo client axios): admin/src/elefix/addons.ts, client/src/elefix/addons.ts.
import { useEffect, useState } from 'react';
import type { AddonFlags, AddonFlagsLoader } from './elefixAddons';

/** `flags` è null finché non arriva la prima risposta: le funzioni di elefixAddons.ts
 *  trattano null come "tutto visibile, niente di attivo". */
export function useAddonFlags(loader: AddonFlagsLoader): { flags: AddonFlags | null; loading: boolean } {
    const [flags, setFlags] = useState<AddonFlags | null>(loader.peek());
    useEffect(() => {
        let alive = true;
        loader.load().then((f) => { if (alive) setFlags(f); });
        return () => { alive = false; };
    }, [loader]);
    return { flags, loading: flags === null };
}
