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

const bodyParser = require('body-parser');
const compression = require('compression');
const {EventEmitter} = require('events');
const express = require('express');
const hbs = require('express-hbs');
const morgan = require('morgan');
const {nanoid} = require('nanoid');
const http = require('http');
const path = require('path');
const pkg = require('./package.json');
const {loadAuth} = require('./lib/auth');

module.exports = initApp;

function initApp(config, callback) {
	config = defaultConfig(config);

	const app = new EventEmitter();

	app.express = express();
	app.server = http.createServer(app.express);

	try {
		loadMiddleware(app, config);
	} catch (error) {
		return callback(error);
	}

	// View engine
	loadViewEngine(app, config);

	// Load routes
	loadRoutes(app, config);

	// Error handling
	loadErrorHandling(app, config, callback);
}

function defaultConfig(config) {
	if (typeof config.noindex !== 'boolean') {
		config.noindex = true;
	}
	if (typeof config.readonly !== 'boolean') {
		config.readonly = false;
	}
	return config;
}

function loadMiddleware(app, config) {
	app.express.use(compression());

	// Adds an ID to every request, used later for logging
	app.express.use(addRequestId);

	// Logging middleware
	morgan.token('id', request => {
		return request.id;
	});

	// Log the start of all HTTP requests
	const startLog = '[:date[iso] #:id] Started :method :url for :remote-addr';
	// Immediate: true is required to log the request
	//  before the response happens
	app.express.use(morgan(startLog, {immediate: true}));

	// Log the end of all HTTP requests
	const endLog = '[:date[iso] #:id] Completed :status :res[content-length] in :response-time ms';
	app.express.use(morgan(endLog));

	// App assets (styles, scripts, fonts) are served before login so the
	// signed-out and sign-in-failed pages render without starting a login.
	const publicDir = path.join(__dirname, 'public');
	const maxAge = (process.env.NODE_ENV === 'production' ? 604800000 : 0);
	for (const dir of ['css', 'js', 'fonts']) {
		app.express.use(`/${dir}`, express.static(path.join(publicDir, dir), {maxAge}));
	}
	app.express.get('/favicon.png', (request, response) => {
		response.sendFile(path.join(publicDir, 'favicon.png'), {maxAge});
	});

	// OIDC login (when configured). Mounted before the remaining static files
	// so locally stored screenshots aren't reachable without signing in.
	const authEnabled = loadAuth(app.express, config.oidc);

	// Remaining public files (screenshots). Behind login, they must not be
	// kept by shared caches or reused from the browser cache after sign-out.
	app.express.use(express.static(publicDir, {
		maxAge,
		setHeaders: authEnabled ?
			response => response.setHeader('Cache-Control', 'private, no-store') :
			undefined
	}));

	// General express config
	app.express.disable('x-powered-by');
	app.express.use(bodyParser.urlencoded({
		extended: true
	}));
}

function loadViewEngine(app, config) {
	app.express.engine('html', hbs.express4({
		extname: '.html',
		contentHelperName: 'content',
		layoutsDir: path.join(__dirname, 'view', 'layout'),
		partialsDir: path.join(__dirname, 'view', 'partial'),
		defaultLayout: path.join(__dirname, 'view', 'layout', 'default')
	}));
	app.express.set('views', path.join(__dirname, 'view'));
	app.express.set('view engine', 'html');

	// View helpers
	require('./view/helper/date')(hbs);
	require('./view/helper/string')(hbs);
	require('./view/helper/url')(hbs);
	require('./view/helper/conditionals')(hbs);

	// Populate view locals
	app.express.locals = {
		lang: 'en',
		year: (new Date()).getFullYear(),
		version: pkg.version,
		repo: pkg.homepage,
		bugtracker: pkg.bugs,
		noindex: config.noindex,
		readonly: config.readonly,
		siteMessage: config.siteMessage,
		settings: {}
	};

	app.express.use((request, response, next) => {
		response.locals.isHomePage = (request.path === '/');
		response.locals.host = request.hostname;
		next();
	});
}

function loadRoutes(app, config) {
	// Health check endpoint.
	require('./route/health')(app);

	// '/' redirects to the flow list (the dashboard's primary concept).
	require('./route/index')(app);
	// JSON API for CI (runs a URL via pa11y directly) and screenshot serving.
	require('./route/api')(app);
	require('./route/screenshot')(app);

	// Flows are the only stateful concept; everything lives under /flows.
	require('./route/flow')(app, config);
}

function loadErrorHandling(app, config, callback) {
	app.express.get('*', (request, response) => {
		response.status(404);
		response.render('404');
	});
	app.express.use((error, request, response, next) => {
		/* eslint no-unused-vars: 'off' */
		if (error.code === 'ECONNREFUSED') {
			error = new Error('Could not connect to the database (PostgreSQL)');
		}
		app.emit('route-error', error);
		if (process.env.NODE_ENV !== 'production') {
			response.locals.error = error;
		}
		response.status(500);
		response.render('500');
	});

	app.server.listen(config.port, error => {
		callback(error, app);
	});
}

// Express middleware
function addRequestId(request, response, next) {
	// Create a random request (nano)id, 10 characters long
	// Nano ids are [0-9A-Za-z_-] so chance of collision is 1 in 64^10
	// If a site has so much traffic that this chance is too high
	//  we probably have worse things to worry about
	request.id = nanoid(10);
	next();
}
