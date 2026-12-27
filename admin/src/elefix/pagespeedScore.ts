// Colore di un punteggio PageSpeed con le soglie di Google: 90+ buono, 50-89 da
// migliorare, sotto 50 scarso. Modulo senza React (lo usano i test di Node).
export type ScoreTone = 'ok' | 'warn' | 'danger' | 'neutral';

export function scoreTone(score: number | null | undefined): ScoreTone {
    if (score === null || score === undefined) return 'neutral';
    return score >= 90 ? 'ok' : score >= 50 ? 'warn' : 'danger';
}
