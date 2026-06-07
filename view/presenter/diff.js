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

module.exports = diffIssues;

// Identity of a single finding instance for diffing across runs: same rule on
// the same element with the same message is "the same" finding.
function issueKey(issue) {
	return `${issue.code}||${issue.selector || ''}||${issue.message || ''}`;
}

function summarise(issue) {
	return {
		type: issue.type,
		code: issue.code,
		message: issue.message,
		selector: issue.selector,
		runner: issue.runner
	};
}

// Compare a run's findings against the previous run's. Returns what's new
// (regressions / freshly surfaced), what's fixed (gone since last time), and
// how many carried over unchanged.
function diffIssues(currentIssues, previousIssues, previousDate) {
	if (!previousIssues) {
		return {hasPrevious: false};
	}
	const current = currentIssues || [];
	const previousKeys = new Set(previousIssues.map(issueKey));
	const currentKeys = new Set(current.map(issueKey));

	const added = current.filter(issue => !previousKeys.has(issueKey(issue)));
	const fixed = previousIssues.filter(issue => !currentKeys.has(issueKey(issue)));
	const LIMIT = 50;

	return {
		hasPrevious: true,
		previousDate,
		newIssues: added.slice(0, LIMIT).map(summarise),
		fixedIssues: fixed.slice(0, LIMIT).map(summarise),
		newCount: added.length,
		fixedCount: fixed.length,
		newTruncated: added.length > LIMIT,
		fixedTruncated: fixed.length > LIMIT,
		unchangedCount: current.length - added.length,
		changed: added.length > 0 || fixed.length > 0
	};
}
