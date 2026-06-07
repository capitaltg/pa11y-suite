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

const runUrl = require('../lib/run-url');
const engines = require('../lib/engines');

// JSON API for CI/CD: run a URL on demand and gate on an error threshold.
// Responds 200 when errors <= threshold, 422 when over, so a CI step can fail
// the build on HTTP status alone. NOTE: this endpoint is unauthenticated like
// the rest of the dashboard — protect it at the network layer for public use.
module.exports = function apiRoutes(app) {
	function handle(request, response) {
		const url = request.query.url || (request.body && request.body.url);
		if (!url) {
			return response.status(400).json({error: 'A "url" query parameter is required.'});
		}
		const standard = request.query.standard || 'WCAG2AA';
		const engine = request.query.engine || engines.DEFAULT_ENGINE;
		const runners = engines.runnersFor(engine);
		const parsedThreshold = parseInt(request.query.threshold, 10);
		const threshold = Number.isNaN(parsedThreshold) ? 0 : parsedThreshold;
		const includeIssues = request.query.full === '1' || request.query.full === 'true';

		return runUrl({
			url,
			standard,
			runners
		})
			.then(result => {
				const pass = result.counts.error <= threshold;
				const body = {
					url: result.url,
					documentTitle: result.documentTitle,
					standard,
					engine,
					threshold,
					counts: result.counts,
					pass
				};
				if (includeIssues) {
					body.issues = result.issues.map(issue => ({
						type: issue.type,
						code: issue.code,
						message: issue.message,
						selector: issue.selector,
						runner: issue.runner
					}));
				}
				return response.status(pass ? 200 : 422).json(body);
			})
			.catch(error => response.status(500).json({error: error.message || String(error)}));
	}

	app.express.get('/api/run', handle);
	app.express.post('/api/run', handle);
};
