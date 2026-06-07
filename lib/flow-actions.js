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

// Friendly action "sugar" so non-technical users can write plain-English steps
// like  click "Sign In"  instead of the raw Puppeteer selector
//   click element ::-p-text(Sign In)
// Quoted text is the signal ("click the thing that says ..."). Anything that
// doesn't match a sugar pattern is returned unchanged, so the full Pa11y action
// syntax (CSS selectors, set field, navigate, wait for…, etc.) keeps working.

// Only click-by-text is sugared: Pa11y's click uses page.click, which supports
// Puppeteer's text selector. (wait-for/set-field use document.querySelector,
// which can't match by text — those still need a CSS selector.)
const RULES = [
	// click "Sign In" | click on "Sign In" | click button/link/text "Sign In"
	{
		match: /^click(?:\s+(?:on|element|button|link|text))?\s+["“](.+)["”]$/i,
		build: text => `click element ::-p-text(${text})`
	},
	{
		match: /^click(?:\s+(?:on|element|button|link|text))?\s+['‘](.+)['’]$/i,
		build: text => `click element ::-p-text(${text})`
	}
];

// Translate one action line from friendly sugar to a canonical Pa11y action.
function expandAction(line) {
	const trimmed = (line || '').trim();
	for (const rule of RULES) {
		const matched = trimmed.match(rule.match);
		if (matched) {
			return rule.build(...matched.slice(1));
		}
	}
	return line;
}

module.exports = {expandAction};
