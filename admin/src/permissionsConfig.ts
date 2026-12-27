/**
 * Configuration of permissions grouped by positions and sections.
 * This structure allows for scalable permission checks across the UI.
 */

export interface PermissionsConfig {
    [position: string]: {
        [section: string]: string[];
    };
}

export const PERMISSIONS_CONFIG: PermissionsConfig = {
    dashboard: {
        eventi: [
            'events.view_own',
            'events.view_all',
            'events.create',
            'events.edit_own',
            'events.edit_all',
            'events.delete_own',
            'events.delete_all'
        ],
        biglietti: [
            'tickets.manage',
            'tickets.purchase'
        ],
        utenti: [
            'users.view',
            'users.assign_roles'
        ],
        ruoli: [
            'roles.view',
            'roles.create',
            'roles.edit',
            'roles.delete'
        ],
        // --- vetrina ---
        vetrina: [
            'site.showcase_manage'
        ],
        // --- fine vetrina ---
        // --- chi siamo ---
        chisiamo: [
            'site.about_manage'
        ],
        // --- fine chi siamo ---
        // --- comunicazione --- (avvisi, WhatsApp, app Android e Windows)
        comunicazione: [
            'comms.manage'
        ],
        // --- fine comunicazione ---
        // --- giochi (gestione evento, sezione Giochi) ---
        giochi: [
            'games.manage'
        ],
        // --- fine giochi ---
        // --- programma PR ---
        pr: [
            'pr.manage'
        ],
        // --- fine programma PR ---
        // --- biglietteria ---
        // L'organizzatore dell'evento le vede comunque dentro "Gestione Evento".
        scanner: [
            'tickets.scan',
            'tickets.manage'
        ],
        ordini: [
            'tickets.refund',
            'tickets.manage'
        ],
        vendite: [
            'tickets.sales_view',
            'tickets.manage'
        ],
        pagamenti: [
            'payments.manage'
        ],
        // --- fine biglietteria ---
        // --- statistiche (visite del sito via ELEFIX) ---
        statistiche: [
            'site.stats_view'
        ],
        // --- fine statistiche ---
        // --- servizi ELEFIX ---
        servizi: [
            'services.view',
            'services.google_business'
        ],
        // --- fine servizi ELEFIX ---
        // --- add-on documenti ---
        bonifici: [
            'payments.bank_transfers'
        ],
        fatture: [
            'invoices.manage'
        ],
        liberatorie: [
            'releases.manage'
        ],
        spese: [
            'expenses.manage'
        ]
        // --- fine add-on documenti ---
    }
};
