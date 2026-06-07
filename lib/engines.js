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

// Maps a user-facing engine choice to the pa11y `runners` array, and back.
// axe-core and HTML_CodeSniffer catch different things, so "both" (merged) is
// offered for maximum coverage. Default is axe.

const ENGINES = {
	axe: ['axe'],
	htmlcs: ['htmlcs'],
	both: ['htmlcs', 'axe']
};

const LABELS = {
	axe: 'axe-core (recommended)',
	htmlcs: 'HTML_CodeSniffer',
	both: 'Both (axe + HTML_CodeSniffer)'
};

const DEFAULT_ENGINE = 'axe';

function runnersFor(engine) {
	return (ENGINES[engine] || ENGINES[DEFAULT_ENGINE]).slice();
}

// Reverse a stored runners array to an engine choice. Legacy tasks with no
// runners ran on pa11y's default (htmlcs).
function engineFor(runners) {
	if (!runners || !runners.length) {
		return 'htmlcs';
	}
	if (runners.length > 1) {
		return 'both';
	}
	return ENGINES[runners[0]] ? runners[0] : 'htmlcs';
}

// Option list for a <select>, with the current choice marked selected.
function options(selected) {
	const current = selected || DEFAULT_ENGINE;
	return Object.keys(LABELS).map(value => ({
		value,
		label: LABELS[value],
		selected: value === current
	}));
}

// Human label for a runners array (for display on results).
function label(runners) {
	return LABELS[engineFor(runners)];
}

module.exports = {
	runnersFor,
	engineFor,
	options,
	label,
	DEFAULT_ENGINE
};
