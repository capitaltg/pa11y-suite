'use strict';

// OIDC protocol fields are snake_case by spec.
/* eslint camelcase: 'off' */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('proclaim');

const initApp = require('../../app');
const {validate, localPath} = require('../../lib/auth');

const CLIENT_ID = 'pa11y-suite';
const {publicKey, privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
const jwk = {...publicKey.export({format: 'jwk'}),
	kid: 'test',
	alg: 'RS256',
	use: 'sig'};

function base64url(value) {
	return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

function signIdToken(claims) {
	const unsigned = `${base64url({alg: 'RS256',
		typ: 'JWT',
		kid: 'test'})}.${base64url(claims)}`;
	const signature = crypto
		.sign('RSA-SHA256', Buffer.from(unsigned), privateKey)
		.toString('base64url');
	return `${unsigned}.${signature}`;
}

function readBody(request) {
	return new Promise(resolve => {
		let body = '';
		request.on('data', chunk => (body += chunk));
		request.on('end', () => resolve(body));
	});
}

// Minimal stand-in for an IdP: discovery, JWKS, and a token endpoint that
// accepts any code and issues an ID token for the nonce it was last sent.
function startFakeIssuer({endSession = true} = {}) {
	const state = {
		nonce: undefined,
		tokenError: undefined,
		lastTokenRequest: undefined
	};
	return new Promise(resolve => {
		const server = http.createServer(async (request, response) => {
			const issuer = `http://127.0.0.1:${server.address().port}`;
			response.setHeader('Content-Type', 'application/json');
			if (request.url === '/.well-known/openid-configuration') {
				return response.end(JSON.stringify({
					issuer,
					authorization_endpoint: `${issuer}/authorize`,
					token_endpoint: `${issuer}/token`,
					jwks_uri: `${issuer}/jwks`,
					end_session_endpoint: endSession ? `${issuer}/logout` : undefined,
					response_types_supported: ['code'],
					subject_types_supported: ['public'],
					id_token_signing_alg_values_supported: ['RS256']
				}));
			}
			if (request.url === '/jwks') {
				return response.end(JSON.stringify({keys: [jwk]}));
			}
			if (request.url === '/token' && request.method === 'POST') {
				state.lastTokenRequest = {
					authorization: request.headers.authorization,
					body: new URLSearchParams(await readBody(request))
				};
				if (state.tokenError) {
					response.statusCode = 400;
					return response.end(JSON.stringify({error: state.tokenError}));
				}
				const now = Math.floor(Date.now() / 1000);
				return response.end(JSON.stringify({
					access_token: 'access-token',
					token_type: 'Bearer',
					expires_in: 300,
					id_token: signIdToken({
						iss: issuer,
						aud: CLIENT_ID,
						sub: 'user-1',
						name: 'Test User',
						email: 'test@example.com',
						nonce: state.nonce,
						iat: now,
						exp: now + 300
					})
				}));
			}
			response.statusCode = 404;
			response.end('{}');
		});
		server.state = state;
		server.listen(0, '127.0.0.1', () => resolve(server));
	});
}

function cookiesFrom(response) {
	return response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
}

function startDashboard(oidc) {
	return new Promise((resolve, reject) => {
		initApp({port: 0,
			oidc}, (error, app) => (error ? reject(error) : resolve(app)));
	});
}

const OIDC = {
	clientID: CLIENT_ID,
	clientSecret: 'client-secret',
	baseURL: 'http://localhost:4000',
	secret: 'a'.repeat(32)
};

// Drives a full sign-in starting from `path`; returns the callback response
// (whose Location is where the user ends up) and the resulting session cookie.
async function signIn(context, startPath) {
	const start = await fetch(`${context.baseUrl}${startPath}`, {redirect: 'manual'});
	const authorize = new URL(start.headers.get('location'));
	context.issuer.state.nonce = authorize.searchParams.get('nonce');
	const params = new URLSearchParams({
		code: 'abc',
		state: authorize.searchParams.get('state')
	});
	const callback = await fetch(`${context.baseUrl}/callback?${params}`, {
		redirect: 'manual',
		headers: {cookie: cookiesFrom(start)}
	});
	return {callback,
		cookie: cookiesFrom(callback)};
}

describe('OIDC login', function() {
	before(async function() {
		this.issuer = await startFakeIssuer();
		this.issuerBaseURL = `http://127.0.0.1:${this.issuer.address().port}`;
		this.app = await startDashboard({...OIDC,
			issuerBaseURL: this.issuerBaseURL});
		this.baseUrl = `http://127.0.0.1:${this.app.server.address().port}`;
	});

	after(function() {
		this.app.server.close();
		this.issuer.close();
	});

	it('keeps the health check public, however the path is written', async function() {
		for (const urlPath of ['/health', '/health/', '/HEALTH']) {
			const response = await fetch(`${this.baseUrl}${urlPath}`, {redirect: 'manual'});
			assert.strictEqual(response.status, 200, urlPath);
		}
	});

	it('redirects pages to the IdP', async function() {
		const response = await fetch(`${this.baseUrl}/flows?x=1`, {redirect: 'manual'});
		assert.strictEqual(response.status, 302);
		const location = new URL(response.headers.get('location'));
		assert.strictEqual(`${location.origin}${location.pathname}`, `${this.issuerBaseURL}/authorize`);
		assert.strictEqual(location.searchParams.get('client_id'), CLIENT_ID);
		assert.strictEqual(location.searchParams.get('response_type'), 'code');
		assert.strictEqual(location.searchParams.get('redirect_uri'), 'http://localhost:4000/callback');
		assert.strictEqual(location.searchParams.get('code_challenge_method'), 'S256');
		assert.ok(location.searchParams.get('code_challenge'));
	});

	it('does not serve screenshots without login', async function() {
		const response = await fetch(`${this.baseUrl}/screenshots/x/y.png`, {redirect: 'manual'});
		assert.strictEqual(response.status, 302);
	});

	it('serves app styles, scripts and the favicon without login', async function() {
		for (const asset of ['/css/a11y.css', '/js/site.min.js', '/favicon.png']) {
			const response = await fetch(`${this.baseUrl}${asset}`, {redirect: 'manual'});
			assert.strictEqual(response.status, 200, asset);
		}
	});

	it('answers API requests with 401 instead of a redirect', async function() {
		for (const urlPath of ['/api/run', '/API/run']) {
			const url = `${this.baseUrl}${urlPath}?url=https://example.com/`;
			const response = await fetch(url, {redirect: 'manual'});
			assert.strictEqual(response.status, 401, urlPath);
			assert.deepEqual(await response.json(), {error: 'Authentication required.'});
		}
	});

	it('redirects an unauthenticated POST to the IdP', async function() {
		const response = await fetch(`${this.baseUrl}/flows/new`, {
			method: 'POST',
			redirect: 'manual'
		});
		assert.strictEqual(response.status, 302);
		assert.match(response.headers.get('location'), /\/authorize\?/);
	});

	it('signs in, returns to the requested page, and shows the user', async function() {
		const {callback, cookie} = await signIn(this, '/no-such-page?x=1');
		assert.strictEqual(callback.status, 302);
		assert.strictEqual(callback.headers.get('location'), '/no-such-page?x=1');

		// Client secret sent with HTTP Basic auth by default, plus the PKCE verifier.
		const tokenRequest = this.issuer.state.lastTokenRequest;
		assert.match(tokenRequest.authorization, /^Basic /);
		assert.isNull(tokenRequest.body.get('client_secret'));
		assert.ok(tokenRequest.body.get('code_verifier'));

		const page = await fetch(`${this.baseUrl}/no-such-page?x=1`, {
			redirect: 'manual',
			headers: {cookie}
		});
		assert.strictEqual(page.status, 404);
		const html = await page.text();
		assert.include(html, 'Signed in as <strong>Test User</strong>');
		assert.include(html, 'href="/logout"');
	});

	it('never returns the user to another site after sign-in', async function() {
		const {callback} = await signIn(this, '//evil.example/x');
		assert.strictEqual(callback.headers.get('location'), '/');
	});

	it('ignores a backslash return path too', async function() {
		// Fetch() normalises backslashes, so send the raw request line.
		const location = await new Promise((resolve, reject) => {
			http.get({
				host: '127.0.0.1',
				port: this.app.server.address().port,
				path: '/\\evil.example/x'
			}, response => {
				response.resume();
				resolve(response.headers.location);
			}).on('error', reject);
		});
		assert.match(location, /\/authorize\?/);
		// The return target itself is sealed in the encrypted transaction
		// cookie, so check the helper that produces it directly.
		assert.strictEqual(localPath('/\\evil.example/x'), '/');
		assert.strictEqual(localPath('/flows?x=1'), '/flows?x=1');
	});

	it('keeps screenshots out of shared and post-sign-out caches', async function() {
		const dir = path.join(__dirname, '../../public/screenshots/oidc-test');
		fs.mkdirSync(dir, {recursive: true});
		fs.writeFileSync(path.join(dir, 'shot.png'), 'png');
		try {
			const {cookie} = await signIn(this, '/');
			const response = await fetch(`${this.baseUrl}/screenshots/oidc-test/shot.png`, {
				headers: {cookie}
			});
			assert.strictEqual(response.status, 200);
			assert.strictEqual(response.headers.get('cache-control'), 'private, no-store');
		} finally {
			fs.rmSync(dir, {recursive: true,
				force: true});
		}
	});

	it('treats a token-endpoint failure as a server error, not an expired sign-in', async function() {
		this.issuer.state.tokenError = 'invalid_client';
		try {
			const {callback} = await signIn(this, '/');
			assert.strictEqual(callback.status, 500);
		} finally {
			this.issuer.state.tokenError = undefined;
		}
	});

	it('signs out of the IdP too, landing on a public signed-out page', async function() {
		const {cookie} = await signIn(this, '/');
		const logout = await fetch(`${this.baseUrl}/logout`, {redirect: 'manual',
			headers: {cookie}});
		assert.strictEqual(logout.status, 302);
		const location = new URL(logout.headers.get('location'));
		assert.strictEqual(`${location.origin}${location.pathname}`, `${this.issuerBaseURL}/logout`);
		assert.strictEqual(
			location.searchParams.get('post_logout_redirect_uri'),
			'http://localhost:4000/signed-out'
		);

		const page = await fetch(`${this.baseUrl}/signed-out`, {redirect: 'manual'});
		assert.strictEqual(page.status, 200);
		const html = await page.text();
		assert.include(html, 'You have signed out');
		assert.notInclude(html, 'Signed in as');
	});

	it('shows a friendly page when the IdP denies access', async function() {
		const start = await fetch(`${this.baseUrl}/`, {redirect: 'manual'});
		const state = new URL(start.headers.get('location')).searchParams.get('state');
		const params = new URLSearchParams({error: 'access_denied',
			state});
		const response = await fetch(`${this.baseUrl}/callback?${params}`, {
			redirect: 'manual',
			headers: {cookie: cookiesFrom(start)}
		});
		assert.strictEqual(response.status, 403);
		assert.include(await response.text(), 'allowed to use this dashboard');
	});

	it('shows a friendly page when a sign-in attempt has expired', async function() {
		const response = await fetch(`${this.baseUrl}/callback?code=abc&state=stale`, {
			redirect: 'manual'
		});
		assert.strictEqual(response.status, 400);
		assert.include(await response.text(), 'Sign-in failed');
	});
});

describe('OIDC login with an IdP that has no logout endpoint', function() {
	before(async function() {
		this.issuer = await startFakeIssuer({endSession: false});
		const issuerBaseURL = `http://127.0.0.1:${this.issuer.address().port}`;
		this.apps = [
			await startDashboard({...OIDC,
				issuerBaseURL}),
			await startDashboard({...OIDC,
				issuerBaseURL,
				idpLogout: false})
		];
	});

	after(function() {
		this.apps.forEach(app => app.server.close());
		this.issuer.close();
	});

	for (const [index, label] of [[0, 'by default'], [1, 'with OIDC_IDP_LOGOUT=false']]) {
		it(`signs out locally ${label}`, async function() {
			const context = {
				issuer: this.issuer,
				baseUrl: `http://127.0.0.1:${this.apps[index].server.address().port}`
			};
			const {cookie} = await signIn(context, '/');
			const logout = await fetch(`${context.baseUrl}/logout`, {
				redirect: 'manual',
				headers: {cookie}
			});
			assert.strictEqual(logout.status, 302);
			assert.match(logout.headers.get('location'), /\/signed-out$/);

			// The session cookie is cleared, so the next page needs login again.
			const after = await fetch(`${context.baseUrl}/no-such-page`, {
				redirect: 'manual',
				headers: {cookie: cookiesFrom(logout)}
			});
			assert.strictEqual(after.status, 302);
			assert.match(after.headers.get('location'), /\/authorize\?/);
		});
	}
});

describe('OIDC login with client_secret_post', function() {
	before(async function() {
		this.issuer = await startFakeIssuer();
		this.app = await startDashboard({
			...OIDC,
			issuerBaseURL: `http://127.0.0.1:${this.issuer.address().port}`,
			clientAuthMethod: 'client_secret_post'
		});
		this.baseUrl = `http://127.0.0.1:${this.app.server.address().port}`;
	});

	after(function() {
		this.app.server.close();
		this.issuer.close();
	});

	it('sends the client secret in the token request body', async function() {
		const {callback} = await signIn(this, '/');
		assert.strictEqual(callback.status, 302);
		const tokenRequest = this.issuer.state.lastTokenRequest;
		assert.isUndefined(tokenRequest.authorization);
		assert.strictEqual(tokenRequest.body.get('client_secret'), 'client-secret');
	});
});

describe('OIDC config validation', function() {
	const complete = {
		issuerBaseURL: 'https://idp.example.com',
		clientID: 'id',
		clientSecret: 'secret',
		baseURL: 'https://pa11y.example.com',
		secret: 'a'.repeat(32)
	};

	it('accepts a complete config', function() {
		validate(complete);
	});

	it('names the missing settings and their env vars', function() {
		assert.throws(
			() => validate({...complete,
				clientSecret: '',
				baseURL: ''}),
			/clientSecret \(OIDC_CLIENT_SECRET\), baseURL \(OIDC_BASE_URL\)/
		);
	});

	it('rejects an unknown client auth method', function() {
		assert.throws(
			() => validate({...complete,
				clientAuthMethod: 'none'}),
			/OIDC_CLIENT_AUTH_METHOD must be one of/
		);
	});

	it('rejects a short session secret', function() {
		assert.throws(() => validate({...complete,
			secret: 'short'}), /at least 32 characters/);
	});

	it('refuses to start the dashboard when half-configured', async function() {
		let error;
		try {
			await startDashboard({issuerBaseURL: 'https://idp.example.com'});
		} catch (startError) {
			error = startError;
		}
		assert.match(error && error.message, /OIDC login is enabled but missing/);
	});
});
