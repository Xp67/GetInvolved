import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup as rawRender } from 'react-dom/server';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LinkPasswordView } from './LinkPassword';
import { PasswordDimenticataView, SENT_TEXT } from './PasswordDimenticata';
import Login from './Login';
import { checkPasswords, readLinkError, submitUrl, tokenFromSearch } from '../auth/accountLink';

const render = (el: ReactElement, path = '/') => rawRender(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>);

describe('Accedi: password dimenticata', () => {
    it('link a /password-dimenticata sotto la password', () => {
        const html = render(<Login />, '/login');
        expect(html).toContain('href="/password-dimenticata"');
        expect(html).toContain('Password dimenticata?');
        expect(html.indexOf('current-password')).toBeLessThan(html.indexOf('Password dimenticata?'));
    });
});

describe('Password dimenticata', () => {
    it('modulo con email e pulsante', () => {
        const html = render(<PasswordDimenticataView email="mario@example.com" sent={false} />);
        expect(html).toContain('<h1 class="acc-h1">Password dimenticata?</h1>');
        expect(html).toContain('value="mario@example.com"');
        expect(html).toContain('Mandami il link');
        expect(html).not.toContain('Crea un account'); // niente scelta Accedi / Crea
    });
    it('dopo l\'invio la stessa frase, con o senza account', () => {
        const html = render(<PasswordDimenticataView email="x@example.com" sent minutes={60} />);
        expect(html).toContain('Controlla la posta');
        expect(html).toContain(SENT_TEXT.replace(/'/g, '&#x27;'));
        expect(html).toContain('vale un&#x27;ora');
        expect(html).not.toContain('x@example.com');
    });
    it('errore sotto il campo', () => {
        const html = render(<PasswordDimenticataView email="" sent={false} emailError="Scrivi la tua email." />);
        expect(html).toContain('acc-field--error');
        expect(html).toContain('Scrivi la tua email.');
    });
});

describe('Link monouso: nuova password e primo accesso', () => {
    it('reset: email del link in sola lettura e due campi password', () => {
        const html = render(<LinkPasswordView purpose="reset" state={{ kind: 'form', email: 'mario@example.com' }} />);
        expect(html).toContain('Scegli una nuova password');
        expect(html).toContain('value="mario@example.com"');
        expect(html).toMatch(/autoComplete="username"|autocomplete="username"/);
        expect((html.match(/new-password/g) ?? []).length).toBe(2);
        expect(html).toContain('Salva la nuova password');
    });
    it('primo accesso: testo per il proprietario', () => {
        const html = render(<LinkPasswordView purpose="setup" state={{ kind: 'form', email: 'owner@busthorror.com' }} />);
        expect(html).toContain('Imposta la password');
        expect(html).toContain('Imposta la password ed entra');
        expect(html).toContain('proprietario');
    });
    it('link scaduto o usato: titolo, motivo e cosa fare', () => {
        const reset = render(<LinkPasswordView purpose="reset" state={{ kind: 'problem', problem: 'expired', detail: 'Questo link è scaduto. Chiedine uno nuovo.' }} />);
        expect(reset).toContain('Questo link è scaduto');
        expect(reset).toContain('href="/password-dimenticata"');
        expect(reset).not.toContain('new-password');
        const setup = render(<LinkPasswordView purpose="setup" state={{ kind: 'problem', problem: 'used', detail: 'Già usato.' }} />);
        expect(setup).toContain('Questo link è già stato usato');
        expect(setup).toContain('ELEFIX');
        expect(setup).toContain('href="/login"');
    });
    it('controllo in corso e rete assente', () => {
        expect(render(<LinkPasswordView purpose="reset" state={{ kind: 'checking' }} />)).toContain('aria-busy="true"');
        expect(render(<LinkPasswordView purpose="reset" state={{ kind: 'error' }} />)).toContain('Riprova');
    });
    it('password rifiutata dal server sotto il campo', () => {
        const html = render(<LinkPasswordView purpose="reset" state={{ kind: 'form', email: 'a@b.it' }} errors={{ password: 'Questa password è troppo comune.' }} />);
        expect(html).toContain('Questa password è troppo comune.');
        expect(html).toContain('aria-invalid="true"');
    });
});

describe('accountLink', () => {
    it('token dalla query e URL di invio', () => {
        expect(tokenFromSearch('?token=abc_-1')).toBe('abc_-1');
        expect(tokenFromSearch('')).toBe('');
        expect(submitUrl('setup')).toBe('/api/auth/setup-account/');
        expect(submitUrl('reset')).toBe('/api/auth/password-reset/confirm/');
    });
    it('controlli prima dell\'invio', () => {
        expect(checkPasswords('', '')).toEqual({ password: 'Scegli una password.' });
        expect(checkPasswords('corta', 'corta').password).toContain('8 caratteri');
        expect(checkPasswords('Zucca-Nera-2027', 'altra').password2).toBe('Le password non coincidono.');
        expect(checkPasswords('Zucca-Nera-2027', 'Zucca-Nera-2027')).toEqual({});
    });
    it('errori del server', () => {
        expect(readLinkError({ response: { status: 400, data: { code: 'used', detail: 'Usato.' } } }))
            .toEqual({ kind: 'problem', problem: 'used', detail: 'Usato.' });
        expect(readLinkError({ response: { status: 400, data: { password: ['Troppo corta.', 'Comune.'] } } }))
            .toEqual({ kind: 'password', message: 'Troppo corta. Comune.' });
        expect(readLinkError({ response: { status: 429, data: {} } }).kind).toBe('message');
        expect(readLinkError(new Error('rete'))).toEqual({ kind: 'message', message: 'Connessione assente: controlla la rete e riprova.' });
    });
});
