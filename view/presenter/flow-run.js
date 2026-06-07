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

const screenshot = require('../../lib/screenshot');
const boxes = require('./boxes');
const diffIssues = require('./diff');
const wcag = require('../../lib/wcag');

module.exports = presentRunDetail;

// Findings for a step, preferring the enriched `issues` list (newer runs) and
// falling back to the overlay `boxes` (older runs stored boxes only).
function stepIssues(step) {
	return step.issues || step.boxes || [];
}

// Stable fingerprint for a finding across runs (same as the diff presenter), so
// a dismissal recorded on one run matches the same finding on later runs.
function findingKey(issue) {
	return `${issue.code}||${issue.selector || ''}||${issue.message || ''}`;
}

function countByType(issues) {
	const counts = {
		error: 0,
		warning: 0,
		notice: 0
	};
	issues.forEach(issue => {
		if (counts[issue.type] !== undefined) {
			counts[issue.type] += 1;
		}
	});
	return counts;
}

function criterionLabel(issue) {
	const criterion = wcag.criterion(wcag.criterionNumberForIssue(issue));
	return criterion ? `${criterion.number} ${criterion.title}` : null;
}

// Group active findings by type (error/warning/notice) for the full per-page
// list, tagging each with its WCAG criterion and the key needed to dismiss it.
function groupFindings(issues, stepIndex) {
	const grouped = {
		error: [],
		warning: [],
		notice: []
	};
	issues.forEach(issue => {
		const bucket = grouped[issue.type];
		if (!bucket) {
			return;
		}
		bucket.push({
			message: issue.message,
			selector: issue.selector,
			context: issue.context,
			runner: issue.runner,
			criterion: criterionLabel(issue),
			key: findingKey(issue),
			stepIndex
		});
	});
	return grouped;
}

// The findings a reviewer has dismissed ("not an issue") on this step, for the
// collapsible "Dismissed" section — with the reason and the key to restore them.
function dismissedFindings(issues, stepIndex, dismissedMap) {
	return issues
		.filter(issue => Object.prototype.hasOwnProperty.call(dismissedMap, findingKey(issue)))
		.map(issue => ({
			type: issue.type,
			message: issue.message,
			selector: issue.selector,
			criterion: criterionLabel(issue),
			reason: dismissedMap[findingKey(issue)],
			key: findingKey(issue),
			stepIndex
		}));
}

// Map each checkpoint step of the previous run by its step index, so a current
// step can be diffed against the same page in the prior run.
function previousStepsByIndex(previousRun) {
	const byIndex = {};
	if (!previousRun) {
		return byIndex;
	}
	(previousRun.steps || []).forEach(step => {
		if (step.checkpoint) {
			byIndex[step.index] = step;
		}
	});
	return byIndex;
}

// Build the view model for a flow run's detail page: each checkpoint step gets
// its screenshot URL, overlay boxes, and per-type counts; non-checkpoint steps
// are shown as navigation-only. A per-step figureId scopes the overlay JS so
// multiple step figures on one page don't interfere.
function presentRunDetail(run, previousRun, dismissals) {
	const previousByIndex = previousStepsByIndex(previousRun);
	const dismissalsByStep = dismissals || {};
	const steps = (run.steps || []).map(step => {
		if (!step.checkpoint) {
			return {
				label: step.label,
				url: step.url,
				checkpoint: false,
				screenshotUrl: step.screenshotKey ?
					screenshot.publicUrl(run.id, step.screenshotKey) :
					null
			};
		}
		const dismissedMap = dismissalsByStep[step.index] || {};
		const isDismissed = issue => Object.prototype.hasOwnProperty.call(
			dismissedMap,
			findingKey(issue)
		);
		// Split findings (and the overlay boxes) into still-active vs dismissed.
		const activeIssues = stepIssues(step).filter(issue => !isDismissed(issue));
		const activeBoxes = (step.boxes || []).filter(box => !isDismissed(box));
		const dismissed = dismissedFindings(stepIssues(step), step.index, dismissedMap);
		const previousStep = previousByIndex[step.index];
		return {
			index: step.index,
			label: step.label,
			url: step.url,
			checkpoint: true,
			counts: countByType(activeIssues),
			typeCounts: boxes.countsByType(activeBoxes),
			unlocated: boxes.countUnlocated(activeBoxes),
			boxes: boxes.presentBoxes(activeBoxes),
			findings: groupFindings(activeIssues, step.index),
			dismissed,
			dismissedCount: dismissed.length,
			diff: previousStep ?
				diffIssues(
					activeIssues,
					stepIssues(previousStep),
					previousRun.createdAt
				) :
				{hasPrevious: false},
			screenshotUrl: step.screenshotKey ?
				screenshot.publicUrl(run.id, step.screenshotKey) :
				null,
			figureId: `fig-${step.index}`
		};
	});

	const totals = {
		error: 0,
		warning: 0,
		notice: 0
	};
	steps.forEach(step => {
		if (step.counts) {
			totals.error += step.counts.error || 0;
			totals.warning += step.counts.warning || 0;
			totals.notice += step.counts.notice || 0;
		}
	});

	return {
		id: run.id,
		status: run.status,
		error: run.error,
		createdAt: run.createdAt,
		steps,
		totals
	};
}
