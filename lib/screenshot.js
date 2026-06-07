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

const createStorage = require('./storage');
const config = require('../config');

// Screenshots and their metadata are owned by the dashboard and stored per run
// via a pluggable storage driver (local filesystem by default, S3 when
// configured — see lib/storage.js and config.storage). This module is the
// stable interface the rest of the app uses; the storage ops are async, while
// the URL/legacy helpers are pure.
const storage = createStorage(config.storage);

// Older versions enabled screenshots by injecting a Pa11y "screen-capture"
// action into the task. We no longer do that, but tasks created back then may
// still carry the action, so we detect and strip it when editing.
const legacyActionRegex = /^(screen[ -]?capture|capture[ -]?screen)\b.*public[\\/]+screenshots[\\/]+/i;

// Stable, driver-independent path the image is referenced by in templates.
// For local storage this is served by express.static; for S3, route/screenshot
// redirects it to a pre-signed URL.
function publicUrl(taskId, resultId) {
	return `/screenshots/${taskId}/${resultId}.png`;
}

function isLegacyManagedAction(actionString) {
	return legacyActionRegex.test(actionString);
}

module.exports = {
	publicUrl,
	isLegacyManagedAction,
	putImage: storage.putImage,
	hasImage: storage.hasImage,
	readMeta: storage.readMeta,
	writeMeta: storage.writeMeta,
	isEnabled: storage.isEnabled,
	setEnabled: storage.setEnabled,
	removeTask: storage.removeTask,
	signedImageUrl: storage.signedImageUrl
};
