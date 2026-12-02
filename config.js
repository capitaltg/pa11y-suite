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

const fs = require('fs');

const environment = (process.env.NODE_ENV || 'development');
const jsonPath = `./config/${environment}.json`;
const jsPath = `./config/${environment}.js`;

if (fs.existsSync(jsonPath)) {
	module.exports = withEnvOidc(require(jsonPath));
} else if (fs.existsSync(jsPath)) {
	module.exports = withEnvOidc(require(jsPath));
} else {
	// Puppeteer launch options for the headless browser that drives flow runs and
	// the /api/run endpoint. Override the executable / flags via env.
	const chromeLaunchConfig = {
		args: ['--no-sandbox', '--disable-setuid-sandbox']
	};
	const chromiumFlags = env('CHROMIUM_FLAGS', undefined);
	const chromiumExecutable = env('CHROMIUM_EXECUTABLE', undefined);
	if (chromiumFlags) {
		chromeLaunchConfig.args = chromiumFlags.split(',');
	}
	if (chromiumExecutable) {
		chromeLaunchConfig.executablePath = chromiumExecutable;
	}

	module.exports = {
		port: Number(env('PORT', '4000')),
		noindex: env('NOINDEX', 'true') === 'true',
		readonly: env('READONLY', 'false') === 'true',
		chromeLaunchConfig,
		oidc: oidcFromEnv(),

		// Database for the dashboard's own data (flows/journeys, runs, verdicts).
		// If no connection string is given, the dashboard uses an embedded
		// PGlite (Postgres-in-WASM) database persisted to `embeddedDir` — so it
		// runs standalone (e.g. `docker run`) with no external Postgres. Set
		// DATABASE_URL to use an external Postgres instead.
		postgres: {
			connectionString: env('DATABASE_URL', env('POSTGRES_URL', '')),
			embeddedDir: env('PGLITE_DATA_DIR', '.pgdata')
		},
		// Where screenshot images and their metadata are stored. Defaults to the
		// local filesystem (public/screenshots); set SCREENSHOT_STORAGE=s3 for
		// persistence/scalability across instances.
		storage: {
			driver: env('SCREENSHOT_STORAGE', 'local'),
			s3: {
				bucket: env('SCREENSHOT_S3_BUCKET', undefined),
				region: env('SCREENSHOT_S3_REGION', env('AWS_REGION', undefined)),
				prefix: env('SCREENSHOT_S3_PREFIX', 'screenshots'),
				// Optional: custom endpoint for S3-compatible stores (MinIO, R2…).
				endpoint: env('SCREENSHOT_S3_ENDPOINT', undefined),
				// Seconds a served screenshot URL stays valid.
				signedUrlExpiry: Number(env('SCREENSHOT_S3_URL_EXPIRY', '3600'))
			}
		}
	};
}

// OIDC login. Leave OIDC_ISSUER_URL unset to run without login; once it's
// set, the other values are required and every page except /health needs a
// signed-in user.
function oidcFromEnv() {
	return {
		issuerBaseURL: env('OIDC_ISSUER_URL', ''),
		clientID: env('OIDC_CLIENT_ID', ''),
		clientSecret: env('OIDC_CLIENT_SECRET', ''),
		// Public URL of this dashboard, e.g. https://pa11y.example.com
		baseURL: env('OIDC_BASE_URL', ''),
		// Encrypts the session cookie; at least 32 random characters.
		secret: env('OIDC_SESSION_SECRET', ''),
		scope: env('OIDC_SCOPE', 'openid profile email'),
		// Client_secret_basic (default) or client_secret_post, to match the
		// IdP's client registration.
		clientAuthMethod: env('OIDC_CLIENT_AUTH_METHOD', ''),
		// Also sign out of the IdP; set to false for IdPs without an
		// end_session_endpoint (e.g. Google).
		idpLogout: env('OIDC_IDP_LOGOUT', 'true') !== 'false'
	};
}

// Login settings in the environment still apply when a config file is used,
// so a file without an `oidc` section can't silently turn login off.
function withEnvOidc(fileConfig) {
	return {
		...fileConfig,
		oidc: fileConfig.oidc || oidcFromEnv()
	};
}

function env(name, defaultValue) {
	const value = process.env[name];
	return typeof value === 'string' ? value : defaultValue;
}
