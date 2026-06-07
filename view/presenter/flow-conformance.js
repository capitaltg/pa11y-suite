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

const presentConformance = require('./conformance');
const wcag = require('../../lib/wcag');

module.exports = presentFlowConformance;

// Worst-first ranking, so the flow rollup reflects the least-conformant page
// for each criterion.
const RANK = {
	'Does Not Support': 0,
	'Partially Supports': 1,
	'Needs review': 2,
	'Needs manual review': 3,
	Supports: 4,
	'Not Applicable': 5
};

function stepIssues(step) {
	return step.issues || step.boxes || [];
}

// Per-page conformance for each checkpoint step, plus a flow-level rollup that
// takes the worst status across pages for every criterion.
function presentFlowConformance(run, standard, verdictsByStep) {
	const steps = (run.steps || [])
		.filter(step => step.checkpoint)
		.map(step => ({
			index: step.index,
			label: step.label,
			url: step.url,
			conformance: presentConformance(
				{results: stepIssues(step)},
				standard,
				(verdictsByStep && verdictsByStep[step.index]) || {}
			)
		}));

	// Aggregate: for each criterion, keep the worst row seen across pages.
	const worst = {};
	steps.forEach(step => {
		step.conformance.rows.forEach(row => {
			const current = worst[row.number];
			if (!current || RANK[row.status] < RANK[current.status]) {
				worst[row.number] = row;
			}
		});
	});

	const summary = {
		supports: 0,
		partially: 0,
		fail: 0,
		na: 0,
		review: 0,
		pending: 0
	};
	const rollup = wcag.criteriaForStandard(standard).map(criterion => {
		const row = worst[criterion.number] || {
			status: 'Needs manual review',
			statusClass: 'default'
		};
		bumpSummary(summary, row.status);
		return {
			number: criterion.number,
			title: criterion.title,
			level: criterion.level,
			status: row.status,
			statusClass: row.statusClass
		};
	});

	return {
		standard,
		steps,
		rollup,
		summary,
		total: rollup.length
	};
}

function bumpSummary(summary, status) {
	if (status === 'Supports') {
		summary.supports += 1;
	} else if (status === 'Partially Supports') {
		summary.partially += 1;
	} else if (status === 'Does Not Support') {
		summary.fail += 1;
	} else if (status === 'Not Applicable') {
		summary.na += 1;
	} else if (status === 'Needs review') {
		summary.review += 1;
	} else {
		summary.pending += 1;
	}
}
