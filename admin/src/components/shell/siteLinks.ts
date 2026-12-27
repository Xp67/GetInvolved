// Collegamenti al sito pubblico: un solo accesso, quello del sito.
// In produzione stessa origine (percorsi relativi); in sviluppo CLIENT_BASE_URL.
import { ADMIN_BASE_URL, CLIENT_BASE_URL } from "@shared/env";

export function siteUrl(path = "/"): string {
    return `${(CLIENT_BASE_URL || "").replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Login del sito che, dopo l'accesso, riporta al pannello. */
export function siteLoginUrl(next: string = ADMIN_BASE_URL || "/gestione/"): string {
    return siteUrl(`/login?next=${encodeURIComponent(next)}`);
}

export function goToSite(path = "/") {
    window.location.replace(siteUrl(path));
}
