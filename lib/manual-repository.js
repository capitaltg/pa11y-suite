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

// Human conformance verdicts per task + WCAG criterion. Verdicts are one of:
// supports | partially | does-not | na  (empty/missing = not evaluated).
const VALID_VERDICTS = ['supports', 'partially', 'does-not', 'na'];

// All verdicts for a task, as { [criterionNumber]: {verdict, notes} }.
async function getVerdicts(taskId) {
	const {rows} = await db.query(
		'SELECT criterion, verdict, notes FROM manual_results WHERE task_id = $1',
		[taskId]
	);
	const map = {};
	rows.forEach(row => {
		map[row.criterion] = {
			verdict: row.verdict,
			notes: row.notes || ''
		};
	});
	return map;
}

// Replace the stored verdicts for a task. `verdicts` is
// { [criterionNumber]: {verdict, notes} }; entries with no verdict and no notes
// are removed.
async function saveVerdicts(taskId, verdicts) {
	const entries = Object.keys(verdicts || {})
		.map(criterion => ({
			criterion,
			verdict: VALID_VERDICTS.includes(verdicts[criterion].verdict) ? verdicts[criterion].verdict : '',
			notes: (verdicts[criterion].notes || '').trim()
		}))
		.filter(entry => entry.verdict || entry.notes);
	await db.transaction(async client => {
		await client.query('DELETE FROM manual_results WHERE task_id = $1', [taskId]);
		for (const entry of entries) {
			// eslint-disable-next-line no-await-in-loop
			await client.query(
				`INSERT INTO manual_results (task_id, criterion, verdict, notes, updated_at)
				 VALUES ($1, $2, $3, $4, now())`,
				[taskId, entry.criterion, entry.verdict, entry.notes || null]
			);
		}
	});
}

module.exports = {
	VALID_VERDICTS,
	getVerdicts,
	saveVerdicts
};
