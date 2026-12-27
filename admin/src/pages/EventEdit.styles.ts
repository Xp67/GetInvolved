import type { SxProps, Theme } from '@mui/material';

export const eventEditStyles: Record<string, SxProps<Theme>> = {
    /* ── Layout shell ──────────────────────────────────────── */
    root: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: '240px minmax(0, 1fr)' },
        minHeight: 'calc(100vh - 64px)',
        bgcolor: 'background.default',
        position: 'relative',
    },
    mobileMenuButton: {
        position: 'fixed',
        top: 76,
        left: 16,
        bgcolor: 'primary.main',
        color: 'primary.contrastText',
        zIndex: 1000,
        borderRadius: '4px',
        '&:hover': { bgcolor: 'primary.dark' },
        width: 40,
        height: 40,
    },
    mobileDrawer: {
        display: { xs: 'block', md: 'none' },
        '& .MuiDrawer-paper': { width: 280 },
    },
    desktopSidebar: {
        bgcolor: 'background.paper',
        borderRight: '1px solid',
        borderColor: 'divider',
        display: { xs: 'none', md: 'block' },
        position: 'sticky',
        top: 0,
        height: 'calc(100vh - 64px)',
        overflowY: 'auto',
        zIndex: 10,
    },
    mainContent: {
        p: { xs: 2, sm: 3, lg: 4 },
        pt: { xs: 2, sm: 3, lg: 4 },
        overflowY: 'auto',
        minWidth: 0,
    },
    contentWrapper: {
        maxWidth: 1280,
        width: '100%',
        mx: 'auto',
    },

    /* ── Header ────────────────────────────────────────────── */
    headerRow: {
        mb: 3,
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        minWidth: 0,
    },
    backButton: {
        bgcolor: 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '4px',
        width: 44,
        height: 44,
    },
    statusChip: {
        ml: 2,
        fontWeight: 'bold',
    },

    /* ── Content Paper ─────────────────────────────────────── */
    sectionPaper: {
        p: 0,
        border: 'none',
        bgcolor: 'transparent',
        minWidth: 0,
    },

    /* ── General Info form ─────────────────────────────────── */
    formContainer: {
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
    },
    sectionTitle: {
        mb: 3,
        fontWeight: 'bold',
    },
    actionBar: {
        mt: 3,
        py: 1.5,
        display: 'flex',
        gap: 1.5,
        flexWrap: 'wrap',
        alignItems: 'center',
        position: 'sticky',
        bottom: 0,
        zIndex: 2,
        bgcolor: 'background.default',
        borderTop: '1px solid',
        borderColor: 'divider',
        '& > .MuiButton-root': { minHeight: 44, flex: { xs: '1 1 100%', sm: '0 0 auto' } },
    },
    actionButton: {
        borderRadius: '4px',
    },
    saveButton: {
        px: 4,
        borderRadius: '4px',
    },
    forceStatusControl: {
        minWidth: 200,
    },

    /* ── Tickets section ───────────────────────────────────── */
    ticketsHeader: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        mb: 3,
    },
    categoryCard: {
        borderRadius: '10px',
        height: '100%',
    },
    categoryCardContent: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
    },
    categoryPrice: {
        fontWeight: 720,
        fontVariantNumeric: 'tabular-nums',
    },

    /* ── Check-in section ──────────────────────────────────── */
    scannerButton: {
        py: 2,
        mb: 3,
        textTransform: 'none',
        fontSize: '1.1rem',
        borderRadius: 2,
    },
    scannerPaper: {
        p: 2,
        textAlign: 'center',
        borderRadius: 2,
    },
    attendeesList: {
        maxHeight: 500,
        overflow: 'auto',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2,
    },
    validateButton: {
        textTransform: 'none',
        borderRadius: 2,
    },

    /* ── Dialogs ───────────────────────────────────────────── */
    dialogActions: {
        p: 2,
    },
    cancelButton: {
        textTransform: 'none',
    },
    submitButton: {
        textTransform: 'none',
    },
};
