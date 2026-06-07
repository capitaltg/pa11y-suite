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

const assert = require('proclaim');

// Promise wrapper around the callback-style navigator, so tests can await a
// request without aliasing `this`.
function go(ctx, opts) {
	return new Promise((resolve, reject) => {
		ctx.navigate(opts, error => (error ? reject(error) : resolve()));
	});
}

// A valid set of flow-builder form fields.
function flowForm(overrides) {
	return Object.assign({
		name: 'Example journey',
		startUrl: 'http://localhost:4400/',
		standard: 'WCAG2AA',
		engine: 'axe',
		'steps[0][label]': 'Landing',
		'steps[0][actions]': '',
		'steps[0][checkpoint]': 'on'
	}, overrides || {});
}

describe('GET /flows (empty)', function() {
	beforeEach(async function() {
		await go(this, {
			method: 'GET',
			endpoint: '/flows'
		});
	});

	it('responds with a 200', function() {
		assert.strictEqual(this.last.status, 200);
	});

	it('offers a way to create a new flow', function() {
		assert.strictEqual(this.last.dom('[data-test="new-flow"]').length, 1);
	});

	it('shows the empty state', function() {
		assert.include(this.last.body, 'No flows yet');
	});
});

describe('GET / (home)', function() {
	beforeEach(async function() {
		await go(this, {
			method: 'GET',
			endpoint: '/'
		});
	});

	it('lands on the flow list (redirected)', function() {
		assert.strictEqual(this.last.status, 200);
		assert.strictEqual(this.last.request.uri.pathname, '/flows');
	});
});

describe('POST /flows/new', function() {
	beforeEach(async function() {
		await go(this, {
			method: 'POST',
			endpoint: '/flows/new',
			form: flowForm()
		});
	});

	it('creates the flow and redirects to its page', function() {
		assert.strictEqual(this.last.status, 200);
		assert.match(this.last.request.uri.pathname, /^\/flows\/[0-9a-f-]{36}$/);
	});

	it('renders the new flow name', function() {
		assert.include(this.last.body, 'Example journey');
	});

	it('persists exactly one flow', async function() {
		const {rows} = await this.pool.query('SELECT count(*)::int AS n FROM flows');
		assert.strictEqual(rows[0].n, 1);
	});
});

describe('flow lifecycle (view, edit, delete)', function() {
	beforeEach(async function() {
		const {rows} = await this.pool.query(
			`INSERT INTO flows (name, standard, start_url, steps)
			 VALUES ('Lifecycle flow', 'WCAG2AA', 'http://localhost:4400/',
			         '[{"label":"Landing","actions":[],"checkpoint":true}]'::jsonb)
			 RETURNING id`
		);
		this.flowId = rows[0].id;
	});

	it('lists the flow on /flows', async function() {
		await go(this, {
			method: 'GET',
			endpoint: '/flows'
		});
		assert.strictEqual(this.last.status, 200);
		assert.include(this.last.body, 'Lifecycle flow');
	});

	it('shows the flow detail page', async function() {
		await go(this, {
			method: 'GET',
			endpoint: `/flows/${this.flowId}`
		});
		assert.strictEqual(this.last.status, 200);
		assert.include(this.last.body, 'Lifecycle flow');
	});

	it('serves the builder for editing', async function() {
		await go(this, {
			method: 'GET',
			endpoint: `/flows/${this.flowId}/edit`
		});
		assert.strictEqual(this.last.status, 200);
		assert.include(this.last.body, 'Lifecycle flow');
	});

	it('updates the flow name on edit', async function() {
		await go(this, {
			method: 'POST',
			endpoint: `/flows/${this.flowId}/edit`,
			form: flowForm({name: 'Renamed flow'})
		});
		const {rows} = await this.pool.query('SELECT name FROM flows WHERE id = $1', [this.flowId]);
		assert.strictEqual(rows[0].name, 'Renamed flow');
	});

	it('deletes the flow', async function() {
		await go(this, {
			method: 'POST',
			endpoint: `/flows/${this.flowId}/delete`
		});
		assert.strictEqual(this.last.request.uri.pathname, '/flows');
		const {rows} = await this.pool.query('SELECT count(*)::int AS n FROM flows');
		assert.strictEqual(rows[0].n, 0);
	});
});

describe('unknown flow', function() {
	beforeEach(async function() {
		await go(this, {
			method: 'GET',
			endpoint: '/flows/00000000-0000-0000-0000-000000000000',
			nonDom: true
		});
	});

	it('responds with a 404', function() {
		assert.strictEqual(this.last.status, 404);
	});
});

describe('POST /flows/discover', function() {
	beforeEach(async function() {
		await go(this, {
			method: 'POST',
			endpoint: '/flows/discover',
			form: {},
			nonDom: true
		});
	});

	it('rejects a missing URL with a 400', function() {
		assert.strictEqual(this.last.status, 400);
	});
});
