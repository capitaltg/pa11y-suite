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

const pa11y = require('pa11y');
const config = require('../config');

// Run pa11y against a single URL and return a compact, CI-friendly result.
// Used by the JSON API (route/api.js) for shift-left gating.
module.exports = async function runUrl(options) {
	const result = await pa11y(options.url, {
		standard: options.standard || 'WCAG2AA',
		runners: (options.runners && options.runners.length) ? options.runners : ['axe'],
		includeWarnings: true,
		includeNotices: true,
		chromeLaunchConfig: config.chromeLaunchConfig || {}
	});
	const issues = result.issues || [];
	const counts = {
		total: issues.length,
		error: 0,
		warning: 0,
		notice: 0
	};
	issues.forEach(issue => {
		if (counts[issue.type] !== undefined) {
			counts[issue.type] += 1;
		}
	});
	return {
		url: result.pageUrl || options.url,
		documentTitle: result.documentTitle,
		counts,
		issues
	};
};
