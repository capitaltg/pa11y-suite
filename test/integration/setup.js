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

const {Pool} = require('pg');
const createNavigator = require('./helper/navigate');

// The dashboard is expected to be already running and pointed at the SAME
// Postgres database this suite cleans between tests. Start it first, e.g.:
//   DATABASE_URL=postgres://pa11y:pa11y@127.0.0.1:5432/pa11y_dashboard_test \
//   PORT=4000 node index.js
const config = {
	host: process.env.HOST || '0.0.0.0',
	port: Number(process.env.PORT) || 4000
};

const connectionString = process.env.DATABASE_URL ||
	process.env.POSTGRES_URL ||
	'postgres://pa11y:pa11y@127.0.0.1:5432/pa11y_dashboard_test';

const pool = new Pool({connectionString});

// Reset the dashboard's own tables so each test starts from a known state.
// Truncating flows cascades to flow_runs; manual_results has no FK to flows.
async function resetData() {
	await pool.query('TRUNCATE flows, manual_results CASCADE');
}

async function assertDashboardIsAvailable(baseUrl) {
	try {
		const response = await fetch(baseUrl);
		if (!response.ok && response.status !== 302) {
			console.error('Service found but returned an error. HTTP status:', response.status);
			throw Error();
		}
	} catch (error) {
		console.error('Service under test not found or returned error.');
		throw error;
	}
}

before(async function() {
	this.baseUrl = `http://${config.host}:${config.port}`;
	await assertDashboardIsAvailable(this.baseUrl);

	this.pool = pool;
	this.last = {};
	this.navigate = createNavigator(this.baseUrl, this.last);

	await resetData();
});

afterEach(async function() {
	await resetData();
});

after(async function() {
	await pool.end();
});
