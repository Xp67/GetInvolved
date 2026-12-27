// Link monouso per scegliere la password: primo accesso del proprietario
// (magic-link di ELEFIX, /setup-account) e "Password dimenticata?" (/reimposta-password).
// API in backend/api/account_views.py.

export type LinkPurpose = 'setup' | 'reset';
export type LinkProblem = 'invalid' | 'used' | 'expired';

export const API = {
    check: '/api/auth/account-link/',
    setup: '/api/auth/setup-account/',
    resetConfirm: '/api/auth/password-reset/confirm/',
    resetRequest: '/api/auth/password-reset/',
} as const;

export const submitUrl = (purpose: LinkPurpose) => (purpose === 'setup' ? API.setup : API.resetConfirm);

export type LinkState =
    | { kind: 'checking' }
    | { kind: 'form'; email: string }
    | { kind: 'problem'; problem: LinkProblem; detail: string }
    | { kind: 'error' };

const PROBLEMS: LinkProblem[] = ['invalid', 'used', 'expired'];

export const PROBLEM_TITLE: Record<LinkProblem, string> = {
    invalid: 'Questo link non funziona',
    used: 'Questo link è già stato usato',
    expired: 'Questo link è scaduto',
};

type HttpError = { response?: { status?: number; data?: unknown } };

const asText = (v: unknown) => (Array.isArray(v) ? v.join(' ') : typeof v === 'string' ? v : '');

/** Esito dell'errore del server su un link: problema del link, password debole, limite o rete. */
export function readLinkError(err: unknown):
    | { kind: 'problem'; problem: LinkProblem; detail: string }
    | { kind: 'password'; message: string }
    | { kind: 'message'; message: string } {
    const res = (err as HttpError | null)?.response;
    const data = (res?.data ?? {}) as Record<string, unknown>;
    if (res?.status === 400 && PROBLEMS.includes(data.code as LinkProblem)) {
        return { kind: 'problem', problem: data.code as LinkProblem, detail: asText(data.detail) };
    }
    if (res?.status === 400 && data.password) return { kind: 'password', message: asText(data.password) };
    if (res?.status === 429) return { kind: 'message', message: 'Troppi tentativi di fila: aspetta qualche minuto e riprova.' };
    if (!res) return { kind: 'message', message: 'Connessione assente: controlla la rete e riprova.' };
    return { kind: 'message', message: asText(data.detail) || 'Qualcosa non è andato: riprova.' };
}

export function tokenFromSearch(search: string): string {
    return (new URLSearchParams(search).get('token') ?? '').trim();
}

export type PasswordErrors = { password?: string; password2?: string };

/** Controlli prima dell'invio; quelli veri (lunghezza, password comuni) li fa il server. */
export function checkPasswords(password: string, password2: string): PasswordErrors {
    const fe: PasswordErrors = {};
    if (!password) fe.password = 'Scegli una password.';
    else if (password.length < 8) fe.password = 'Serve almeno 8 caratteri.';
    if (password && password !== password2) fe.password2 = 'Le password non coincidono.';
    return fe;
}
