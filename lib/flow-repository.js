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

const db = require('./db');

// Data access for flows (multi-page accessibility journeys) and their runs,
// stored in Postgres. Rows are mapped to camelCase objects for the views.

function mapFlow(row) {
	if (!row) {
		return null;
	}
	return {
		id: row.id,
		name: row.name,
		standard: row.standard,
		startUrl: row.start_url,
		auth: row.auth || {},
		steps: row.steps || [],
		runners: row.runners || ['axe'],
		reviewLanding: row.review_landing === true,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}

function mapRun(row) {
	if (!row) {
		return null;
	}
	return {
		id: row.id,
		flowId: row.flow_id,
		status: row.status,
		error: row.error || null,
		steps: row.steps || [],
		createdAt: row.created_at,
		finishedAt: row.finished_at || null
	};
}

async function createFlow(flow) {
	const {rows} = await db.query(
		`INSERT INTO flows (name, standard, start_url, auth, steps, runners, review_landing)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)
		 RETURNING *`,
		[
			flow.name,
			flow.standard || 'WCAG2AA',
			flow.startUrl,
			JSON.stringify(flow.auth || {}),
			JSON.stringify(flow.steps || []),
			JSON.stringify(flow.runners || ['axe']),
			Boolean(flow.reviewLanding)
		]
	);
	return mapFlow(rows[0]);
}

async function getFlow(id) {
	try {
		const {rows} = await db.query('SELECT * FROM flows WHERE id = $1', [id]);
		return mapFlow(rows[0]);
	} catch {
		// Invalid UUID etc.
		return null;
	}
}

async function listFlows() {
	const {rows} = await db.query('SELECT * FROM flows ORDER BY name ASC');
	return rows.map(mapFlow);
}

async function updateFlow(id, flow) {
	const {rows} = await db.query(
		`UPDATE flows
		 SET name = $2, standard = $3, start_url = $4, auth = $5, steps = $6,
		     runners = $7, review_landing = $8, updated_at = now()
		 WHERE id = $1
		 RETURNING *`,
		[
			id,
			flow.name,
			flow.standard || 'WCAG2AA',
			flow.startUrl,
			JSON.stringify(flow.auth || {}),
			JSON.stringify(flow.steps || []),
			JSON.stringify(flow.runners || ['axe']),
			Boolean(flow.reviewLanding)
		]
	);
	return mapFlow(rows[0]);
}

async function deleteFlow(id) {
	await db.query('DELETE FROM flows WHERE id = $1', [id]);
}

async function createRun(flowId) {
	const {rows} = await db.query(
		`INSERT INTO flow_runs (flow_id, status) VALUES ($1, 'pending') RETURNING *`,
		[flowId]
	);
	return mapRun(rows[0]);
}

async function finishRun(id, {status, error, steps}) {
	const {rows} = await db.query(
		`UPDATE flow_runs
		 SET status = $2, error = $3, steps = $4, finished_at = now()
		 WHERE id = $1
		 RETURNING *`,
		[id, status, error || null, JSON.stringify(steps || [])]
	);
	return mapRun(rows[0]);
}

async function getRun(id) {
	try {
		const {rows} = await db.query('SELECT * FROM flow_runs WHERE id = $1', [id]);
		return mapRun(rows[0]);
	} catch {
		return null;
	}
}

async function listRuns(flowId) {
	const {rows} = await db.query(
		'SELECT * FROM flow_runs WHERE flow_id = $1 ORDER BY created_at DESC',
		[flowId]
	);
	return rows.map(mapRun);
}

async function getLatestRun(flowId) {
	const {rows} = await db.query(
		'SELECT * FROM flow_runs WHERE flow_id = $1 ORDER BY created_at DESC LIMIT 1',
		[flowId]
	);
	return mapRun(rows[0]);
}

// The most recent completed run for a flow that started before a given run, used
// to diff a run's findings against the previous baseline.
async function getPreviousRun(flowId, beforeCreatedAt) {
	const {rows} = await db.query(
		`SELECT * FROM flow_runs
		 WHERE flow_id = $1 AND status = 'complete' AND created_at < $2
		 ORDER BY created_at DESC LIMIT 1`,
		[flowId, beforeCreatedAt]
	);
	return mapRun(rows[0]);
}

// Per-flow dismissals ("not an issue") of individual automated findings, keyed
// by step index + a stable finding fingerprint. Returned as a nested map
// {stepIndex: {findingKey: reason}} for quick lookup while presenting a run.
async function listDismissals(flowId) {
	const byStep = {};
	try {
		const {rows} = await db.query(
			'SELECT step_index, finding_key, reason FROM flow_dismissals WHERE flow_id = $1',
			[flowId]
		);
		rows.forEach(row => {
			if (!byStep[row.step_index]) {
				byStep[row.step_index] = {};
			}
			byStep[row.step_index][row.finding_key] = row.reason || '';
		});
	} catch {
		// Table missing (pre-migration) — treat as no dismissals.
	}
	return byStep;
}

async function addDismissal(flowId, stepIndex, findingKey, reason) {
	await db.query(
		`INSERT INTO flow_dismissals (flow_id, step_index, finding_key, reason)
		 VALUES ($1, $2, $3, $4)
		 ON CONFLICT (flow_id, step_index, finding_key)
		 DO UPDATE SET reason = EXCLUDED.reason, created_at = now()`,
		[flowId, stepIndex, findingKey, reason || null]
	);
}

async function removeDismissal(flowId, stepIndex, findingKey) {
	await db.query(
		`DELETE FROM flow_dismissals
		 WHERE flow_id = $1 AND step_index = $2 AND finding_key = $3`,
		[flowId, stepIndex, findingKey]
	);
}

module.exports = {
	createFlow,
	getFlow,
	listFlows,
	updateFlow,
	deleteFlow,
	createRun,
	finishRun,
	getRun,
	listRuns,
	getLatestRun,
	getPreviousRun,
	listDismissals,
	addDismissal,
	removeDismissal
};
