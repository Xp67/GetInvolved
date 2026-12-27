// Conto alla rovescia della pagina Evento: giorni, ore e minuti fino all'inizio.
// Data e orari dell'evento sono ore di Roma (Europe/Rome), qualunque sia il fuso
// del telefono di chi guarda. Se l'ora di fine è prima di quella d'inizio la festa
// finisce il giorno dopo (22:00 – 05:00). Senza ora d'inizio: dalla mezzanotte.

export type CountdownState =
    | { kind: 'prima'; giorni: number; ore: number; minuti: number }
    | { kind: 'in-corso' }
    | { kind: 'finita' }
    | { kind: 'nessuna-data' };

const TZ = 'Europe/Rome';

/** Scarto in minuti tra l'ora di Roma e UTC in quell'istante (60 d'inverno, 120 d'estate). */
function romeOffsetMinutes(utcMs: number): number {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: TZ, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(utcMs));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
    return Math.round((asUtc - Math.floor(utcMs / 60000) * 60000) / 60000);
}

/** "2027-10-31" + "22:00:00" (ora di Roma) -> istante in millisecondi. */
export function romeToUtc(date: string, time: string | null | undefined): number | null {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!d) return null;
    const t = time ? /^(\d{2}):(\d{2})/.exec(time) : null;
    const naive = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), t ? Number(t[1]) : 0, t ? Number(t[2]) : 0);
    // due passaggi: lo scarto giusto è quello dell'istante vero, non di quello ingenuo
    let utc = naive - romeOffsetMinutes(naive) * 60000;
    utc = naive - romeOffsetMinutes(utc) * 60000;
    return utc;
}

interface EventTimes {
    date: string | null;
    start_time?: string | null;
    end_time?: string | null;
    status?: string;
}

/** Inizio e fine dell'evento, come istanti. */
export function eventWindow(event: EventTimes): { start: number; end: number } | null {
    if (!event.date) return null;
    const start = romeToUtc(event.date, event.start_time);
    if (start == null) return null;
    let end: number | null;
    if (event.end_time) {
        end = romeToUtc(event.date, event.end_time);
        if (end != null && end <= start) end += 24 * 3600 * 1000;
    } else {
        // senza ora di fine: la festa vale fino alla fine del giorno dopo l'inizio
        end = start + 24 * 3600 * 1000;
    }
    return end == null ? null : { start, end };
}

export function countdown(event: EventTimes, now: number): CountdownState {
    if (event.status === 'CONCLUDED' || event.status === 'ARCHIVED') return { kind: 'finita' };
    const w = eventWindow(event);
    if (!w) return { kind: 'nessuna-data' };
    if (now >= w.end) return { kind: 'finita' };
    if (now >= w.start) return { kind: 'in-corso' };
    // per eccesso al minuto: a 30 secondi dall'inizio manca ancora "1 minuto"
    const totalMin = Math.ceil((w.start - now) / 60000);
    return {
        kind: 'prima',
        giorni: Math.floor(totalMin / 1440),
        ore: Math.floor((totalMin % 1440) / 60),
        minuti: totalMin % 60,
    };
}

/** "308 giorni, 14 ore e 22 minuti" (per i lettori di schermo). */
export function countdownText(s: Extract<CountdownState, { kind: 'prima' }>): string {
    const p = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    return `${p(s.giorni, 'giorno', 'giorni')}, ${p(s.ore, 'ora', 'ore')} e ${p(s.minuti, 'minuto', 'minuti')}`;
}
