"""
Central registry of all application permission codenames.
This is the single source of truth for permission strings used across
the codebase: views, permission classes, seed migrations, and tests.
"""


class Perms:
    """All permission codenames as constants."""

    # --- Eventi ---
    EVENTS_VIEW_OWN = 'events.view_own'
    EVENTS_VIEW_ALL = 'events.view_all'
    EVENTS_CREATE = 'events.create'
    EVENTS_EDIT_OWN = 'events.edit_own'
    EVENTS_EDIT_ALL = 'events.edit_all'
    EVENTS_DELETE_OWN = 'events.delete_own'
    EVENTS_DELETE_ALL = 'events.delete_all'
    EVENTS_OVERRIDE_STATUS = 'events.override_status'

    # --- Ruoli ---
    ROLES_VIEW = 'roles.view'
    ROLES_CREATE = 'roles.create'
    ROLES_EDIT = 'roles.edit'
    ROLES_DELETE = 'roles.delete'

    # --- Utenti ---
    USERS_VIEW = 'users.view'
    USERS_ASSIGN_ROLES = 'users.assign_roles'

    # --- Biglietti ---
    TICKETS_MANAGE = 'tickets.manage'
    # --- biglietteria ---
    TICKETS_SCAN = 'tickets.scan'
    TICKETS_REFUND = 'tickets.refund'
    TICKETS_SALES_VIEW = 'tickets.sales_view'
    # --- fine biglietteria ---

    # --- programma PR ---
    PR_MANAGE = 'pr.manage'
    # --- fine programma PR ---
    # --- Pagamenti (biglietteria: collegamento Stripe Connect) ---
    PAYMENTS_MANAGE = 'payments.manage'
    # Bonifici: conto collegato (Open Banking), incassi e "segna come pagato" (app bonifici)
    PAYMENTS_BANK_TRANSFERS = 'payments.bank_transfers'
    # --- fine Pagamenti ---

    # --- add-on documenti: fatture SDI, liberatorie (Firma), spese (AI) ---
    INVOICES_MANAGE = 'invoices.manage'
    RELEASES_MANAGE = 'releases.manage'
    EXPENSES_MANAGE = 'expenses.manage'
    # --- fine add-on documenti ---

    # --- Sito (vetrina) ---
    SITE_SHOWCASE_MANAGE = 'site.showcase_manage'
    # Chi siamo: intro e tappe della storia (chisiamo)
    SITE_ABOUT_MANAGE = 'site.about_manage'
    # Statistiche: visite del sito (GA4 tramite ELEFIX) nel pannello
    SITE_STATS_VIEW = 'site.stats_view'
    # --- fine Sito ---

    # --- Giochi (app giochi): giochi e obiettivi di comunità di un evento ---
    GAMES_MANAGE = 'games.manage'
    # --- fine Giochi ---

    # --- Servizi ELEFIX (app piattaforma): add-on, PageSpeed, Google Business ---
    SERVICES_VIEW = 'services.view'
    SERVICES_GOOGLE_BUSINESS = 'services.google_business'
    # --- fine Servizi ELEFIX ---
    # --- Comunicazione (app comunicazione): avvisi, WhatsApp, app Android e desktop ---
    COMMS_MANAGE = 'comms.manage'
    # --- fine Comunicazione ---


# Seed data used by the RBAC migration.
# Each entry: (category_name, [(display_name, codename), ...])
PERMISSION_SEED = [
    ('Eventi', [
        ('Visualizza propri', Perms.EVENTS_VIEW_OWN),
        ('Visualizza tutti', Perms.EVENTS_VIEW_ALL),
        ('Crea', Perms.EVENTS_CREATE),
        ('Modifica propri', Perms.EVENTS_EDIT_OWN),
        ('Modifica tutti', Perms.EVENTS_EDIT_ALL),
        ('Elimina propri', Perms.EVENTS_DELETE_OWN),
        ('Elimina tutti', Perms.EVENTS_DELETE_ALL),
        ('Override Stato', Perms.EVENTS_OVERRIDE_STATUS),
    ]),
    ('Ruoli', [
        ('Visualizza', Perms.ROLES_VIEW),
        ('Crea', Perms.ROLES_CREATE),
        ('Modifica', Perms.ROLES_EDIT),
        ('Elimina', Perms.ROLES_DELETE),
    ]),
    ('Utenti', [
        ('Visualizza', Perms.USERS_VIEW),
        ('Assegna Ruoli', Perms.USERS_ASSIGN_ROLES),
    ]),
    ('Biglietti', [
        ('Gestione Biglietti', Perms.TICKETS_MANAGE),
        # --- biglietteria ---
        ('Scanner ingresso', Perms.TICKETS_SCAN),
        ('Rimborsi', Perms.TICKETS_REFUND),
        ('Statistiche vendite', Perms.TICKETS_SALES_VIEW),
        # --- fine biglietteria ---
    ]),
    # --- programma PR ---
    ('Programma PR', [
        ('Gestione PR, regole e pagamenti', Perms.PR_MANAGE),
    ]),
    # --- fine programma PR ---
    # --- Pagamenti (biglietteria) ---
    ('Pagamenti', [
        ('Gestione pagamenti (Stripe)', Perms.PAYMENTS_MANAGE),
        ('Bonifici: conto, incassi e segna come pagato', Perms.PAYMENTS_BANK_TRANSFERS),
    ]),
    # --- fine Pagamenti ---
    # --- add-on documenti. Solo Super Admin in partenza. ---
    ('Fatture', [
        ('Richieste di fattura ed emissione', Perms.INVOICES_MANAGE),
    ]),
    ('Liberatorie', [
        ('Testi delle liberatorie e firme raccolte', Perms.RELEASES_MANAGE),
    ]),
    ('Spese', [
        ('Spese dell\'evento', Perms.EXPENSES_MANAGE),
    ]),
    # --- fine add-on documenti ---
    # --- Sito (vetrina): evento in vetrina e allestimento. Solo Super Admin. ---
    ('Sito', [
        ('Vetrina: evento in vetrina e allestimento', Perms.SITE_SHOWCASE_MANAGE),
        ('Chi siamo: intro e tappe della storia', Perms.SITE_ABOUT_MANAGE),
        ('Statistiche: visite del sito', Perms.SITE_STATS_VIEW),
    ]),
    # --- fine Sito ---
    # --- Giochi: giochi dell'evento e obiettivi di comunità. Solo Super Admin. ---
    ('Giochi', [
        ('Giochi e obiettivi di comunità dell\'evento', Perms.GAMES_MANAGE),
    ]),
    # --- fine Giochi ---
    # --- Servizi ELEFIX: solo Super Admin in partenza (piattaforma/apps.py) ---
    ('Servizi ELEFIX', [
        ('Servizi ELEFIX: add-on attivi e prestazioni del sito', Perms.SERVICES_VIEW),
        ('Google Business Profile: scheda pubblica e recensioni', Perms.SERVICES_GOOGLE_BUSINESS),
    ]),
    # --- fine Servizi ELEFIX ---
    # --- Comunicazione: avvisi a chi ha il biglietto e add-on WhatsApp/app. Solo Super Admin. ---
    ('Comunicazione', [
        ('Avvisi, WhatsApp e app dell\'evento', Perms.COMMS_MANAGE),
    ]),
    # --- fine Comunicazione ---
]

# Permissions assigned to the 'Base' role by default.
# Il ruolo Base lo riceve chiunque si registri. GetInvolved vende i biglietti di
# un solo evento: creare, modificare ed eliminare eventi spetta solo agli admin
# (Super Admin, o un ruolo a cui l'admin assegna i permessi events.*).
BASE_ROLE_PERMISSIONS = [
    Perms.EVENTS_VIEW_OWN,
]

# Permessi "da cliente": chi ha solo questi non è staff e dopo il login va al
# suo profilo sul sito. Qualunque altro permesso (o il Super Admin) apre il
# pannello staff su /gestione/ (User.is_staff_member).
CUSTOMER_PERMISSIONS = set(BASE_ROLE_PERMISSIONS) | {'tickets.purchase'}

# Permessi tolti al ruolo Base dalla migrazione api 0018.
BASE_ROLE_REVOKED_PERMISSIONS = [
    Perms.EVENTS_CREATE,
    Perms.EVENTS_EDIT_OWN,
    Perms.EVENTS_DELETE_OWN,
]
