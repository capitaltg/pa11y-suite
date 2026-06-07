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

// WCAG 2.1 Level A & AA success criteria (Revised Section 508 incorporates
// WCAG 2.0 Level AA by reference; 2.1 is a superset). Used to map findings to
// criteria and drive the conformance / VPAT report.
const CRITERIA = [
	['1.1.1', 'Non-text Content', 'A'],
	['1.2.1', 'Audio-only and Video-only (Prerecorded)', 'A'],
	['1.2.2', 'Captions (Prerecorded)', 'A'],
	['1.2.3', 'Audio Description or Media Alternative (Prerecorded)', 'A'],
	['1.2.4', 'Captions (Live)', 'AA'],
	['1.2.5', 'Audio Description (Prerecorded)', 'AA'],
	['1.3.1', 'Info and Relationships', 'A'],
	['1.3.2', 'Meaningful Sequence', 'A'],
	['1.3.3', 'Sensory Characteristics', 'A'],
	['1.3.4', 'Orientation', 'AA'],
	['1.3.5', 'Identify Input Purpose', 'AA'],
	['1.4.1', 'Use of Color', 'A'],
	['1.4.2', 'Audio Control', 'A'],
	['1.4.3', 'Contrast (Minimum)', 'AA'],
	['1.4.4', 'Resize Text', 'AA'],
	['1.4.5', 'Images of Text', 'AA'],
	['1.4.10', 'Reflow', 'AA'],
	['1.4.11', 'Non-text Contrast', 'AA'],
	['1.4.12', 'Text Spacing', 'AA'],
	['1.4.13', 'Content on Hover or Focus', 'AA'],
	['2.1.1', 'Keyboard', 'A'],
	['2.1.2', 'No Keyboard Trap', 'A'],
	['2.1.4', 'Character Key Shortcuts', 'A'],
	['2.2.1', 'Timing Adjustable', 'A'],
	['2.2.2', 'Pause, Stop, Hide', 'A'],
	['2.3.1', 'Three Flashes or Below Threshold', 'A'],
	['2.4.1', 'Bypass Blocks', 'A'],
	['2.4.2', 'Page Titled', 'A'],
	['2.4.3', 'Focus Order', 'A'],
	['2.4.4', 'Link Purpose (In Context)', 'A'],
	['2.4.5', 'Multiple Ways', 'AA'],
	['2.4.6', 'Headings and Labels', 'AA'],
	['2.4.7', 'Focus Visible', 'AA'],
	['2.5.1', 'Pointer Gestures', 'A'],
	['2.5.2', 'Pointer Cancellation', 'A'],
	['2.5.3', 'Label in Name', 'A'],
	['2.5.4', 'Motion Actuation', 'A'],
	['3.1.1', 'Language of Page', 'A'],
	['3.1.2', 'Language of Parts', 'AA'],
	['3.2.1', 'On Focus', 'A'],
	['3.2.2', 'On Input', 'A'],
	['3.2.3', 'Consistent Navigation', 'AA'],
	['3.2.4', 'Consistent Identification', 'AA'],
	['3.3.1', 'Error Identification', 'A'],
	['3.3.2', 'Labels or Instructions', 'A'],
	['3.3.3', 'Error Suggestion', 'AA'],
	['3.3.4', 'Error Prevention (Legal, Financial, Data)', 'AA'],
	['4.1.1', 'Parsing', 'A'],
	['4.1.2', 'Name, Role, Value', 'A'],
	['4.1.3', 'Status Messages', 'AA']
];

const CRITERIA_BY_NUMBER = {};
CRITERIA.forEach(([number, title, level]) => {
	CRITERIA_BY_NUMBER[number] = {
		number,
		title,
		level
	};
});

// axe-core rule id -> WCAG success criterion (the primary one). axe doesn't
// surface its wcag tags per issue through pa11y, so this lookup covers the
// common rules; unmapped rules fall through to "uncategorised".
const AXE_RULE_CRITERIA = {
	'area-alt': '1.1.1',
	'aria-allowed-attr': '4.1.2',
	'aria-allowed-role': '4.1.2',
	'aria-command-name': '4.1.2',
	'aria-hidden-body': '4.1.2',
	'aria-hidden-focus': '4.1.2',
	'aria-input-field-name': '4.1.2',
	'aria-required-attr': '4.1.2',
	'aria-required-children': '1.3.1',
	'aria-required-parent': '1.3.1',
	'aria-roles': '4.1.2',
	'aria-toggle-field-name': '4.1.2',
	'aria-valid-attr': '4.1.2',
	'aria-valid-attr-value': '4.1.2',
	'button-name': '4.1.2',
	bypass: '2.4.1',
	'color-contrast': '1.4.3',
	'definition-list': '1.3.1',
	dlitem: '1.3.1',
	'document-title': '2.4.2',
	'duplicate-id': '4.1.1',
	'duplicate-id-active': '4.1.1',
	'duplicate-id-aria': '4.1.1',
	'form-field-multiple-labels': '3.3.2',
	'frame-title': '4.1.2',
	'html-has-lang': '3.1.1',
	'html-lang-valid': '3.1.1',
	'html-xml-lang-mismatch': '3.1.1',
	'image-alt': '1.1.1',
	'input-button-name': '4.1.2',
	'input-image-alt': '1.1.1',
	label: '4.1.2',
	'link-in-text-block': '1.4.1',
	'link-name': '4.1.2',
	list: '1.3.1',
	listitem: '1.3.1',
	'meta-refresh': '2.2.1',
	'meta-viewport': '1.4.4',
	'object-alt': '1.1.1',
	'role-img-alt': '1.1.1',
	'scope-attr-valid': '1.3.1',
	'select-name': '4.1.2',
	'server-side-image-map': '2.1.1',
	'svg-img-alt': '1.1.1',
	'td-headers-attr': '1.3.1',
	'th-has-data-cells': '1.3.1',
	'valid-lang': '3.1.2',
	'video-caption': '1.2.2'
};

// Extract the WCAG success criterion number from a finding, or null.
// HTMLCS codes look like WCAG2AA.Principle1.Guideline1_1.1_1_1.H37 — the
// X_Y_Z segment is the criterion. axe codes are rule ids (looked up above).
function criterionNumberForIssue(issue) {
	if (!issue || !issue.code) {
		return null;
	}
	const htmlcsMatch = issue.code.match(/\b(\d+)_(\d+)_(\d+)\b/);
	if (htmlcsMatch) {
		return `${htmlcsMatch[1]}.${htmlcsMatch[2]}.${htmlcsMatch[3]}`;
	}
	if (AXE_RULE_CRITERIA[issue.code]) {
		return AXE_RULE_CRITERIA[issue.code];
	}
	return null;
}

function criterion(number) {
	return CRITERIA_BY_NUMBER[number] || null;
}

// Criteria in scope for a standard ('WCAG2A' -> A only; 'WCAG2AA'/'Section508'
// -> A + AA). AAA isn't enumerated here.
function criteriaForStandard(standard) {
	const includeAA = standard !== 'WCAG2A';
	return CRITERIA
		.filter(([, , level]) => level === 'A' || (includeAA && level === 'AA'))
		.map(([number]) => CRITERIA_BY_NUMBER[number]);
}

module.exports = {
	CRITERIA_BY_NUMBER,
	criterionNumberForIssue,
	criterion,
	criteriaForStandard
};
