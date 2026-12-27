// Sessione con la rete a singhiozzo: access token scaduto e rinnovo che fallisce per
// errore di rete. Lo scanner deve restare aperto (niente logout, niente /login).
import { test, expect } from '@playwright/test';

const EVENT_ID = 3;

function jwt(expOffsetSeconds) {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + expOffsetSeconds, user_id: 9 })}.firma`;
}

test('access scaduto e rinnovo senza rete: lo scanner resta aperto e i token restano', async ({ page, context }) => {
    await context.addInitScript(([access, refresh]) => {
        if (!sessionStorage.getItem('seeded')) {
            localStorage.setItem('access', access);
            localStorage.setItem('refresh', refresh);
            sessionStorage.setItem('seeded', '1');
        }
    }, [jwt(-60), jwt(3600)]);
    let refreshCalls = 0;
    await page.route('**/api/**', (route) => {
        const p = new URL(route.request().url()).pathname;
        if (p === '/api/token/refresh/') {
            refreshCalls++;
            return route.abort('internetdisconnected');
        }
        if (p.startsWith('/api/user/profile/')) {
            return route.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"expired"}' });
        }
        return route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"token_not_valid"}' });
    });

    await page.goto(`/gestione/scanner/${EVENT_ID}`);
    await expect(page.getByTestId('scanner-page')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/gestione/scanner/${EVENT_ID}$`));
    expect(refreshCalls).toBeGreaterThanOrEqual(1);
    const tokens = await page.evaluate(() => [localStorage.getItem('access'), localStorage.getItem('refresh')]);
    expect(tokens[0]).toBeTruthy();
    expect(tokens[1]).toBeTruthy();
});

test('refresh rifiutato dal server (401): si esce davvero', async ({ page, context }) => {
    await context.addInitScript(([access, refresh]) => {
        if (!sessionStorage.getItem('seeded')) {
            localStorage.setItem('access', access);
            localStorage.setItem('refresh', refresh);
            sessionStorage.setItem('seeded', '1');
        }
    }, [jwt(-60), jwt(3600)]);
    await page.route('**/api/**', (route) =>
        route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"token_not_valid"}' }));
    await page.goto(`/gestione/scanner/${EVENT_ID}`);
    // /gestione/login rimanda subito al login del sito: vale l'una o l'altra
    await expect(page).toHaveURL(/\/(gestione\/)?login/);
});
