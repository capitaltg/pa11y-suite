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

const kleur = require('kleur');

const config = require('./config');
const initDashboard = require('./app');
const db = require('./lib/db');
const {isEnabled: isAuthEnabled} = require('./lib/auth');

initDashboard(config, (error, app) => {
	if (error) {
		console.error(error.stack);
		process.exit(1);
	}

	setupSignalHandlers(app);
	logStartup(app);
	setupErrorLogging(app);
	setupDatabase();
});

// Create the dashboard's own (Postgres) tables for flows. Non-fatal: if
// Postgres isn't reachable the rest of the dashboard still runs; flow pages
// will report the error until it's available.
function setupDatabase() {
	db.migrate()
		.then(() => db.describe())
		.then(label => {
			console.log(kleur.grey('database: %s — schema ready'), label);
		})
		.catch(migrateError => {
			console.error(kleur.yellow('Warning: could not initialise the database (flows unavailable)'));
			console.error(kleur.grey(migrateError.message));
		});
}

// Handle SIGINT and SIGTERM signals so hopefully in-flight requests and
// Chromium processes are not orphaned on shutdown
function setupSignalHandlers(app) {
	function gracefulShutdown(signal) {
		console.log(`\nGracefully shutting down (${signal})`);
		app.server.close(() => {
			console.log('HTTP server closed');
			process.exit(0);
		});
	}
	process.on('SIGINT', () => gracefulShutdown('SIGINT'));
	process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

// Log both the intended URI and the actual bound address, which can differ when
// the OS assigns a different port or the app binds to 0.0.0.0 vs localhost
function logStartup(app) {
	const mode = process.env.NODE_ENV;
	const dashboardAddress = app.server.address();
	console.log(kleur.underline().magenta('\nPa11y Dashboard started'));
	console.log(kleur.grey('mode:               %s'), mode);
	console.log(kleur.grey('uri (intended):     %s'), `http://localhost:${config.port}/`);
	console.log(
		kleur.grey('login:              %s'),
		isAuthEnabled(config.oidc) ?
			`OIDC (${config.oidc.issuerBaseURL})` :
			'disabled (no OIDC_ISSUER_URL)'
	);
	const oidcEnvVars = Object.keys(process.env).filter(name => name.startsWith('OIDC_'));
	if (!isAuthEnabled(config.oidc) && oidcEnvVars.length) {
		console.warn(kleur.yellow(
			`Warning: login is DISABLED but ${oidcEnvVars.join(', ')} ${oidcEnvVars.length > 1 ? 'are' : 'is'} set` +
			' — set OIDC_ISSUER_URL (or the oidc.issuerBaseURL config value) to enable it'
		));
	}
	console.log(
		kleur.grey(`uri (actual, ${dashboardAddress.family}): %s`),
		`http://${dashboardAddress.address}:${dashboardAddress.port}/`
	);
}

// Route errors are emitted as events rather than crashing the process
// so they need an explicit listener to be logged
function setupErrorLogging(app) {
	app.on('route-error', routeError => {
		const stack = (routeError.stack ? routeError.stack.split('\n') : [routeError.message]);
		const msg = kleur.red(stack.shift());
		console.error('');
		console.error(msg);
		console.error(kleur.grey(stack.join('\n')));
	});
}
