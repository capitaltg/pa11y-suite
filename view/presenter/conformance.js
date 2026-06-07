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

module.exports = presentConformance;

// Human verdict -> {status label, bootstrap class}.
const VERDICT_LABELS = {
	supports: {
		status: 'Supports',
		statusClass: 'success'
	},
	partially: {
		status: 'Partially Supports',
		statusClass: 'warning'
	},
	'does-not': {
		status: 'Does Not Support',
		statusClass: 'danger'
	},
	na: {
		status: 'Not Applicable',
		statusClass: 'default'
	}
};

// Build a WCAG success-criterion conformance view, combining automated findings
// with manual (human) verdicts. A manual verdict, when present, is authoritative
// (a person evaluated it). Without one, the status is derived from automated
// findings — and automation can never assert "Supports", only flag problems or
// say a criterion still needs manual review.
function presentConformance(result, standard, manualVerdicts) {
	const issues = (result && result.results) || [];
	const verdicts = manualVerdicts || {};
	const tally = {};
	let unmapped = 0;
	issues.forEach(issue => {
		const number = wcag.criterionNumberForIssue(issue);
		if (!number || !wcag.criterion(number)) {
			unmapped += 1;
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

	const summary = {
		supports: 0,
		partially: 0,
		fail: 0,
		na: 0,
		review: 0,
		pending: 0
	};
	const rows = wcag.criteriaForStandard(standard).map(criterion => {
		const counts = tally[criterion.number] || {
			error: 0,
			warning: 0,
			notice: 0
		};
		const manual = verdicts[criterion.number];
		let status;
		let statusClass;
		let source;
		if (manual && VERDICT_LABELS[manual.verdict]) {
			({status, statusClass} = VERDICT_LABELS[manual.verdict]);
			source = 'manual';
			tallySummary(summary, manual.verdict);
		} else if (counts.error > 0) {
			status = 'Does Not Support';
			statusClass = 'danger';
			source = 'automated';
			summary.fail += 1;
		} else if (counts.warning > 0 || counts.notice > 0) {
			status = 'Needs review';
			statusClass = 'warning';
			source = 'automated';
			summary.review += 1;
		} else {
			status = 'Needs manual review';
			statusClass = 'default';
			source = 'automated';
			summary.pending += 1;
		}
		return {
			number: criterion.number,
			title: criterion.title,
			level: criterion.level,
			error: counts.error,
			warning: counts.warning,
			notice: counts.notice,
			status,
			statusClass,
			source,
			notes: (manual && manual.notes) || ''
		};
	});

	return {
		standard,
		rows,
		unmapped,
		summary,
		total: rows.length
	};
}

function tallySummary(summary, verdict) {
	if (verdict === 'supports') {
		summary.supports += 1;
	} else if (verdict === 'partially') {
		summary.partially += 1;
	} else if (verdict === 'does-not') {
		summary.fail += 1;
	} else if (verdict === 'na') {
		summary.na += 1;
	}
}
