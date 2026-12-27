// Date e orari dell'evento in vetrina, in italiano.

/** "2027-10-31" -> "domenica 31 ottobre 2027" (data locale, senza slittamenti di fuso). */
export function formatEventDate(date: string | null | undefined): string {
    if (!date) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return new Intl.DateTimeFormat('it-IT', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).format(d);
}

/** "22:00:00", "05:00:00" -> "22:00 – 05:00"; solo inizio -> "dalle 22:00". */
export function formatTimeRange(start: string | null | undefined, end: string | null | undefined): string {
    const hhmm = (t: string | null | undefined) => (t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : '');
    const s = hhmm(start);
    const e = hhmm(end);
    if (s && e) return `${s} – ${e}`;
    if (s) return `dalle ${s}`;
    if (e) return `fino alle ${e}`;
    return '';
}
