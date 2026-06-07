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

const screenshot = require('../lib/screenshot');

// Serves screenshot images at the stable /screenshots/<owner>/<name>.png path
// (owner = task id or flow-run id; name = result id or "step-N"). With local
// storage, express.static already serves the file before this route is reached;
// this handler only matters for the S3 driver, where it redirects to a
// short-lived pre-signed URL.
module.exports = function screenshotRoute(app) {
	app.express.get('/screenshots/:taskId/:resultId([\\w-]+).png', (request, response, next) => {
		screenshot.signedImageUrl(request.params.taskId, request.params.resultId)
			.then(url => {
				if (url) {
					return response.redirect(url);
				}
				// Local driver (served by static) or no such image.
				return next();
			})
			.catch(next);
	});
};
