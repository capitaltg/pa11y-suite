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
const pa11y = require('pa11y');
const annotate = require('./annotate');
const screenshot = require('./screenshot');
const {expandAction} = require('./flow-actions');

// Replay the same actions pa11y uses, via its (internal) action runner.
let runAction = null;
try {
	runAction = require('pa11y/lib/action');
} catch {
	runAction = null;
}

const noopLog = {
	debug() {},
	error() {},
	info() {},
	log() {}
};

const STEP_TIMEOUT = 30000;

// Wait for the page to truly settle after a step's actions. Network-idle alone
// isn't enough for SPAs that redirect client-side after loading (e.g. an OAuth
// callback that shows "Completing sign in…" then navigates to the dashboard):
// we wait for network idle, and while the URL keeps changing we settle again,
// bounded by STEP_TIMEOUT. A short grace window catches a late redirect that
// fires just after the network went quiet.
async function settlePage(page) {
	const deadline = Date.now() + STEP_TIMEOUT;
	let previousUrl = null;
	while (Date.now() < deadline) {
		const remaining = deadline - Date.now();
		try {
			await page.waitForNetworkIdle({
				idleTime: 700,
				timeout: remaining
			});
		} catch {
			// Long-polling/websockets never fully idle — fall through to the check.
		}
		const currentUrl = page.url();
		if (currentUrl === previousUrl) {
			const grace = Math.min(1500, deadline - Date.now());
			if (grace <= 0) {
				return;
			}
			const navigated = await page
				.waitForNavigation({
					timeout: grace,
					waitUntil: 'networkidle2'
				})
				.then(() => true)
				.catch(() => false);
			if (!navigated) {
				return;
			}
		}
		previousUrl = page.url();
	}
}

function countByType(issues) {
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
	return counts;
}

// Run a whole flow in ONE browser session: apply auth, open the start URL, then
// for each step replay its actions and — at checkpoints — run pa11y against the
// live page (ignoreUrl so it analyses the current state without navigating) and
// capture a screenshot + bounding boxes. Returns the per-step results to store.
async function run(flow, options) {
	const chromeLaunchConfig = (options && options.chromeLaunchConfig) || {};
	const runId = options.runId;
	const browser = await puppeteer.launch(chromeLaunchConfig);
	const stepResults = [];
	try {
		const page = await browser.newPage();
		await page.setViewport(annotate.VIEWPORT);

		const auth = flow.auth || {};
		const headers = Object.assign({}, auth.headers || {});
		if (auth.username && auth.password) {
			await page.authenticate({
				username: auth.username,
				password: auth.password
			});
		}
		if (Object.keys(headers).length) {
			await page.setExtraHTTPHeaders(headers);
		}

		await page.goto(flow.startUrl, {
			waitUntil: 'networkidle2',
			timeout: STEP_TIMEOUT
		});

		const actionOptions = {
			log: noopLog,
			timeout: STEP_TIMEOUT
		};

		// When enabled, review the Start URL itself as an automatic first
		// checkpoint (no actions — the page is already open from the goto above).
		const effectiveSteps = [];
		if (flow.reviewLanding) {
			effectiveSteps.push({
				label: 'Landing page',
				actions: [],
				checkpoint: true
			});
		}
		(flow.steps || []).forEach(step => effectiveSteps.push(step));

		for (let index = 0; index < effectiveSteps.length; index += 1) {
			stepResults.push(await runStep(effectiveSteps[index], index, {
				browser,
				page,
				flow,
				runId,
				actionOptions
			}));
		}

		return stepResults;
	} finally {
		await browser.close();
	}
}

// Replay one step's actions, then (if it's a checkpoint) analyse the live page
// and capture a screenshot + boxes. Returns the step result to persist.
async function runStep(step, index, context) {
	const {browser, page, flow, runId, actionOptions} = context;
	const label = step.label || `Step ${index + 1}`;

	for (const actionString of (step.actions || [])) {
		if (runAction) {
			// Expand friendly sugar (e.g. click "Sign In") to a canonical action.
			await runAction(browser, page, actionOptions, expandAction(actionString));
		}
	}

	// An action such as a navigating click (e.g. submitting a login form) can
	// leave a navigation in flight, and SPAs often perform a *further* client-side
	// redirect after the network goes idle — e.g. an OAuth callback page that
	// briefly shows "Completing sign in…" before navigating to the dashboard.
	// Re-settle while the page keeps moving so the checkpoint analyses the final
	// landed page rather than an intermediate loader (and so we don't tear down
	// the execution context mid-analysis).
	if ((step.actions || []).length) {
		await settlePage(page);
	}

	const url = page.url();
	if (!step.checkpoint) {
		// Not reviewed for accessibility, but still capture a screenshot — handy
		// for debugging where a flow ended up at a navigation-only step.
		const captured = await annotate.capture(page, []);
		const screenshotKey = `step-${index}`;
		await screenshot.putImage(runId, screenshotKey, captured.image);
		return {
			index,
			label,
			url,
			checkpoint: false,
			pageWidth: captured.pageWidth,
			pageHeight: captured.pageHeight,
			screenshotKey
		};
	}

	// Analyse the live page without re-navigating.
	const result = await pa11y(url, {
		browser,
		page,
		ignoreUrl: true,
		standard: flow.standard,
		runners: (flow.runners && flow.runners.length) ? flow.runners : ['axe'],
		includeWarnings: true,
		includeNotices: true,
		log: noopLog
	});
	const issues = result.issues || [];
	const captured = await annotate.capture(page, issues);
	const screenshotKey = `step-${index}`;
	await screenshot.putImage(runId, screenshotKey, captured.image);
	// Drop axe findings the pixel pass confidently cleared (see annotate.js)
	// so counts, the findings list, and the overlay all agree.
	const suppressed = new Set(captured.suppressedIndexes || []);
	const visibleIssues = issues.filter((_issue, idx) => !suppressed.has(idx));

	return {
		index,
		label,
		url,
		checkpoint: true,
		counts: countByType(visibleIssues),
		pageWidth: captured.pageWidth,
		pageHeight: captured.pageHeight,
		boxes: captured.boxes,
		// Full findings for this page, powering the per-step findings list,
		// 508 report, diff, and manual review.
		issues: visibleIssues.map(issue => ({
			type: issue.type,
			code: issue.code,
			message: issue.message,
			selector: issue.selector,
			context: issue.context,
			runner: issue.runner,
			runnerExtras: issue.runnerExtras
		})),
		screenshotKey
	};
}

module.exports = {run};
