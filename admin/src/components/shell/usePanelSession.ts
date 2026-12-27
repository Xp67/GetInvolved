// Utente e evento corrente per il guscio del pannello. Una sola richiesta per
// sessione di pagina: Dashboard, Profilo e pagine evento condividono la stessa.
import { useEffect, useState } from "react";
import api from "../../api";
import type { AppUser } from "../../utils/permissionUtils";
import { identifyWidgetUser } from "../../elefixWidget";

export interface PanelEvent {
    id: number;
    title: string;
    status?: string;
    date?: string | null;
}

let userPromise: Promise<AppUser | null> | null = null;
let eventPromise: Promise<PanelEvent | null> | null = null;

function loadUser(): Promise<AppUser | null> {
    const pending: Promise<AppUser | null> = userPromise ?? api.get("/api/user/profile/").then((r: any) => {
        const user = r.data as AppUser;
        identifyWidgetUser(user);
        return user;
    }).catch(() => {
        userPromise = null;
        return null;
    });
    userPromise = pending;
    return pending;
}

const asList = (data: any): any[] => (Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : []);

// Il sito vende un evento alla volta: quello in vetrina (/api/vetrina/); se non
// c'è, il più recente fra quelli che l'utente vede nel pannello.
function loadEvent(): Promise<PanelEvent | null> {
    if (!eventPromise) {
        eventPromise = (async () => {
            try {
                const showcase = (await api.get("/api/vetrina/")).data?.event;
                if (showcase?.id) return showcase as PanelEvent;
            } catch { /* nessun evento in vetrina */ }
            try {
                const own = asList((await api.get("/api/event/")).data).filter((e) => e.status !== "ARCHIVED");
                if (own.length) return own[0] as PanelEvent;
            } catch { /* senza permesso eventi */ }
            return null;
        })();
    }
    return eventPromise;
}

/** Da chiamare dopo login/logout, così il guscio ricarica utente ed evento. */
export function resetPanelSession() {
    userPromise = null;
    eventPromise = null;
}

export function usePanelSession() {
    const [user, setUser] = useState<AppUser | null>(null);
    const [event, setEvent] = useState<PanelEvent | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let alive = true;
        loadUser().then((u) => {
            if (!alive) return;
            setUser(u);
            setLoading(false);
        });
        loadEvent().then((e) => alive && setEvent(e));
        return () => { alive = false; };
    }, []);

    return { user, event, loading };
}
