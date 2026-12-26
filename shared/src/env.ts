// Indirizzi comuni alle due app.
//
// In produzione (istanza ELEFIX) sito, pannello e API stanno sulla stessa
// origine: le chiamate usano percorsi relativi (`/api/...`). In sviluppo i
// server Vite girano su porte diverse da Django, quindi il default punta a
// localhost:8000. VITE_API_URL vince sempre (anche vuota = stessa origine).

const env = import.meta.env;

export const API_BASE_URL: string =
    env.VITE_API_URL ?? (env.DEV ? "http://localhost:8000" : "");

// Sito pubblico: in produzione è la radice della stessa origine.
export const CLIENT_BASE_URL: string =
    env.VITE_CLIENT_URL ?? (env.DEV ? "http://localhost:3001" : "");

// Pannello organizzatore: in produzione `/gestione/` sulla stessa origine.
export const ADMIN_BASE_URL: string =
    env.VITE_ADMIN_URL ?? (env.DEV ? "http://localhost:3000/gestione/" : "/gestione/");

// Base dell'app corrente (`/` per il sito, `/gestione/` per il pannello),
// da `base` di vite.config.js.
export const APP_BASE_PATH: string = env.BASE_URL;

// Basename per React Router: la base senza la barra finale ("" per la radice).
export const ROUTER_BASENAME: string = env.BASE_URL.replace(/\/+$/, "");
