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

const DEFAULT_MAX_PAGES = 20;
const HARD_MAX_PAGES = 100;
const FETCH_TIMEOUT = 15000;
const LINK_REGEX = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;

function normalise(url) {
	url.hash = '';
	return url.href;
}

// Breadth-first crawl of same-origin HTML pages starting at startUrl, returning
// a de-duplicated, capped list of page URLs. Dependency-free (global fetch +
// regex link extraction) — discovery, not precise parsing.
async function crawl(startUrl, options) {
	const maxPages = Math.min((options && options.maxPages) || DEFAULT_MAX_PAGES, HARD_MAX_PAGES);
	let start;
	try {
		start = new URL(startUrl);
	} catch {
		return [];
	}
	const {origin} = start;
	const seen = new Set();
	const queued = new Set([normalise(start)]);
	const queue = [normalise(start)];
	const found = [];

	while (queue.length && found.length < maxPages) {
		const url = queue.shift();
		seen.add(url);
		const html = await fetchHtml(url);
		if (html) {
			found.push(url);
			extractLinks(html, url, origin).forEach(href => {
				if (!seen.has(href) && !queued.has(href)) {
					queued.add(href);
					queue.push(href);
				}
			});
		}
	}
	return found;
}

// Fetch a URL and return its HTML, or null if it isn't a fetchable HTML page.
async function fetchHtml(url) {
	try {
		const response = await fetch(url, {
			redirect: 'follow',
			signal: AbortSignal.timeout(FETCH_TIMEOUT),
			headers: {'User-Agent': 'pa11y-dashboard-crawler'}
		});
		if (!response.ok) {
			return null;
		}
		const contentType = response.headers.get('content-type') || '';
		return contentType.includes('text/html') ? response.text() : null;
	} catch {
		return null;
	}
}

// Same-origin links found in the HTML, normalised and de-fragmented.
function extractLinks(html, base, origin) {
	const links = [];
	let match = LINK_REGEX.exec(html);
	while (match) {
		try {
			const link = new URL(match[1], base);
			if (link.origin === origin) {
				links.push(normalise(link));
			}
		} catch {
			// Ignore unparseable hrefs
		}
		match = LINK_REGEX.exec(html);
	}
	LINK_REGEX.lastIndex = 0;
	return links;
}

module.exports = {
	crawl,
	DEFAULT_MAX_PAGES,
	HARD_MAX_PAGES
};
