// Notifiche push dell'app Android (§26.5-bis, bridge iniettato: zero npm). Fuori dall'app è
// tutto no-op. Il token FCM va al nostro backend (`/api/push/devices/`), che lo inoltra a
// ELEFIX col token dell'istanza: l'app non lo vede mai.

import apiClient from '../apiClient';
import { pluginAndroid } from './guscio';

interface FirebaseMessaging {
    requestPermissions(): Promise<{ receive: string }>;
    getToken(): Promise<{ token: string }>;
    addListener(evento: string, cb: (dati: never) => void): Promise<{ remove: () => Promise<void> }>;
}

const CHIAVE_INVIATO = 'gi-push-token-inviato';
let ascoltando = false;

function plugin(): FirebaseMessaging | null {
    return pluginAndroid<FirebaseMessaging>('FirebaseMessaging');
}

async function inviaToken(token: string) {
    try {
        if (sessionStorage.getItem(CHIAVE_INVIATO) === token) return; // una volta per sessione
    } catch { /* senza storage: si manda */ }
    try {
        await apiClient.post('/api/push/devices/', { token, platform: 'android' });
        try { sessionStorage.setItem(CHIAVE_INVIATO, token); } catch { /* no-op */ }
    } catch {
        /* 403 addon_required (add-on spento) o rete: le notifiche restano email e avvisi sul sito */
    }
}

/** Percorso interno da aprire al tocco della notifica (chiave `url` dei dati, §26.5-bis). */
export function percorsoDaNotifica(dati: Record<string, string> | undefined | null): string | null {
    const url = dati?.url;
    return url && url.startsWith('/') && !url.startsWith('//') ? url : null;
}

/** Da chiamare con l'utente loggato: al boot dell'app e dopo il login. */
export async function registraPushNativa(): Promise<void> {
    const fcm = plugin();
    if (!fcm) return;
    try {
        const perm = await fcm.requestPermissions();
        if (perm.receive !== 'granted') return;
        const { token } = await fcm.getToken();
        if (token) await inviaToken(token);
        if (ascoltando) return;
        ascoltando = true;
        void fcm.addListener('tokenReceived', ((e: { token?: string }) => {
            if (e?.token) void inviaToken(e.token);
        }) as (d: never) => void);
        void fcm.addListener('notificationActionPerformed', ((e: { notification?: { data?: Record<string, string> } }) => {
            const percorso = percorsoDaNotifica(e?.notification?.data);
            if (percorso) window.location.assign(percorso);
        }) as (d: never) => void);
    } catch {
        /* guscio vecchio o plugin assente: mai rompere il sito per le push */
    }
}

/** Al logout, PRIMA di togliere i token: su un telefono condiviso le push di chi è uscito
 *  non devono arrivare a chi lo usa dopo. */
export async function deregistraPushNativa(): Promise<void> {
    const fcm = plugin();
    if (!fcm) return;
    try {
        const { token } = await fcm.getToken();
        if (token) await apiClient.post('/api/push/devices/unregister/', { token });
        sessionStorage.removeItem(CHIAVE_INVIATO);
    } catch {
        /* best effort: ELEFIX toglie comunque i token che FCM rifiuta */
    }
}
