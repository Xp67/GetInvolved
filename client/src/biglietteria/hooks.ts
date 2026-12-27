import { useEffect, useState } from 'react';
import { jwtDecode } from 'jwt-decode';
import { ACCESS_TOKEN, REFRESH_TOKEN } from '../constants';
import { getConfig } from './api';
import type { BiglietteriaConfig } from './types';

function readToken(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function isExpired(token: string): boolean {
    try {
        const { exp } = jwtDecode<{ exp?: number }>(token);
        return typeof exp === 'number' && exp * 1000 <= Date.now();
    } catch {
        return true;
    }
}

/**
 * C'è una sessione utilizzabile: access token valido, oppure scaduto ma con
 * un refresh token valido (lo rinnova il client axios alla prima chiamata).
 */
export function hasUsableSession(): boolean {
    const access = readToken(ACCESS_TOKEN);
    if (access && !isExpired(access)) return true;
    const refresh = readToken(REFRESH_TOKEN);
    return !!refresh && !isExpired(refresh);
}

/** Millisecondi che mancano a `target` (ISO o epoch ms locale), aggiornati ogni secondo. */
export function useCountdown(target: string | number | null | undefined): number | null {
    const targetMs = typeof target === 'number' ? target : target ? new Date(target).getTime() : NaN;
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!Number.isFinite(targetMs)) return undefined;
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(t);
    }, [targetMs]);
    return Number.isFinite(targetMs) ? targetMs - now : null;
}

/** Configurazione della biglietteria (null finché non arriva o se non risponde). */
export function useBiglietteriaConfig(): BiglietteriaConfig | null {
    const [config, setConfig] = useState<BiglietteriaConfig | null>(null);
    useEffect(() => {
        let alive = true;
        getConfig().then((c) => { if (alive) setConfig(c); }).catch(() => undefined);
        return () => { alive = false; };
    }, []);
    return config;
}
