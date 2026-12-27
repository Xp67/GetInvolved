// Add-on ELEFIX nel pannello: un solo loader per sessione di pagina (cache 60 s).
// Uso:  const { flags } = useAddons();  sezioneVisibile(flags, 'whatsapp')
// Regole e funzioni: shared/src/elefixAddons.ts (docs/ELEFIX.md, "Add-on: helper condiviso").
import api from '../api';
import { createAddonFlagsLoader } from '@shared/elefixAddons';
import { useAddonFlags } from '@shared/useAddonFlags';

export { addonAttivo, mostraSezione, sezioneVisibile } from '@shared/elefixAddons';
export type { AddonFlags, AddonSlug } from '@shared/elefixAddons';

export const addonFlagsLoader = createAddonFlagsLoader(() => api.get('/api/elefix/addons/').then((r: { data: unknown }) => r.data));

export function useAddons() {
    return useAddonFlags(addonFlagsLoader);
}
