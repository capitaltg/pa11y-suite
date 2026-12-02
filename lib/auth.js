// This file is part of Pa11y Dashboard.
//
// Pa11y Dashboard is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Pa11y Dashboard is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Pa11y Dashboard.  If not, see <http://www.gnu.org/licenses/>.
'use strict';

// OIDC login. When `config.oidc.issuerBaseURL` is set, every request except
// the health check requires a signed-in user; otherwise the dashboard runs
// open as before. Sessions live in an encrypted cookie, so no server-side
// session store is needed and multiple instances work without sticky sessions.

const {auth} = require('express-openid-connect');

// Paths reachable without signing in. `/health` is for liveness probes and
// `/signed-out` is where users land after signing out (so they aren't silently
// signed straight back in). The login/callback/logout routes are served by the
// OIDC middleware itself.
const PUBLIC_PATHS = new Set(['/health', '/signed-out']);

// How the client secret is sent to the IdP's token endpoint.
const CLIENT_AUTH_METHODS = ['client_secret_basic', 'client_secret_post'];

const REQUIRED = ['issuerBaseURL', 'clientID', 'clientSecret', 'baseURL', 'secret'];

const ENV_NAMES = {
	issuerBaseURL: 'OIDC_ISSUER_URL',
	clientID: 'OIDC_CLIENT_ID',
	clientSecret: 'OIDC_CLIENT_SECRET',
	baseURL: 'OIDC_BASE_URL',
	secret: 'OIDC_SESSION_SECRET'
};

function isEnabled(oidc) {
	return Boolean(oidc && oidc.issuerBaseURL);
}

// Fail fast on a half-configured setup rather than silently running open.
function validate(oidc) {
	const missing = REQUIRED.filter(key => !oidc[key]);
	if (missing.length) {
		const names = missing
			.map(key => `${key} (${ENV_NAMES[key]})`)
			.join(', ');
		throw new Error(`OIDC login is enabled but missing: ${names}`);
	}
	if (String(oidc.secret).length < 32) {
		throw new Error('OIDC session secret (OIDC_SESSION_SECRET) must be at least 32 characters');
	}
	if (oidc.clientAuthMethod && !CLIENT_AUTH_METHODS.includes(oidc.clientAuthMethod)) {
		throw new Error(`OIDC_CLIENT_AUTH_METHOD must be one of: ${CLIENT_AUTH_METHODS.join(', ')}`);
	}
}

function loadAuth(expressApp, oidc) {
	if (!isEnabled(oidc)) {
		return false;
	}
	validate(oidc);

	expressApp.use(auth({
		issuerBaseURL: oidc.issuerBaseURL,
		baseURL: oidc.baseURL,
		clientID: oidc.clientID,
		clientSecret: oidc.clientSecret,
		clientAuthMethod: oidc.clientAuthMethod || 'client_secret_basic',
		secret: oidc.secret,
		// Enforced by requireLogin below so /health can stay public.
		authRequired: false,
		// Also end the IdP session on logout. Needs the IdP to publish an
		// end_session_endpoint; turn off (OIDC_IDP_LOGOUT=false) for IdPs that
		// don't, such as Google.
		idpLogout: oidc.idpLogout !== false,
		routes: {
			postLogoutRedirect: '/signed-out'
		},
		authorizationParams: {
			// eslint-disable-next-line camelcase
			response_type: 'code',
			scope: oidc.scope || 'openid profile email'
		}
	}));

	// Errors from the OIDC routes (e.g. the user isn't assigned to the app,
	// or a login attempt expired).
	expressApp.use(signInErrorHandler);

	expressApp.use(requireLogin);

	expressApp.use((request, response, next) => {
		response.locals.currentUser = displayName(request.oidc.user);
		next();
	});

	expressApp.get('/signed-out', (request, response) => {
		response.render('signed-out');
	});

	return true;
}

// Express routes are case-insensitive and ignore a trailing slash, so match
// paths the same way.
function normalizePath(path) {
	return path.toLowerCase().replace(/\/+$/, '') || '/';
}

function requireLogin(request, response, next) {
	const path = normalizePath(request.path);
	if (PUBLIC_PATHS.has(path) || request.oidc.isAuthenticated()) {
		return next();
	}
	// Programmatic callers can't follow an interactive login redirect.
	if (path === '/api' || path.startsWith('/api/')) {
		return response.status(401).json({error: 'Authentication required.'});
	}
	// Only GETs can be replayed after login; anything else (e.g. a form POST
	// from an expired session) goes back to the home page.
	const isGet = request.method === 'GET' || request.method === 'HEAD';
	return response.oidc.login({returnTo: isGet ? localPath(request.originalUrl) : '/'});
}

// Return target after login, restricted to a path on this site so a crafted
// link (`//evil.example`, `/\evil.example`) can't bounce users elsewhere.
function localPath(url) {
	return /^\/(?![/\\])/.test(url) && !url.includes('\\') ? url : '/';
}

// Login-attempt problems the user can act on (an expired or replayed
// attempt, an authorization code that's already been used).
const EXPIRED_ATTEMPT = /auth_verification|"state"|nonce/i;

function signInErrorHandler(error, request, response, next) {
	const path = normalizePath(request.path);
	if (path === '/logout') {
		// The local session is already cleared by this point; this is almost
		// always an IdP without an end_session_endpoint (e.g. Google).
		console.warn(`IdP sign-out failed (${error.message}); signed out locally only. ` +
			'Set OIDC_IDP_LOGOUT=false if your IdP has no end_session_endpoint.');
		return response.redirect('/signed-out');
	}
	if (path !== '/callback') {
		return next(error);
	}
	const denied = error.error === 'access_denied';
	const expired = error.error === 'invalid_grant' || EXPIRED_ATTEMPT.test(error.message);
	if (!denied && !expired) {
		// Misconfiguration or an IdP outage: surface it like any other error.
		return next(error);
	}
	console.error(`Sign-in failed: ${oneLine(error.error_description || error.message)}`);
	response.status(denied ? 403 : 400);
	return response.render('sign-in-failed', {denied});
}

// Error text from the IdP is attacker-controllable; keep it to one log line.
function oneLine(text) {
	return String(text).replace(/[\r\n]+/g, ' ');
}

function displayName(user) {
	if (!user) {
		return undefined;
	}
	return user.name || user.email || user.preferred_username || user.sub;
}

module.exports = {
	loadAuth,
	isEnabled,
	validate,
	localPath
};
