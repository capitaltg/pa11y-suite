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

const puppeteer = require('puppeteer');
const {PNG} = require('pngjs');

// WCAG relative luminance / contrast for an {red,green,blue} colour (Node side).
function nodeLuminance(paint) {
	const channel = raw => {
		const srgb = raw / 255;
		return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
	};
	return (0.2126 * channel(paint.red)) +
		(0.7152 * channel(paint.green)) +
		(0.0722 * channel(paint.blue));
}

function nodeContrast(foreground, background) {
	const lighter = Math.max(nodeLuminance(foreground), nodeLuminance(background));
	const darker = Math.min(nodeLuminance(foreground), nodeLuminance(background));
	return (lighter + 0.05) / (darker + 0.05);
}

function parseRgb(value) {
	const parts = (String(value).match(/\d+/g) || []).map(Number);
	if (parts.length < 3) {
		return null;
	}
	return {
		red: parts[0],
		green: parts[1],
		blue: parts[2]
	};
}

// Look at the pixels actually painted under an element in the screenshot and
// decide the worst-case contrast the text faces. The text glyphs are a minority
// of pixels (thin strokes) and are excluded by colour distance from the known
// foreground; the remaining prominent colours are the background — for a gradient
// or image that's several colours, and WCAG fails if ANY of them is too low, so
// we report the lowest-contrast prominent background colour. Returns null when
// there isn't enough background to judge (e.g. busy photo) — stays "needs review".
function sampleBoxContrast(png, box, foreground, required, reason) {
	const left = Math.max(0, Math.floor(box.left * png.width));
	const top = Math.max(0, Math.floor(box.top * png.height));
	const right = Math.min(png.width, Math.ceil((box.left + box.width) * png.width));
	const bottom = Math.min(png.height, Math.ceil((box.top + box.height) * png.height));
	const boxWidth = right - left;
	const boxHeight = bottom - top;
	if (boxWidth <= 0 || boxHeight <= 0) {
		return null;
	}
	// Cap the work for very large elements by striding to ~20k samples.
	const stride = Math.max(1, Math.round(Math.sqrt((boxWidth * boxHeight) / 20000)));
	const histogram = new Map();
	let total = 0;
	for (let yPos = top; yPos < bottom; yPos += stride) {
		for (let xPos = left; xPos < right; xPos += stride) {
			const offset = ((yPos * png.width) + xPos) * 4;
			if (png.data[offset + 3] >= 128) {
				const red = png.data[offset];
				const green = png.data[offset + 1];
				const blue = png.data[offset + 2];
				// Quantise to 32 levels/channel so near-identical pixels group together.
				const bucket = (Math.floor(red / 8) * 1024) +
					(Math.floor(green / 8) * 32) +
					Math.floor(blue / 8);
				const entry = histogram.get(bucket) || {
					red: 0,
					green: 0,
					blue: 0,
					count: 0
				};
				entry.red += red;
				entry.green += green;
				entry.blue += blue;
				entry.count += 1;
				histogram.set(bucket, entry);
				total += 1;
			}
		}
	}
	if (total < 8) {
		return null;
	}
	const bins = [];
	histogram.forEach(entry => {
		bins.push({
			red: Math.round(entry.red / entry.count),
			green: Math.round(entry.green / entry.count),
			blue: Math.round(entry.blue / entry.count),
			count: entry.count
		});
	});
	const distanceToFg = paint => Math.abs(paint.red - foreground.red) +
		Math.abs(paint.green - foreground.green) +
		Math.abs(paint.blue - foreground.blue);

	// Trust gate: only judge if the declared foreground colour is ACTUALLY painted
	// here (the glyph strokes show up as pixels near it). If it isn't — e.g. a
	// composite widget whose computed colour isn't the visible text colour — we
	// can't reliably pick the foreground, so leave it as "needs review".
	let foregroundPixels = 0;
	bins.forEach(paint => {
		if (distanceToFg(paint) <= 45) {
			foregroundPixels += paint.count;
		}
	});
	if (foregroundPixels < Math.max(3, total * 0.003)) {
		return null;
	}

	// Worst-case (lowest-contrast) *prominent* background colour — frequent enough
	// to be real background, not an anti-aliased glyph edge — and not the text.
	// Gradients spread their pixels across many bins, so no single bin hits 5%;
	// drop the threshold so the gradient's worst end still registers as prominent.
	const prominence = reason === 'bgGradient' ? 0.01 : 0.05;
	const backgroundMinCount = Math.max(4, Math.round(total * prominence));
	let worst = null;
	bins.forEach(paint => {
		if (paint.count < backgroundMinCount || distanceToFg(paint) < 55) {
			return;
		}
		const ratio = nodeContrast(foreground, paint);
		if (!worst || ratio < worst.ratio) {
			worst = {
				ratio,
				paint
			};
		}
	});
	if (!worst) {
		return null;
	}
	return {
		ratio: Math.round(worst.ratio * 100) / 100,
		pass: worst.ratio >= required,
		background: `rgb(${worst.paint.red}, ${worst.paint.green}, ${worst.paint.blue})`
	};
}

// For each contrast finding still "needs review" after the CSS pass, measure the
// real painted pixels from the screenshot to reach a definitive verdict.
function refineContrastWithPixels(image, located, contrastByIndex) {
	const pending = Object.keys(contrastByIndex)
		.filter(key => contrastByIndex[key] && contrastByIndex[key].indeterminate);
	if (!pending.length) {
		return;
	}
	let png = null;
	try {
		png = PNG.sync.read(image);
	} catch {
		return;
	}
	pending.forEach(key => {
		const entry = contrastByIndex[key];
		const box = located.boxes[Number(key)];
		const foreground = parseRgb(entry.foreground);
		if (!box || !foreground || !entry.required) {
			return;
		}
		// sampleBoxContrast only returns a verdict when it could corroborate the
		// foreground colour against the actual pixels (so a pass is trustworthy,
		// and composite widgets where the computed colour is wrong stay null →
		// "needs review"). A pass or fail from here is safe to show.
		const verdict = sampleBoxContrast(png, box, foreground, entry.required, entry.reason);
		if (!verdict) {
			return;
		}
		contrastByIndex[key] = {
			ratio: verdict.ratio,
			required: entry.required,
			pass: verdict.pass,
			indeterminate: false,
			source: 'screenshot',
			reason: null,
			foreground: entry.foreground,
			background: verdict.background
		};
	});
}

// Pa11y does not expose its action runner through its public API, so we reach
// into its internals to replay a task's actions with behaviour identical to the
// real accessibility run. This is guarded: if the internal module ever moves,
// annotation degrades to "no actions replayed" rather than crashing.
let runAction = null;
try {
	runAction = require('pa11y/lib/action');
} catch {
	runAction = null;
}

// Match Pa11y's default viewport so element positions line up with how the page
// is assessed during a normal run.
const VIEWPORT = {
	width: 1280,
	height: 1024
};

const noopLog = {
	debug() {},
	error() {},
	info() {},
	log() {}
};

// Captures a full-page screenshot AND the bounding box of every issue's element
// in a single browser session, so the image and the boxes are guaranteed to be
// in the same coordinate space. Boxes are returned as fractions of the full
// page size, which lets the UI overlay them at any rendered image size.
async function generate(options) {
	const {task, issues, chromeLaunchConfig} = options;
	const browser = await puppeteer.launch(chromeLaunchConfig || {});
	try {
		const page = await browser.newPage();
		await page.setViewport(VIEWPORT);

		const headers = Object.assign({}, task.headers || {});
		if (task.username && task.password && !headers.Authorization) {
			await page.authenticate({
				username: task.username,
				password: task.password
			});
		}
		if (Object.keys(headers).length) {
			await page.setExtraHTTPHeaders(headers);
		}

		const timeout = task.timeout || 30000;
		await page.goto(task.url, {
			waitUntil: 'networkidle2',
			timeout
		});

		// Replay the same actions the real test used (skip any screen-capture
		// action; we take our own screenshot below).
		const actionOptions = {
			log: noopLog,
			timeout
		};
		for (const actionString of (task.actions || [])) {
			const isCapture = /^(screen[ -]?capture|capture[ -]?screen)/i.test(actionString);
			if (runAction && !isCapture) {
				await runAction(browser, page, actionOptions, actionString);
			}
		}

		if (task.wait) {
			await new Promise(resolve => setTimeout(resolve, task.wait));
		}

		return capture(page, issues);
	} finally {
		await browser.close();
	}
}

// Capture a full-page screenshot of the CURRENT state of an existing page plus
// the bounding box of every issue's element, in the same coordinate space.
// Boxes are fractions of the full page size (resolution-independent overlay).
// Used both by generate() (single-page tasks) and the flow runner (which is
// already inside a live session at each checkpoint).
async function capture(page, issues) {
	const image = await page.screenshot({fullPage: true});

	const selectors = (issues || []).map(issue => issue.selector || null);
	const located = await page.evaluate(selectorList => {
		const pageWidth = Math.max(
			document.documentElement.scrollWidth,
			document.body ? document.body.scrollWidth : 0
		);
		const pageHeight = Math.max(
			document.documentElement.scrollHeight,
			document.body ? document.body.scrollHeight : 0
		);
		const boxes = selectorList.map(selector => {
			if (!selector) {
				return null;
			}
			let element;
			try {
				element = document.querySelector(selector);
			} catch {
				return null;
			}
			if (!element) {
				return null;
			}
			const rect = element.getBoundingClientRect();
			if (!rect.width && !rect.height) {
				return null;
			}
			const absLeft = rect.left + window.scrollX;
			const absTop = rect.top + window.scrollY;
			// Skip elements positioned off the rendered page (e.g. skip links
			// hidden at left:-9999px); they can't be meaningfully pinned.
			const offCanvas = (absLeft + rect.width) <= 0 ||
				(absTop + rect.height) <= 0 ||
				absLeft >= pageWidth ||
				absTop >= pageHeight;
			if (offCanvas) {
				return null;
			}
			return {
				left: absLeft / pageWidth,
				top: absTop / pageHeight,
				width: rect.width / pageWidth,
				height: rect.height / pageHeight
			};
		});
		return {
			pageWidth,
			pageHeight,
			boxes
		};
	}, selectors);

	const contrastByIndex = await measureContrast(page, issues);
	// Resolve any "needs review" contrast findings against the real screenshot
	// pixels (handles gradients/images/translucent overlays the CSS pass can't).
	refineContrastWithPixels(image, located, contrastByIndex);

	// Findings axe flagged but our pixel measurement clears: foreground was
	// corroborated against the painted pixels (sampleBoxContrast's trust gate)
	// AND the measured ratio meets the WCAG threshold. These are axe false
	// positives — drop them entirely so counts reflect reality.
	const suppressedIndexes = new Set();
	(issues || []).forEach((issue, index) => {
		const contrast = contrastByIndex[index];
		if (!contrast || contrast.indeterminate || contrast.source !== 'screenshot') {
			return;
		}
		if (contrast.pass === true && typeof contrast.ratio === 'number') {
			suppressedIndexes.add(index);
		}
	});

	const boxes = (issues || [])
		.map((issue, index) => ({
			type: issue.type,
			code: issue.code,
			message: issue.message,
			selector: issue.selector,
			box: located.boxes[index],
			contrast: contrastByIndex[index] || null,
			suppressed: suppressedIndexes.has(index)
		}))
		.filter(entry => !entry.suppressed);

	return {
		image,
		pageWidth: located.pageWidth,
		pageHeight: located.pageHeight,
		boxes,
		suppressedIndexes: Array.from(suppressedIndexes)
	};
}

// Measure the WCAG contrast ratio for each colour-contrast finding, keyed by
// issue index: {ratio, required, foreground, background, pass, indeterminate,
// reason}. We composite the real visual stack at the element (via
// elementsFromPoint, so a fixed/translucent overlay over scrolling content is
// handled) and flag backgrounds we can't resolve (gradients/images) as
// "indeterminate" — matching how axe reports those as "needs review".
async function measureContrast(page, issues) {
	const entries = (issues || [])
		.map((issue, index) => ({
			index,
			selector: issue.selector
		}))
		.filter(entry => entry.selector && (issues[entry.index].code === 'color-contrast'));
	if (!entries.length) {
		return {};
	}
	try {
		return await page.evaluate(items => {
			/* eslint-disable id-length, object-property-newline, no-mixed-operators */
			const color = (red, green, blue, alpha) => ({red, green, blue, alpha});
			const parseColor = value => {
				const parts = (String(value).match(/[\d.]+/g) || []).map(Number);
				if (parts.length < 3) {
					return null;
				}
				return color(parts[0], parts[1], parts[2], parts[3] === undefined ? 1 : parts[3]);
			};
			// Composite `top` over `bottom` (straight-alpha "source-over").
			const over = (top, bottom) => {
				const alpha = top.alpha + bottom.alpha * (1 - top.alpha);
				if (alpha === 0) {
					return color(0, 0, 0, 0);
				}
				const mix = (tch, bch) =>
					(tch * top.alpha + bch * bottom.alpha * (1 - top.alpha)) / alpha;
				return color(
					mix(top.red, bottom.red),
					mix(top.green, bottom.green),
					mix(top.blue, bottom.blue),
					alpha
				);
			};
			const luminance = paint => {
				const channel = raw => {
					const srgb = raw / 255;
					return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
				};
				return 0.2126 * channel(paint.red) +
					0.7152 * channel(paint.green) +
					0.0722 * channel(paint.blue);
			};
			const ratioOf = (foreground, background) => {
				const lighter = Math.max(luminance(foreground), luminance(background));
				const darker = Math.min(luminance(foreground), luminance(background));
				return (lighter + 0.05) / (darker + 0.05);
			};
			const toRgb = paint =>
				`rgb(${Math.round(paint.red)}, ${Math.round(paint.green)}, ${Math.round(paint.blue)})`;

			const output = {};
			items.forEach(item => {
				let element = null;
				try {
					element = document.querySelector(item.selector);
				} catch {
					element = null;
				}
				if (!element) {
					return;
				}
				try {
					element.scrollIntoView({block: 'center', inline: 'center'});
				} catch {
					// jsdom-less environments shouldn't happen here; ignore.
				}
				// Foreground colour + required threshold are needed on every path
				// (including the pixel fallback), so compute them up front.
				const elementStyles = window.getComputedStyle(element);
				let foreground = parseColor(elementStyles.color);
				if (!foreground) {
					return;
				}
				const fontSize = parseFloat(elementStyles.fontSize) || 0;
				const bold = (parseInt(elementStyles.fontWeight, 10) || 400) >= 700;
				const large = fontSize >= 24 || (bold && fontSize >= 18.66);
				const required = large ? 3 : 4.5;
				const foregroundRgb = toRgb(foreground);
				const rect = element.getBoundingClientRect();
				const centerX = Math.min(Math.max(rect.left + rect.width / 2, 1), window.innerWidth - 1);
				const centerY = Math.min(Math.max(rect.top + rect.height / 2, 1), window.innerHeight - 1);
				let stack = [];
				try {
					stack = document.elementsFromPoint(centerX, centerY);
				} catch {
					stack = [];
				}
				const startIndex = stack.indexOf(element);
				let layers;
				if (startIndex === -1) {
					layers = [];
					let node = element;
					while (node && node.nodeType === 1) {
						layers.push(node);
						node = node.parentElement;
					}
				} else {
					layers = stack.slice(startIndex);
				}
				let background = color(0, 0, 0, 0);
				let indeterminate = false;
				let reason = null;
				for (const node of layers) {
					const styles = window.getComputedStyle(node);
					if (styles.backgroundImage && styles.backgroundImage !== 'none') {
						indeterminate = true;
						reason = (/gradient/i).test(styles.backgroundImage) ? 'bgGradient' : 'bgImage';
						break;
					}
					const paint = parseColor(styles.backgroundColor);
					if (paint && paint.alpha > 0) {
						background = over(background, paint);
						if (background.alpha >= 0.99) {
							break;
						}
					}
				}
				if (indeterminate) {
					// Background couldn't be resolved from CSS (gradient/image) — the
					// pixel pass will try to settle it. Carry foreground + threshold.
					output[item.index] = {
						indeterminate: true,
						reason,
						required,
						foreground: foregroundRgb
					};
					return;
				}
				if (background.alpha < 0.99) {
					// Never reached an opaque layer — assume the page's white base.
					background = over(background, color(255, 255, 255, 1));
				}
				if (foreground.alpha < 1) {
					foreground = over(foreground, background);
				}
				const ratio = ratioOf(foreground, background);
				// Every finding here was flagged by axe. If our CSS measurement can't
				// reproduce a failure (we computed a pass), defer to the pixel pass /
				// review rather than claim "meets" and contradict the error.
				output[item.index] = {
					ratio: Math.round(ratio * 100) / 100,
					required,
					indeterminate: ratio >= required,
					reason: ratio >= required ? 'unconfirmed' : null,
					foreground: toRgb(foreground),
					background: toRgb(background)
				};
			});
			return output;
			/* eslint-enable id-length, object-property-newline, no-mixed-operators */
		}, entries);
	} catch {
		// Page navigated away or evaluation failed — no contrast data.
		return {};
	}
}

module.exports = {
	generate,
	capture,
	VIEWPORT
};
