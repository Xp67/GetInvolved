// Widget feedback ELEFIX (guida ELEFIX §6.2). Lo script lo mette il backend
// nell'HTML del pannello (backend/spa.py, solo se l'istanza ha WIDGET_TOKEN).
// Qui gli si dice chi sta usando il pannello: la posizione del pulsante si
// ricorda per persona e non per browser (postazione condivisa all'ingresso),
// e la segnalazione arriva già con l'autore. Copre i due ordini di
// caricamento: widget già montato (identify) o non ancora (ELEFIX_CONFIG).

export interface WidgetUser {
    id?: string;
    email?: string;
    name?: string;
}

interface PanelUserLike {
    id: number | string;
    email?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    username?: string | null;
}

export interface WidgetHost {
    ELEFIX?: { identify?: (user: WidgetUser) => void };
    ELEFIX_CONFIG?: Record<string, unknown>;
}

export function widgetUser(u: PanelUserLike): WidgetUser {
    const name = [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.username || undefined;
    return { id: String(u.id), email: u.email || undefined, name };
}

/** Da chiamare dopo aver letto il profilo; `null` (logout) non fa nulla. */
export function identifyWidgetUser(u: PanelUserLike | null, host: WidgetHost = globalThis as unknown as WidgetHost): void {
    if (!u) return;
    const user = widgetUser(u);
    try {
        host.ELEFIX_CONFIG = { ...(host.ELEFIX_CONFIG ?? {}), user };
        host.ELEFIX?.identify?.(user);
    } catch {
        // Il widget è un servizio: un suo errore non deve toccare il pannello.
    }
}
