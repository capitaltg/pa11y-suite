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

const wcag = require('../../lib/wcag');

module.exports = presentManual;

// Build the rows for the manual-review form: every in-scope WCAG criterion,
// with automated finding counts (as guidance) and the stored human verdict.
function presentManual(standard, issues, verdicts) {
	const tally = {};
	(issues || []).forEach(issue => {
		const number = wcag.criterionNumberForIssue(issue);
		if (!number) {
			return;
		}
		const counts = tally[number] || {
			error: 0,
			warning: 0,
			notice: 0
		};
		if (counts[issue.type] !== undefined) {
			counts[issue.type] += 1;
		}
		tally[number] = counts;
	});

	const stored = verdicts || {};
	return wcag.criteriaForStandard(standard).map(criterion => {
		const counts = tally[criterion.number] || {
			error: 0,
			warning: 0,
			notice: 0
		};
		const verdict = stored[criterion.number] || {};
		return {
			number: criterion.number,
			title: criterion.title,
			level: criterion.level,
			autoError: counts.error,
			autoWarning: counts.warning,
			autoNotice: counts.notice,
			verdict: verdict.verdict || '',
			notes: verdict.notes || ''
		};
	});
}
