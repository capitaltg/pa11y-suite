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

const httpHeaders = require('http-headers');
const flowRepo = require('../lib/flow-repository');
const flowRunner = require('../lib/flow-runner');
const screenshot = require('../lib/screenshot');
const presentRunDetail = require('../view/presenter/flow-run');
const presentFlowConformance = require('../view/presenter/flow-conformance');
const presentManual = require('../view/presenter/manual');
const manualRepo = require('../lib/manual-repository');
const getStandards = require('../data/standards');
const engines = require('../lib/engines');
const crawler = require('../lib/crawler');

// Manual-verdict storage key for a flow step (reuses the manual_results table).
function manualKey(flowId, stepIndex) {
	return `flow:${flowId}:${stepIndex}`;
}

// Routes for multi-page accessibility flows (journeys). Flows live in Postgres
// (see lib/flow-repository). The "/flows/new" route must be registered before
// "/flows/:id" so "new" isn't captured as an id, and all flow routes must be
// registered before the task "/:id" catch-all (done in app.js).
module.exports = function flowRoutes(app, config) {
	app.express.get('/flows', (request, response, next) => {
		listFlows()
			.then(flows => {
				response.render('flow/list', {
					flows,
					readonly: config.readonly,
					isFlowsPage: true,
					added: (typeof request.query.added !== 'undefined'),
					deleted: (typeof request.query.deleted !== 'undefined')
				});
			})
			.catch(next);
	});

	if (!config.readonly) {
		app.express.get('/flows/new', (request, response) => {
			response.render('flow/edit', {
				standards: standardsFor(),
				engines: engines.options(),
				flow: {steps: [emptyStep()]},
				isNew: true,
				isFlowsPage: true
			});
		});

		app.express.post('/flows/new', (request, response, next) => {
			flowRepo.createFlow(flowFromBody(request.body))
				.then(flow => response.redirect(`/flows/${flow.id}?added`))
				.catch(next);
		});

		// Crawl a start URL and return discovered same-origin pages as JSON, so the
		// flow builder can turn each into a step. Discovery only — creates nothing.
		app.express.post('/flows/discover', (request, response, next) => {
			const startUrl = request.body.startUrl;
			if (!startUrl) {
				return response.status(400).json({error: 'A start URL is required.'});
			}
			const maxPages = Math.min(
				parseInt(request.body.maxPages, 10) || crawler.DEFAULT_MAX_PAGES,
				crawler.HARD_MAX_PAGES
			);
			return crawler.crawl(startUrl, {maxPages})
				.then(urls => response.json({
					pages: urls.map(url => ({
						url,
						label: pageLabel(url)
					}))
				}))
				.catch(next);
		});
	}

	app.express.get('/flows/:id', (request, response, next) => {
		Promise.all([
			flowRepo.getFlow(request.params.id),
			flowRepo.listRuns(request.params.id)
		])
			.then(([flow, runs]) => {
				if (!flow) {
					return next();
				}
				return response.render('flow/view', {
					flow: presentFlow(flow),
					runs: runs.map(presentRun),
					added: (typeof request.query.added !== 'undefined'),
					running: (typeof request.query.running !== 'undefined'),
					readonly: config.readonly,
					isFlowsPage: true
				});
			})
			.catch(next);
	});

	app.express.get('/flows/:id/runs/:rid/report', (request, response, next) => {
		Promise.all([
			flowRepo.getFlow(request.params.id),
			flowRepo.getRun(request.params.rid)
		])
			.then(([flow, run]) => {
				if (!flow || !run || run.flowId !== flow.id) {
					return next();
				}
				const indexes = (run.steps || []).filter(step => step.checkpoint).map(step => step.index);
				return Promise.all(indexes.map(index => manualRepo.getVerdicts(manualKey(flow.id, index))))
					.then(verdictArrays => {
						const verdictsByStep = {};
						indexes.forEach((index, position) => {
							verdictsByStep[index] = verdictArrays[position];
						});
						return response.render('flow/report', {
							flow: presentFlow(flow),
							run: presentRun(run),
							conformance: presentFlowConformance(run, flow.standard, verdictsByStep),
							readonly: config.readonly,
							isFlowsPage: true
						});
					});
			})
			.catch(next);
	});

	app.express.get('/flows/:id/manual', (request, response, next) => {
		Promise.all([flowRepo.getFlow(request.params.id), flowRepo.getLatestRun(request.params.id)])
			.then(([flow, run]) => {
				if (!flow) {
					return next();
				}
				const checkpoints = ((run && run.steps) || []).filter(step => step.checkpoint);
				return Promise.all(checkpoints.map(step => manualRepo.getVerdicts(manualKey(flow.id, step.index))))
					.then(verdictArrays => {
						const pages = checkpoints.map((step, position) => ({
							index: step.index,
							label: step.label,
							url: step.url,
							rows: presentManual(flow.standard, step.issues || step.boxes || [], verdictArrays[position])
						}));
						return response.render('flow/manual', {
							flow: presentFlow(flow),
							pages,
							hasRun: Boolean(run),
							saved: (typeof request.query.saved !== 'undefined'),
							readonly: config.readonly,
							isFlowsPage: true
						});
					});
			})
			.catch(next);
	});

	app.express.get('/flows/:id/runs/:rid', (request, response, next) => {
		Promise.all([
			flowRepo.getFlow(request.params.id),
			flowRepo.getRun(request.params.rid)
		])
			.then(([flow, run]) => {
				if (!flow || !run || run.flowId !== flow.id) {
					return next();
				}
				return Promise.all([
					flowRepo.getPreviousRun(flow.id, run.createdAt),
					flowRepo.listDismissals(flow.id)
				])
					.then(([previousRun, dismissals]) => response.render('flow/run', {
						flow: presentFlow(flow),
						run: presentRunDetail(run, previousRun, dismissals),
						readonly: config.readonly,
						isFlowsPage: true
					}));
			})
			.catch(next);
	});

	if (!config.readonly) {
		app.express.get('/flows/:id/edit', (request, response, next) => {
			flowRepo.getFlow(request.params.id)
				.then(flow => {
					if (!flow) {
						return next();
					}
					return response.render('flow/edit', {
						standards: standardsFor(flow.standard),
						engines: engines.options(engines.engineFor(flow.runners)),
						flow: presentFlowForEdit(flow),
						isFlowsPage: true
					});
				})
				.catch(next);
		});

		app.express.post('/flows/:id/edit', (request, response, next) => {
			flowRepo.updateFlow(request.params.id, flowFromBody(request.body))
				.then(flow => {
					if (!flow) {
						return next();
					}
					return response.redirect(`/flows/${flow.id}`);
				})
				.catch(next);
		});

		app.express.post('/flows/:id/delete', (request, response, next) => {
			flowRepo.listRuns(request.params.id)
				.then(runs => Promise.all(
					runs.map(run => screenshot.removeTask(run.id).catch(() => {}))
				))
				.then(() => flowRepo.deleteFlow(request.params.id))
				.then(() => response.redirect('/flows?deleted'))
				.catch(next);
		});

		app.express.post('/flows/:id/manual', (request, response, next) => {
			const verdictInput = request.body.verdict || {};
			const noteInput = request.body.notes || {};
			const stepIndexes = new Set(Object.keys(verdictInput).concat(Object.keys(noteInput)));
			const saves = [];
			stepIndexes.forEach(stepIndex => {
				const verdicts = {};
				const stepVerdicts = verdictInput[stepIndex] || {};
				const stepNotes = noteInput[stepIndex] || {};
				Object.keys(stepVerdicts).forEach(criterion => {
					verdicts[criterion] = {
						verdict: stepVerdicts[criterion],
						notes: stepNotes[criterion] || ''
					};
				});
				Object.keys(stepNotes).forEach(criterion => {
					if (!verdicts[criterion]) {
						verdicts[criterion] = {
							verdict: '',
							notes: stepNotes[criterion]
						};
					}
				});
				saves.push(manualRepo.saveVerdicts(manualKey(request.params.id, stepIndex), verdicts));
			});
			Promise.all(saves)
				.then(() => response.redirect(`/flows/${request.params.id}/manual?saved`))
				.catch(next);
		});

		// Dismiss ("not an issue") / restore a single automated finding for a flow.
		// Keyed by step index + finding fingerprint so it sticks across future runs.
		app.express.post('/flows/:id/runs/:rid/dismiss', (request, response, next) => {
			const stepIndex = parseInt(request.body.stepIndex, 10);
			const findingKey = request.body.key;
			const reason = (request.body.reason || '').trim();
			// A reason is mandatory — without one, ignore the request (the browser
			// also enforces `required`, this guards direct/non-browser posts).
			if (Number.isNaN(stepIndex) || !findingKey || !reason) {
				return response.redirect(`/flows/${request.params.id}/runs/${request.params.rid}`);
			}
			return flowRepo.addDismissal(request.params.id, stepIndex, findingKey, reason)
				.then(() => response.redirect(
					`/flows/${request.params.id}/runs/${request.params.rid}#findings`
				))
				.catch(next);
		});

		app.express.post('/flows/:id/runs/:rid/restore', (request, response, next) => {
			const stepIndex = parseInt(request.body.stepIndex, 10);
			const findingKey = request.body.key;
			if (Number.isNaN(stepIndex) || !findingKey) {
				return response.redirect(`/flows/${request.params.id}/runs/${request.params.rid}`);
			}
			return flowRepo.removeDismissal(request.params.id, stepIndex, findingKey)
				.then(() => response.redirect(
					`/flows/${request.params.id}/runs/${request.params.rid}#findings`
				))
				.catch(next);
		});

		app.express.get('/flows/:id/run', (request, response, next) => {
			flowRepo.getFlow(request.params.id)
				.then(flow => {
					if (!flow) {
						return next();
					}
					return kickOffRun(flow)
						.then(() => response.redirect(`/flows/${flow.id}?running`));
				})
				.catch(next);
		});
	}

	// Create a run for a flow and execute it in the background so the redirect
	// stays responsive; the run-history shows status until it finishes.
	function kickOffRun(flow) {
		return flowRepo.createRun(flow.id).then(run => {
			flowRunner.run(flow, {
				runId: run.id,
				chromeLaunchConfig: chromeLaunchConfig()
			})
				.then(steps => flowRepo.finishRun(run.id, {
					status: 'complete',
					steps
				}))
				.catch(runError => {
					console.error(`Flow run failed for ${flow.id}`);
					console.error(runError.message || runError);
					return flowRepo.finishRun(run.id, {
						status: 'failed',
						error: runError.message || String(runError),
						steps: []
					}).catch(() => {});
				});
			return run;
		});
	}

	function chromeLaunchConfig() {
		return config.chromeLaunchConfig || {};
	}

	// Attach the latest-run summary to each flow for the list view.
	async function listFlows() {
		const flows = await flowRepo.listFlows();
		return Promise.all(flows.map(async flow => {
			const latestRun = await flowRepo.getLatestRun(flow.id);
			const presented = presentFlow(flow);
			presented.latestRun = latestRun ? presentRun(latestRun) : null;
			return presented;
		}));
	}

	function standardsFor(selected) {
		return getStandards().map(standard => {
			if (standard.title === (selected || 'WCAG2AA')) {
				standard.selected = true;
			}
			return standard;
		});
	}
};

function emptyStep() {
	return {
		label: '',
		actionsText: '',
		checkpoint: true
	};
}

// A short, human-friendly label for a discovered page (host + path).
function pageLabel(url) {
	try {
		const parsed = new URL(url);
		const path = parsed.pathname === '/' ? '/ (home)' : parsed.pathname;
		return `${parsed.host}${path}`.slice(0, 120);
	} catch {
		return url.slice(0, 120);
	}
}

// Build a flow object from submitted form fields.
function flowFromBody(body) {
	return {
		name: body.name,
		standard: body.standard,
		startUrl: body.startUrl,
		auth: {
			username: body.username || undefined,
			password: body.password || undefined,
			headers: body.headers ? httpHeaders(body.headers, true) : undefined
		},
		runners: engines.runnersFor(body.engine),
		reviewLanding: body.reviewLanding === 'on' || body.reviewLanding === 'true',
		steps: parseSteps(body.steps)
	};
}

// Form steps arrive as steps[0][label], steps[0][actions], steps[0][checkpoint]
// which body-parser turns into an array (or index-keyed object).
function parseSteps(rawSteps) {
	if (!rawSteps) {
		return [];
	}
	const list = Array.isArray(rawSteps) ?
		rawSteps :
		Object.keys(rawSteps)
			.sort((first, second) => Number(first) - Number(second))
			.map(numericKey => rawSteps[numericKey]);
	return list
		.map(step => ({
			label: (step.label || '').trim(),
			actions: (step.actions || '')
				.split(/[\r\n]+/)
				.map(action => action.trim())
				.filter(Boolean),
			checkpoint: Boolean(step.checkpoint)
		}))
		.filter(step => step.label || step.actions.length);
}

function presentFlow(flow) {
	flow.href = `/flows/${flow.id}`;
	flow.hrefEdit = `/flows/${flow.id}/edit`;
	flow.hrefDelete = `/flows/${flow.id}/delete`;
	flow.hrefRun = `/flows/${flow.id}/run`;
	flow.checkpointCount = (flow.steps || []).filter(step => step.checkpoint).length;
	return flow;
}

// Prepare a flow for the builder form (actions array -> textarea text, headers
// object -> "Key: value" lines).
function presentFlowForEdit(flow) {
	const presented = presentFlow(flow);
	presented.steps = (flow.steps || []).map(step => ({
		label: step.label,
		actionsText: (step.actions || []).join('\n'),
		checkpoint: step.checkpoint
	}));
	if (!presented.steps.length) {
		presented.steps = [emptyStep()];
	}
	const headers = flow.auth && flow.auth.headers;
	if (headers && typeof headers === 'object') {
		presented.headersText = Object.keys(headers)
			.map(name => `${name}: ${headers[name]}`)
			.join('\n');
	}
	presented.username = flow.auth && flow.auth.username;
	presented.password = flow.auth && flow.auth.password;
	return presented;
}

function presentRun(run) {
	run.href = `/flows/${run.flowId}/runs/${run.id}`;
	const totals = {
		error: 0,
		warning: 0,
		notice: 0
	};
	(run.steps || []).forEach(step => {
		if (step.counts) {
			totals.error += step.counts.error || 0;
			totals.warning += step.counts.warning || 0;
			totals.notice += step.counts.notice || 0;
		}
	});
	run.totals = totals;
	return run;
}
