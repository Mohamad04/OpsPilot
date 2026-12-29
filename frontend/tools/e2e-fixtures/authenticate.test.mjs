import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { authenticate } from './authenticate.mjs';

test('isolated PKCE login aborts the frontend callback and refuses every application request', async t => {
    const kc = 'http://localhost:8082', app = 'http://localhost:5173';
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'disposable-key' })).toString('base64url');
    const claims = { iss: `${kc}/realms/opspilot`, aud: ['opspilot-backend'], exp: Math.floor(Date.now() / 1000) + 300,
        sub: 'disposable-subject', preferred_username: 'opspilot-e2e-owner', email_verified: true, email: 'fixture@example.test' };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const token = `${header}.${payload}.${sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url')}`;
    let routeHandler, authUrl, closed = false, frontendAborted = false, applicationAborted = false;
    const context = {
        route: async (_pattern, handler) => { routeHandler = handler; },
        close: async () => { closed = true; },
        request: { get: async () => { throw Error('Unexpected redirect request'); } },
        newPage: async () => ({ setDefaultTimeout: () => {}, goto: async url => { authUrl = new URL(url); },
            locator: selector => ({ fill: async () => {}, click: async () => {
                assert.equal(selector, '#kc-login');
                await routeHandler({ request: () => ({ url: () => `${kc}/realms/opspilot/login-actions/authenticate`, method: () => 'POST', isNavigationRequest: () => true }),
                    fetch: async () => ({ status: () => 302, url: () => `${kc}/realms/opspilot/login-actions/authenticate`,
                        headers: () => ({ location: `${app}/incidents?code=disposable-code&state=${authUrl.searchParams.get('state')}` }) }),
                    abort: async () => { frontendAborted = true; } });
                await routeHandler({ request: () => ({ url: () => `${app}/api/me/provision`, method: () => 'POST', isNavigationRequest: () => false }),
                    abort: async () => { applicationAborted = true; }, continue: () => { throw Error('Application traffic escaped isolation'); } });
            } }) }),
    };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.ok(String(url).startsWith(`${kc}/realms/opspilot/protocol/openid-connect/`));
        assert.equal(options.redirect, 'error');
        if (String(url).endsWith('/token')) {
            assert.equal(options.body.get('code'), 'disposable-code');
            assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), authUrl.searchParams.get('code_challenge'));
            return Response.json({ access_token: token });
        }
        if (String(url).endsWith('/certs')) return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'disposable-key', use: 'sig' }] });
        assert.ok(String(url).endsWith('/userinfo'));
        assert.equal(options.headers.Authorization, `Bearer ${token}`);
        return Response.json(claims);
    });
    const result = await authenticate({ newContext: async options => { assert.equal(options.serviceWorkers, 'block'); return context; } }, kc, app, 'opspilot-e2e-owner', 'disposable-password');
    assert.deepEqual(Object.keys(result).sort(), ['expiresAt', 'token']);
    assert.equal(result.token, token); assert.ok(closed && frontendAborted && applicationAborted);
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
});

test('wrong identity and authentication destinations fail before creating any browser context', async () => {
    const browser = { newContext: () => { throw Error('Must not allocate a context'); } };
    await assert.rejects(() => authenticate(browser, 'http://outside.invalid', 'http://localhost:5173', 'opspilot-e2e-owner', 'disposable'), /Unexpected authentication target/);
    await assert.rejects(() => authenticate(browser, 'http://localhost:8082', 'http://outside.invalid', 'opspilot-e2e-owner', 'disposable'), /Unexpected authentication target/);
    await assert.rejects(() => authenticate(browser, 'http://localhost:8082', 'http://localhost:5173', 'unrelated', 'disposable'), /Unexpected authentication target/);
});
