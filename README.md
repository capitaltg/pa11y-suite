# pa11y-suite

pa11y-suite is a comprehensive web-based accessibility testing toolkit built on the [Pa11y][pa11y] reporter — axe + HTML CodeSniffer engines, VPAT/conformance reports, regression diffing, site crawling, guided manual SC verification, a CI/CD API, screenshots, and multi-step flows. A drop-in superset of and fork from [pa11y/pa11y-dashboard](https://github.com/pa11y/pa11y-dashboard), maintained by [Capital Technology Group](https://capitaltg.com).

![Version][shield-version]
[![Node.js version support][shield-node]][info-node]
[![Build status][shield-build]][info-build]
[![GPL-3.0 licensed][shield-license]][info-license]

![dashboard](https://user-images.githubusercontent.com/6110968/61603347-0bce1000-abf2-11e9-87b2-a53f91d315bb.jpg)
![results-page](https://user-images.githubusercontent.com/6110968/62183438-05851580-b30f-11e9-9bc4-b6a4823ae9e8.jpg)

---

## Running Pa11y Suite

### Requirements

- [Node.js][node]: Pa11y Suite 5 requires a stable (even-numbered) version of Node.js of 20 or above.
- **Database:** by default Pa11y Suite runs an **embedded database** (PGlite — PostgreSQL compiled to WASM, in-process) persisted to a local folder, so it works standalone with nothing else to install. For production or multiple replicas, point it at an external [PostgreSQL][postgres] with the `DATABASE_URL` environment variable. Either way the schema is created automatically on startup.

#### Pa11y Suite and Linux/Ubuntu

Pa11y Suite uses Puppeteer, which bundles its own Chromium binary. On some Linux distributions (notably Ubuntu 20.04 and above), this bundled binary may fail to launch because required shared libraries are not installed by default.

There are two ways to resolve this:

1. **Install the missing system dependencies** so that the bundled Chromium works. The list of required packages varies by distribution. Refer to [Puppeteer's troubleshooting guide](https://pptr.dev/troubleshooting#chrome-doesnt-launch-on-linux) for the current list.

2. **Use a system-installed Chromium** instead of the bundled one. Install your distribution's Chromium package (e.g. `apt install chromium-browser`) and point Pa11y Suite to it via the `executablePath` option in [`chromeLaunchConfig`](#chromelaunchconfig), or the `CHROMIUM_EXECUTABLE` environment variable (e.g. `/usr/bin/chromium-browser`).

### Setting up Pa11y Suite

In order to run Pa11y Suite, we recommend cloning this repository locally:

```sh
git clone https://github.com/capitaltg/pa11y-suite.git
```

Then installing the dependencies:

```sh
cd pa11y-suite
npm install
```

#### Database options

**Embedded (default — nothing to install).** If you don't set a database connection string, Pa11y Suite uses an embedded PGlite database persisted to the folder given by `PGLITE_DATA_DIR` (default `.pgdata`). Just run:

```sh
node index.js
```

Back up or mount that folder (e.g. a Docker volume) to keep your data across restarts. The embedded database is single-process, so it suits a single instance rather than multiple replicas.

**External PostgreSQL (recommended for production / multiple replicas).** Provide a connection string via `DATABASE_URL`. Any reasonably recent PostgreSQL (12+) works:

```sh
createdb pa11y
createuser pa11y --pwprompt
DATABASE_URL=postgres://pa11y:pa11y@127.0.0.1:5432/pa11y node index.js
```

Either way, Pa11y Suite creates its tables (`flows`, `flow_runs`, `manual_results`, `flow_dismissals`) automatically on startup — no manual migration step.

#### Configuring Pa11y Suite

The last step before being able to run Pa11y Suite is to define a configuration for it. This can be done in two ways:

##### Option 1: Using environment variables

Each configuration can be set with an environment variable rather than a config file. For example to run the application on port `8080` you can use the following:

```sh
PORT=8080 node index.js
```

A more complete example using all available environment variables, as you might use in a Docker or cloud deployment:

```sh
PORT=8080 \
NOINDEX=true \
READONLY=false \
DATABASE_URL=postgres://user:password@postgres-host:5432/pa11y \
CHROMIUM_FLAGS="--no-sandbox,--disable-setuid-sandbox" \
node index.js
```

The [available configurations](#configurations) are documented in the next section.

##### Option 2: Using config files

You can store the configuration for Pa11y Suite on a JSON file. You can use a different configuration file for each environment you're planning to run Pa11y Suite on. You can choose a specific environment to run the application from by setting the `NODE_ENV` environment variable:

```sh
NODE_ENV=development node index.js
```

Three example files are provided in this repository, you can copy and customise them to your liking:

```sh
cp config/development.sample.json config/development.json
```

```sh
cp config/test.sample.json config/test.json
```

```sh
cp config/production.sample.json config/production.json
```

The [production example](config/production.sample.json) uses all the existing configuration options as it would typically be used in a containerised environment:

```json
{
	"port": 8080,
	"noindex": true,
	"readonly": false,
	"postgres": {
		"connectionString": "postgres://user:password@postgres-host:5432/pa11y"
	},
	"chromeLaunchConfig": {
		"args": [
			"--no-sandbox",
			"--disable-setuid-sandbox"
		]
	}
}
```

The [available configurations](#configurations) are documented in the next section.

If you run into problems, check the [troubleshooting guide](#troubleshooting).

### Running in Docker and other containerised environments

#### Published image (GitHub Container Registry)

A ready-to-run multi-arch image (`linux/amd64` + `linux/arm64`) is published to the GitHub Container Registry by the [`docker-publish`](.github/workflows/docker-publish.yml) workflow on version tags (`v1.2.3`). Pull and run it — by default it uses the embedded database, so nothing else is required:

```sh
docker pull ghcr.io/<owner>/<repo>:latest

# Standalone (embedded DB) — persist data with a named volume:
docker run -p 4000:4000 -v pa11y-data:/app/.pgdata ghcr.io/<owner>/<repo>:latest

# Or against an external Postgres (no volume needed):
docker run -p 4000:4000 -e DATABASE_URL="postgres://user:pass@host:5432/pa11y" ghcr.io/<owner>/<repo>:latest
```

Replace `<owner>/<repo>` with this repository's path (the image name is `ghcr.io/<owner>/<repo>`). Tags `latest`, the branch name, the semver version, and the commit SHA are published. The image already sets `CHROMIUM_FLAGS` for containers and runs as a non-root user.

To build it yourself: `docker build -t pa11y-suite .` (uses the committed [`Dockerfile`](Dockerfile); see [`Dockerfile.example`](Dockerfile.example) for an annotated starting point to customise).

#### Chromium sandbox flags

Pa11y Suite uses Puppeteer to launch a Chromium browser for accessibility testing. If you are running Pa11y Suite inside a Docker container, a Kubernetes pod, or any similar containerised environment, you will almost certainly need to pass the `--no-sandbox` and `--disable-setuid-sandbox` flags to Chromium.

This is necessary because Chromium relies on Linux user namespaces to sandbox its renderer processes. Disabling Chrome's sandbox with `--no-sandbox` is standard practice in containerised deployments and is safe provided the container runtime's own isolation is in place. The `--disable-setuid-sandbox` flag disables Chrome's older setuid-based sandbox fallback, which requires a setuid-root helper binary that is typically unavailable (and undesirable) in non-root container images.

Set these flags using the `CHROMIUM_FLAGS` environment variable or the `chromeLaunchConfig.args` config file option, as shown in the [configuration examples above](#configuring-pa11y-suite).

#### Cloud environment considerations

Pa11y Suite is stateless apart from its PostgreSQL database — runs are triggered on demand (there is no built-in scheduler), and screenshots can be stored on the local filesystem or in S3. To scale horizontally, point every replica at the same PostgreSQL database and, if you need screenshots shared across replicas, configure [S3 storage](#storage) rather than the local filesystem.

#### Example Dockerfile

An example Dockerfile is provided at [`Dockerfile.example`](Dockerfile.example) to help you get started with containerised deployments. It is a starting point — **you are expected to review it and adapt it to your specific infrastructure before use**.

The example Dockerfile handles the non-obvious parts of containerising a Puppeteer-based application:

- **Multi-stage build** to keep the final image small (build tools and git are not included in the runtime image).
- **Chromium system dependencies** — Puppeteer bundles its own Chromium binary, but that binary depends on shared libraries that are not present in slim base images. The Dockerfile installs all required libraries in both the build and runtime stages.
- **Puppeteer cache directory** — Puppeteer downloads Chromium to a cache directory during `npm install`. By default this goes to `~/.cache`, which is outside the application directory and would not survive the `COPY --from=build` step in a multi-stage build. The Dockerfile sets `PUPPETEER_CACHE_DIR` inside the application directory so the Chromium binary is carried over to the final image.
- **Non-root user** — the application and Chromium run as a non-root user (`pptruser`).

The image needs **no external database by default** — it uses the embedded PGlite database. Mount a volume at the data folder (default `/app/.pgdata`, or set `PGLITE_DATA_DIR`) so your data survives container restarts:

```sh
docker run -p 4000:4000 -v pa11y-data:/app/.pgdata pa11y-suite
```

For production or multiple replicas, run an external PostgreSQL separately and pass `DATABASE_URL` instead (then no volume is needed):

```sh
docker run -p 4000:4000 -e DATABASE_URL="postgres://user:password@your-postgres-host:5432/pa11y" pa11y-suite
```

**Approach 1 — Dockerfile inside the pa11y-suite repo:**

If you are building directly from a clone of this repository then the default `COPY . .` instruction in the example Dockerfile will work. The included [`.dockerignore`](.dockerignore) excludes tests, development tooling, and config files from the build context. Copy the example and build:

```sh
cp Dockerfile.example Dockerfile
docker build -t pa11y-suite .
```

**Approach 2 — Dockerfile in a separate deployment repo:**

If you prefer to keep your deployment configuration (Dockerfile, CI/CD pipeline, manifests) in a separate repository, switch from `COPY . .` to the commented-out `git clone` alternative in the Dockerfile. This clones pa11y-suite at a pinned version during the build, keeping your deployment repo independent from the application source code. See the comments in `Dockerfile.example` for instructions.

**Running the image:**

Pass all configuration via environment variables at runtime. No config files need to be baked into the image. For example:

```sh
docker run -p 4000:4000 \
  -e DATABASE_URL="postgres://user:password@your-postgres-host:5432/pa11y" \
  -e CHROMIUM_FLAGS="--no-sandbox,--disable-setuid-sandbox" \
  pa11y-suite
```

### Configurations

The boot configurations for Pa11y Suite are as follows. Look at the sample JSON files in the repo for example usage.

#### `port`

*(number)* The port to run the application on. Set via a config file or the `PORT` environment variable.

#### `noindex`

*(boolean)* If set to `true` (default), the dashboard will not be indexed by search engines. Set to `false` to allow indexing. Set via a config file or the `NOINDEX` environment variable.

#### `readonly`

*(boolean)* If set to `true`, users will not be able to create, edit, delete or run flows (defaults to `false`). Set via a config file or the `READONLY` environment variable.

#### `siteMessage`

*(string)* A message to display prominently on the site home page. Defaults to `null`.

#### `postgres`

*(object)* Database connection for the dashboard's data (flows, runs, manual verdicts, dismissals).
- `connectionString` — an external PostgreSQL URL. Set via a config file or the `DATABASE_URL` (or `POSTGRES_URL`) environment variable. **If empty, the dashboard uses the embedded PGlite database** (no external Postgres needed).
- `embeddedDir` — folder for the embedded database when no connection string is set. Defaults to `.pgdata`; override with the `PGLITE_DATA_DIR` environment variable. Mount this as a volume to persist data in containers.

#### `storage`

*(object)* Where screenshots and their metadata are stored. Defaults to the local filesystem (`public/screenshots`). To share screenshots across replicas, set `SCREENSHOT_STORAGE=s3` and provide `SCREENSHOT_S3_BUCKET`, `SCREENSHOT_S3_REGION` (or `AWS_REGION`), and optionally `SCREENSHOT_S3_PREFIX`, `SCREENSHOT_S3_ENDPOINT` (for S3-compatible stores), and `SCREENSHOT_S3_URL_EXPIRY`.

#### `chromeLaunchConfig`

Configuration for the Chromium instance launched by Pa11y for flow runs and the `/api/run` endpoint. When using a config file, this is a top-level object:

```json
"chromeLaunchConfig": {
	"args": ["--no-sandbox", "--disable-setuid-sandbox"],
	"executablePath": "/usr/bin/chromium"
}
```

When using environment variables, the following options are available:

- `CHROMIUM_FLAGS`: A comma-separated list of flags to pass to Chromium. For example, `--no-sandbox,--disable-setuid-sandbox`.
- `CHROMIUM_EXECUTABLE`: The path to a Chromium executable to use instead of Puppeteer's bundled binary. See [Pa11y Suite and Linux/Ubuntu](#pa11y-suite-and-linuxubuntu) for when this is needed.

#### `oidc`

*(object)* Require users to sign in through an OpenID Connect identity provider (Microsoft Entra ID, Okta, Google, Keycloak, …). **Login is off unless `issuerBaseURL` is set**; once it is, the other settings below are required (the dashboard refuses to start without them) and every page — including `/api/run` and locally stored screenshots — needs a signed-in user (the app's own styles and scripts stay public so the sign-in pages render). OIDC environment variables apply even when you use a config file, unless that file has its own `oidc` section. Only `/health` stays public, for liveness probes. Anyone your identity provider lets sign in to the app gets access, so control who can use the dashboard through the app's user/group assignment in the IdP.

| Setting | Environment variable | Description |
| --- | --- | --- |
| `issuerBaseURL` | `OIDC_ISSUER_URL` | The IdP's issuer URL (its `/.well-known/openid-configuration` is fetched from here), e.g. `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| `clientID` | `OIDC_CLIENT_ID` | Client (application) ID registered with the IdP |
| `clientSecret` | `OIDC_CLIENT_SECRET` | Client secret for that registration |
| `baseURL` | `OIDC_BASE_URL` | Public URL users reach the dashboard on, e.g. `https://pa11y.example.com` |
| `secret` | `OIDC_SESSION_SECRET` | At least 32 random characters, used to encrypt the session cookie (e.g. `openssl rand -hex 32`). Changing it signs everyone out. |
| `scope` | `OIDC_SCOPE` | Optional; defaults to `openid profile email` |
| `clientAuthMethod` | `OIDC_CLIENT_AUTH_METHOD` | Optional; how the client secret is sent to the token endpoint: `client_secret_basic` (default) or `client_secret_post`. Match your IdP's client registration — a mismatch shows up after sign-in as "server responded with a challenge in the WWW-Authenticate HTTP Header". |
| `idpLogout` | `OIDC_IDP_LOGOUT` | Optional; defaults to `true`. "Sign out" also ends the IdP session. Set to `false` for IdPs that don't publish an `end_session_endpoint` (e.g. Google); otherwise sign-out falls back to a local sign-out and logs a warning. |

When registering the app with your IdP, use the authorization-code flow with a confidential client (one with a client secret; PKCE is always used on top) and add:

- **Redirect URI:** `<baseURL>/callback`
- **Post-logout redirect URI:** `<baseURL>/signed-out` (a public "You have signed out" page, so users aren't silently signed straight back in)

Sessions are kept in an encrypted cookie (1-day rolling, 7-day maximum), so no session store is needed and multiple replicas work without sticky sessions. If `baseURL` is `https://`, the cookie is marked `Secure`.

## CI/CD gating (JSON API)

The dashboard exposes a JSON endpoint for running a single URL on demand and gating a build on the result. It responds `200` when the error count is at or below the threshold and `422` when it's over, so a CI step can fail on HTTP status alone.

```
GET|POST /api/run
  url        (required)  the page to test
  standard   WCAG2A | WCAG2AA (default) | WCAG2AAA | Section508
  engine     axe (default) | htmlcs | both
  threshold  max allowed errors before failing (default 0)
  full       1 to include the individual issues in the response
```

Example:

```sh
curl --fail-with-body "http://localhost:4000/api/run?url=https://example.com/&engine=both&threshold=0"
```

A passing response looks like:

```json
{ "url": "https://example.com/", "standard": "WCAG2AA", "engine": "both",
  "threshold": 0, "counts": { "total": 12, "error": 0, "warning": 4, "notice": 8 }, "pass": true }
```

A minimal GitHub Action is provided in [`examples/github-action.yml`](examples/github-action.yml).

> **Note:** `/api/run` is unauthenticated unless [OIDC login](#oidc) is enabled, in which case it requires a signed-in browser session and returns `401` otherwise. This means CI gating (including the example GitHub Action) doesn't work with login turned on. Without login, restrict it at the network layer if the dashboard is publicly reachable.

## Contributing

If you're ready to contribute some code, you'll need to clone the repo and get set up as outlined in the [setup guide](#setting-up-pa11y-suite). The integration tests run against a live dashboard backed by a throwaway PostgreSQL database (they truncate it between tests), so start the dashboard pointed at a dedicated test database first:

```sh
DATABASE_URL=postgres://pa11y:pa11y@127.0.0.1:5432/pa11y_dashboard_test \
PORT=4000 node index.js
```

You'll now be able to run the following commands (the test command points the suite at the same database):

```sh
npm run lint   # Lint the code
DATABASE_URL=postgres://pa11y:pa11y@127.0.0.1:5432/pa11y_dashboard_test npm test
```

To compile the client-side JavaScript and CSS, you'll need the following commands. Compiled code is committed to the repository.

```sh
make less    # Compile the site CSS from LESS files
make uglify  # Compile and uglify the client-side JavaScript
```

## Troubleshooting

### Common issues

- `500` errors or "flows unavailable" warnings on startup are usually a database problem. Ensure PostgreSQL is running and reachable at your `DATABASE_URL`, and that the user has permission to create tables in the target database.
- If Chromium fails to launch (flow runs fail immediately), see [Pa11y Suite and Linux/Ubuntu](#pa11y-suite-and-linuxubuntu) — you may need system libraries or a `CHROMIUM_EXECUTABLE` path.

### Create a new issue

Check the [issue tracker][issues] for similar issues before creating a new one. If the problem that you're experiencing is not covered by one of the existing issues, you can [create a new issue][issues-create]. Please include your node.js and PostgreSQL version numbers, and your operating system, as well as any information that may be useful in debugging the issue.

## License

Pa11y Suite is licensed under the [GNU General Public License 3.0][info-license].  
Copyright &copy; 2016-2025, Team Pa11y and contributors

[issues]: https://github.com/pa11y/pa11y-suite/issues?utf8=%E2%9C%93&q=is%3Aissue
[issues-create]: https://github.com/pa11y/pa11y-suite/issues/new
[postgres]: https://www.postgresql.org/
[node]: http://nodejs.org/
[pa11y]: https://github.com/pa11y/pa11y

[info-node]: package.json
[info-build]: https://github.com/pa11y/pa11y-suite/actions/workflows/tests.yml
[info-license]: LICENSE

[shield-version]: https://img.shields.io/github/package-json/v/pa11y/pa11y-suite.svg
[shield-node]: https://img.shields.io/node/v/pa11y/pa11y-suite.svg
[shield-build]: https://github.com/pa11y/pa11y-suite/actions/workflows/tests.yml/badge.svg
[shield-license]: https://img.shields.io/badge/license-GPL%203.0-blue.svg
