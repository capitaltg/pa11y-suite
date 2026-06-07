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

const config = require('../config');

// The dashboard's data (flows, runs, manual verdicts, dismissals) lives in
// Postgres. Two interchangeable backends:
//   • external Postgres  — when DATABASE_URL / postgres.connectionString is set
//   • embedded PGlite    — Postgres-in-WASM, in-process, persisted to a folder,
//     used when no connection string is given (e.g. `docker run` with no DB).
// PGlite IS Postgres, so the same SQL (JSONB, gen_random_uuid, ON CONFLICT…)
// runs on both unchanged.
const pgConfig = (config.postgres || {});
const connectionString = pgConfig.connectionString || '';
const useEmbedded = !connectionString || connectionString.startsWith('pglite');

function embeddedDir() {
	if (connectionString.startsWith('pglite://')) {
		return connectionString.slice('pglite://'.length) || pgConfig.embeddedDir || '.pgdata';
	}
	return pgConfig.embeddedDir || '.pgdata';
}

let backendPromise = null;

async function createBackend() {
	if (useEmbedded) {
		// ESM-only package — load via dynamic import from CommonJS.
		const {PGlite} = await import('@electric-sql/pglite');
		const client = new PGlite(embeddedDir());
		await client.waitReady;
		return {
			label: `embedded PGlite (${embeddedDir()})`,
			query: (text, params) => client.query(text, params),
			transaction: work => client.transaction(tx => work({
				query: (text, params) => tx.query(text, params)
			})),
			end: () => client.close()
		};
	}
	const {Pool} = require('pg');
	const pool = new Pool({connectionString});
	return {
		label: 'external Postgres',
		query: (text, params) => pool.query(text, params),
		transaction: async work => {
			const client = await pool.connect();
			try {
				await client.query('BEGIN');
				const result = await work({
					query: (text, params) => client.query(text, params)
				});
				await client.query('COMMIT');
				return result;
			} catch (error) {
				await client.query('ROLLBACK');
				throw error;
			} finally {
				client.release();
			}
		},
		end: () => pool.end()
	};
}

function backend() {
	if (!backendPromise) {
		backendPromise = createBackend();
	}
	return backendPromise;
}

async function query(text, params) {
	return (await backend()).query(text, params);
}

// Run `callback({query})` inside a transaction (commit on success, rollback on
// throw). Works on both backends.
async function transaction(work) {
	return (await backend()).transaction(work);
}

// A short human label for the active backend (for startup logging).
async function describe() {
	return (await backend()).label;
}

// Create the dashboard's tables if they don't exist. Run once at startup.
// Flow steps and per-step run results are stored as JSONB — relational at the
// flow/run level, document-shaped for the variable issue/box payloads.
async function migrate() {
	await query(`
		CREATE TABLE IF NOT EXISTS flows (
			id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			name        TEXT NOT NULL,
			standard    TEXT NOT NULL DEFAULT 'WCAG2AA',
			start_url   TEXT NOT NULL,
			auth        JSONB NOT NULL DEFAULT '{}'::jsonb,
			steps       JSONB NOT NULL DEFAULT '[]'::jsonb,
			created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
		)
	`);
	// Engine choice for the flow (added after initial release).
	await query(`
		ALTER TABLE flows ADD COLUMN IF NOT EXISTS runners JSONB NOT NULL DEFAULT '["axe"]'::jsonb
	`);
	// Whether to review the Start URL (landing page) as an automatic first
	// checkpoint. Default false keeps existing flows as-is; new flows opt in via
	// the builder (the checkbox defaults on).
	await query(`
		ALTER TABLE flows ADD COLUMN IF NOT EXISTS review_landing BOOLEAN NOT NULL DEFAULT false
	`);
	await query(`
		CREATE TABLE IF NOT EXISTS flow_runs (
			id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			flow_id      UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
			status       TEXT NOT NULL DEFAULT 'pending',
			error        TEXT,
			steps        JSONB NOT NULL DEFAULT '[]'::jsonb,
			created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
			finished_at  TIMESTAMPTZ
		)
	`);
	await query(`
		CREATE INDEX IF NOT EXISTS flow_runs_flow_id_created_idx
			ON flow_runs (flow_id, created_at DESC)
	`);
	// The standalone "sites" concept (crawl -> group of single-page tasks) was
	// folded into flows: a crawl now builds a flow's steps directly. Drop the
	// legacy tables if a previous version created them.
	await query('DROP TABLE IF EXISTS site_tasks');
	await query('DROP TABLE IF EXISTS sites');
	// Manual (human) conformance verdicts per WCAG criterion, combined with
	// automated findings in the conformance/VPAT report. Keyed by a text id —
	// for flows this is `flow:<flowId>:<stepIndex>` (see route/flow.js manualKey).
	await query(`
		CREATE TABLE IF NOT EXISTS manual_results (
			task_id    TEXT NOT NULL,
			criterion  TEXT NOT NULL,
			verdict    TEXT NOT NULL,
			notes      TEXT,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			PRIMARY KEY (task_id, criterion)
		)
	`);
	// Per-flow dismissals of individual automated findings ("not an issue"), so a
	// reviewed finding stays dismissed on future runs. Keyed by the flow, the step
	// index, and a stable finding fingerprint (rule code + selector + message).
	await query(`
		CREATE TABLE IF NOT EXISTS flow_dismissals (
			flow_id      UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
			step_index   INTEGER NOT NULL,
			finding_key  TEXT NOT NULL,
			reason       TEXT,
			created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
			PRIMARY KEY (flow_id, step_index, finding_key)
		)
	`);
}

module.exports = {
	query,
	transaction,
	migrate,
	describe
};
