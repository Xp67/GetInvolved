// Un solo accesso per tutti: dopo il login lo staff va al pannello (/gestione/),
// il cliente al suo profilo, oppure alla pagina da cui arrivava (?redirect=).
import { ADMIN_BASE_URL } from '@shared/env';

export const STAFF_PANEL_URL: string = ADMIN_BASE_URL || '/gestione/';

export interface CurrentUser {
    is_staff_member?: boolean;
    onboarding_completed?: boolean;
}

export type LoginTarget =
    | { kind: 'route'; path: string }      // dentro il sito: navigate(path)
    | { kind: 'external'; url: string };   // pannello staff: altra app, ricarica la pagina

/** `?redirect=` valido: solo percorsi interni, mai URL esterni. Vuoto o "/" = nessuno. */
export function cleanRedirect(raw: string | null | undefined): string | null {
    if (!raw || raw === '/' || !raw.startsWith('/') || raw.startsWith('//')) return null;
    return raw;
}

export function isStaffMember(user: CurrentUser | null | undefined): boolean {
    return user?.is_staff_member === true;
}

/**
 * Dove andare dopo il login.
 * - pagina di provenienza (es. acquisto): ci si torna, anche se si è staff;
 * - staff senza provenienza: pannello staff;
 * - cliente: profilo, passando prima dall'onboarding se non l'ha mai fatto.
 */
export function afterLoginTarget(user: CurrentUser | null | undefined, rawRedirect: string | null | undefined,
    staffUrl: string = STAFF_PANEL_URL): LoginTarget {
    const redirect = cleanRedirect(rawRedirect);
    const staff = isStaffMember(user);
    if (staff && !redirect) return { kind: 'external', url: staffUrl };
    const next = redirect ?? '/profile';
    if (!staff && !user?.onboarding_completed) {
        return { kind: 'route', path: `/onboarding?redirect=${encodeURIComponent(next)}` };
    }
    return { kind: 'route', path: next };
}
