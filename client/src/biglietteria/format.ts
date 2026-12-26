// Formattazione per il sito: importi in centesimi, date nel fuso dell'evento.

export const EVENT_TIMEZONE = 'Europe/Rome';

export function formatCents(cents: number, currency = 'eur'): string {
    if (cents === 0) return 'Gratis';
    return new Intl.NumberFormat('it-IT', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

/** "sabato 30 ottobre 2027, 22:00" nell'ora italiana, qualunque sia il fuso del telefono. */
export function formatEventDateTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('it-IT', {
        timeZone: EVENT_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
    }).format(d);
}

export function formatTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('it-IT', { timeZone: EVENT_TIMEZONE, hour: '2-digit', minute: '2-digit' }).format(d);
}

export function formatDate(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('it-IT', { timeZone: EVENT_TIMEZONE, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

/** "In vendita dal 1 settembre 2027, 10:00" (ora italiana), o '' se la data manca. */
export function saleStartText(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    // data e ora separate: il formato combinato cambia fra versioni di ICU ("alle ore")
    return `In vendita dal ${formatDate(iso)}, ${formatTime(iso)}`;
}

/** mm:ss di un intervallo in millisecondi (0 se negativo). */
export function formatCountdown(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
}

/** iPhone/iPad (anche iPadOS che si presenta come Mac): niente Google Wallet, in primo piano il PDF. */
export function isAppleMobile(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined =
    typeof navigator !== 'undefined' ? navigator : undefined): boolean {
    if (!nav) return false;
    const ua = nav.userAgent || '';
    if (/iPhone|iPad|iPod/i.test(ua)) return true;
    return /Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
}

export function newIdempotencyKey(): string {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = new Uint8Array(16);
    if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
