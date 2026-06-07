'use strict';

module.exports = helper;

function helper(hbs) {

	// Convert a string to lower-case
	hbs.registerHelper('lowercase', context => context.toLowerCase());

	// Add one to a number (e.g. zero-based @index -> human "Step 1")
	hbs.registerHelper('inc', context => Number(context) + 1);

}
