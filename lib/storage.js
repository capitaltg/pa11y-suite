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

const fs = require('fs');
const path = require('path');

const fsp = fs.promises;

// Storage drivers for screenshot images + their JSON metadata, keyed by
// (taskId, resultId). Both drivers expose the same async interface so the rest
// of the app doesn't care where files live:
//   putImage(taskId, resultId, buffer)   writeMeta(taskId, resultId, meta)
//   hasImage(taskId, resultId)           readMeta(taskId, resultId)
//   isEnabled(taskId) / setEnabled(taskId, enabled)
//   removeTask(taskId)
//   signedImageUrl(taskId, resultId)  -> URL to redirect to, or null when the
//                                        image is served directly (local).

const DEFAULT_SIGNED_URL_EXPIRY = 3600;

// --- Local filesystem driver (default) -------------------------------------
// Files live under public/screenshots/<taskId>/ and are served by the
// express.static middleware at /screenshots/<taskId>/<resultId>.png.
function createLocalStorage() {
	const root = path.join(__dirname, '..', 'public', 'screenshots');
	const taskDir = taskId => path.join(root, taskId);
	const pngPath = (taskId, resultId) => path.join(taskDir(taskId), `${resultId}.png`);
	const metaPath = (taskId, resultId) => path.join(taskDir(taskId), `${resultId}.json`);
	const enabledPath = taskId => path.join(taskDir(taskId), 'enabled');

	async function exists(target) {
		try {
			await fsp.access(target);
			return true;
		} catch {
			return false;
		}
	}

	return {
		async putImage(taskId, resultId, buffer) {
			await fsp.mkdir(taskDir(taskId), {recursive: true});
			await fsp.writeFile(pngPath(taskId, resultId), buffer);
		},
		hasImage(taskId, resultId) {
			return exists(pngPath(taskId, resultId));
		},
		async readMeta(taskId, resultId) {
			try {
				return JSON.parse(await fsp.readFile(metaPath(taskId, resultId), 'utf8'));
			} catch {
				return null;
			}
		},
		async writeMeta(taskId, resultId, meta) {
			await fsp.mkdir(taskDir(taskId), {recursive: true});
			await fsp.writeFile(metaPath(taskId, resultId), JSON.stringify(meta));
		},
		isEnabled(taskId) {
			return exists(enabledPath(taskId));
		},
		async setEnabled(taskId, enabled) {
			if (enabled) {
				await fsp.mkdir(taskDir(taskId), {recursive: true});
				await fsp.writeFile(enabledPath(taskId), '');
			} else {
				try {
					await fsp.unlink(enabledPath(taskId));
				} catch {
					// Nothing to disable
				}
			}
		},
		async removeTask(taskId) {
			await fsp.rm(taskDir(taskId), {
				recursive: true,
				force: true
			});
		},
		signedImageUrl() {
			// Served directly by express.static, so no redirect is needed.
			return Promise.resolve(null);
		}
	};
}

// --- S3 driver (opt-in) -----------------------------------------------------
// Objects live at <prefix>/<taskId>/<resultId>.png|.json. Images are served by
// redirecting to a short-lived pre-signed URL (see route/screenshot.js).
function createS3Storage(s3Config) {
	if (!s3Config || !s3Config.bucket) {
		throw new Error('SCREENSHOT_STORAGE=s3 requires SCREENSHOT_S3_BUCKET to be set');
	}
	const {
		S3Client,
		PutObjectCommand,
		GetObjectCommand,
		HeadObjectCommand,
		DeleteObjectCommand,
		DeleteObjectsCommand,
		ListObjectsV2Command
	} = require('@aws-sdk/client-s3');
	const {getSignedUrl} = require('@aws-sdk/s3-request-presigner');

	const client = new S3Client({
		region: s3Config.region,
		endpoint: s3Config.endpoint || undefined,
		// Path-style addressing is needed for most S3-compatible endpoints.
		forcePathStyle: Boolean(s3Config.endpoint)
	});
	const {bucket} = s3Config;
	const expiresIn = s3Config.signedUrlExpiry || DEFAULT_SIGNED_URL_EXPIRY;

	const taskPrefix = taskId => [s3Config.prefix, taskId]
		.filter(Boolean)
		.join('/')
		.concat('/');
	const imageKey = (taskId, resultId) => `${taskPrefix(taskId)}${resultId}.png`;
	const metaKey = (taskId, resultId) => `${taskPrefix(taskId)}${resultId}.json`;
	const enabledKey = taskId => `${taskPrefix(taskId)}enabled`;

	async function objectExists(key) {
		try {
			await client.send(new HeadObjectCommand({
				Bucket: bucket,
				Key: key
			}));
			return true;
		} catch {
			return false;
		}
	}

	return {
		async putImage(taskId, resultId, buffer) {
			await client.send(new PutObjectCommand({
				Bucket: bucket,
				Key: imageKey(taskId, resultId),
				Body: buffer,
				ContentType: 'image/png'
			}));
		},
		hasImage(taskId, resultId) {
			return objectExists(imageKey(taskId, resultId));
		},
		async readMeta(taskId, resultId) {
			try {
				const object = await client.send(new GetObjectCommand({
					Bucket: bucket,
					Key: metaKey(taskId, resultId)
				}));
				return JSON.parse(await object.Body.transformToString());
			} catch {
				return null;
			}
		},
		async writeMeta(taskId, resultId, meta) {
			await client.send(new PutObjectCommand({
				Bucket: bucket,
				Key: metaKey(taskId, resultId),
				Body: JSON.stringify(meta),
				ContentType: 'application/json'
			}));
		},
		isEnabled(taskId) {
			return objectExists(enabledKey(taskId));
		},
		async setEnabled(taskId, enabled) {
			if (enabled) {
				await client.send(new PutObjectCommand({
					Bucket: bucket,
					Key: enabledKey(taskId),
					Body: ''
				}));
			} else {
				try {
					await client.send(new DeleteObjectCommand({
						Bucket: bucket,
						Key: enabledKey(taskId)
					}));
				} catch {
					// Nothing to disable
				}
			}
		},
		async removeTask(taskId) {
			let token;
			do {
				// eslint-disable-next-line no-await-in-loop
				const listing = await client.send(new ListObjectsV2Command({
					Bucket: bucket,
					Prefix: taskPrefix(taskId),
					ContinuationToken: token
				}));
				const objects = (listing.Contents || []).map(entry => ({Key: entry.Key}));
				if (objects.length) {
					// eslint-disable-next-line no-await-in-loop
					await client.send(new DeleteObjectsCommand({
						Bucket: bucket,
						Delete: {Objects: objects}
					}));
				}
				token = listing.IsTruncated ? listing.NextContinuationToken : undefined;
			} while (token);
		},
		signedImageUrl(taskId, resultId) {
			return getSignedUrl(client, new GetObjectCommand({
				Bucket: bucket,
				Key: imageKey(taskId, resultId)
			}), {expiresIn});
		}
	};
}

// Build the configured storage driver. Defaults to local.
function createStorage(storageConfig) {
	const driver = (storageConfig && storageConfig.driver) || 'local';
	if (driver === 's3') {
		return createS3Storage(storageConfig.s3);
	}
	return createLocalStorage();
}

module.exports = createStorage;
