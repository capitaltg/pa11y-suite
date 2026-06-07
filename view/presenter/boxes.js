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

// Shared presentation of bounding boxes (as captured by lib/annotate) for the
// screenshot overlay — used by both single-page results and flow run steps.
// A box entry is {type, code, message, selector, box:{left,top,width,height}|null}
// where the box coordinates are fractions of the full page.

const boxColors = {
	error: '#d0021b',
	warning: '#f5a623',
	notice: '#4a90d9'
};

function toPercent(fraction) {
	return `${(fraction * 100).toFixed(3)}%`;
}

// Friendly explanations for a colour-contrast result that needs human review.
const CONTRAST_REASONS = {
	unconfirmed: 'couldn’t confirm against the background — verify manually',
	bgGradient: 'background is a gradient',
	bgImage: 'background image behind the text',
	imgNode: 'element contains an image',
	bgOverlap: 'overlapping elements',
	fgAlpha: 'semi-transparent text',
	elmPartiallyObscured: 'element partially obscured',
	elmPartiallyObscuring: 'element overlaps others',
	equalRatio: 'foreground and background are identical',
	shortTextContent: 'too little text to judge'
};

// Human-readable summary of a colour-contrast result (or null). Every finding
// here was flagged by axe, so we only ever report a confident *failure* (with the
// measured ratio) or "needs review" (with a reason) — never a pass, which would
// contradict the flag.
function presentContrast(contrast) {
	if (!contrast) {
		return null;
	}
	const hasRatio = typeof contrast.ratio === 'number' && contrast.ratio > 0;
	if (!contrast.indeterminate && !hasRatio) {
		return null;
	}
	return {
		indeterminate: Boolean(contrast.indeterminate),
		pass: contrast.pass === true,
		measured: contrast.source === 'screenshot',
		ratio: hasRatio ? contrast.ratio.toFixed(2) : null,
		required: contrast.required,
		reason: CONTRAST_REASONS[contrast.reason] || contrast.reason || null,
		foreground: contrast.foreground,
		background: contrast.background
	};
}

// Whether a box actually sits on the rendered page (off-canvas elements such as
// skip links produce out-of-range coordinates and shouldn't be drawn).
function onPage(box) {
	return Boolean(box) &&
		(box.left + box.width) > 0 &&
		(box.top + box.height) > 0 &&
		box.left < 1 &&
		box.top < 1;
}

// Turn located boxes into self-contained, absolutely-positioned overlay styles.
function presentBoxes(boxes) {
	if (!Array.isArray(boxes)) {
		return [];
	}
	return boxes
		.filter(entry => onPage(entry.box))
		.map((entry, index) => {
			const color = boxColors[entry.type] || boxColors.notice;
			const {left, top, width, height} = entry.box;
			const declarations = [
				'position:absolute',
				`left:${toPercent(left)}`,
				`top:${toPercent(top)}`,
				`width:${toPercent(width)}`,
				`height:${toPercent(height)}`,
				`border:2px solid ${color}`,
				`background:${color}26`,
				'box-sizing:border-box'
			];
			return {
				index: index + 1,
				type: entry.type,
				message: entry.message,
				selector: entry.selector,
				color,
				style: declarations.join(';'),
				contrast: presentContrast(entry.contrast)
			};
		});
}

// Count findings that couldn't be pinned to the page (null or off-canvas box).
function countUnlocated(boxes) {
	if (!Array.isArray(boxes)) {
		return 0;
	}
	return boxes.filter(entry => !onPage(entry.box)).length;
}

// Per-type {located, total} tallies so overlay counts reconcile with the totals.
function countsByType(boxes) {
	const counts = {
		error: {
			located: 0,
			total: 0
		},
		warning: {
			located: 0,
			total: 0
		},
		notice: {
			located: 0,
			total: 0
		}
	};
	(boxes || []).forEach(entry => {
		const tally = counts[entry.type];
		if (!tally) {
			return;
		}
		tally.total += 1;
		if (onPage(entry.box)) {
			tally.located += 1;
		}
	});
	return counts;
}

module.exports = {
	boxColors,
	onPage,
	presentBoxes,
	countUnlocated,
	countsByType
};
