# Production Dockerfile for pa11y-suite, intended for EKS / generic k8s.
#
# Uses Debian's system Chromium instead of Puppeteer's bundled Chrome —
# works on both linux/amd64 and linux/arm64, and avoids the network-fragile
# postinstall download step. Google does not ship Chrome for linux/arm64,
# so the bundled-Chrome path is broken on ARM builders.
#
# Configuration is entirely via environment variables — see README.md or
# config.js. By default it runs an EMBEDDED PGlite database (no external DB
# needed), persisted to /app/.pgdata — mount a volume there to keep data.
# Optional:
#   DATABASE_URL  postgres://user:pass@host:5432/dbname  (external Postgres;
#                 recommended for production / multiple replicas)
#   PGLITE_DATA_DIR               embedded DB folder, default /app/.pgdata
#   PORT                          default 4000
#   NODE_ENV                      default production
#   NOINDEX                       default true
#   READONLY                      default false
#   CHROMIUM_FLAGS                comma-separated flags for headless Chrome
#   CHROMIUM_EXECUTABLE           default /usr/bin/chromium (set by image)
#   SCREENSHOT_STORAGE            local | s3   (default local)
#   SCREENSHOT_S3_BUCKET          required if SCREENSHOT_STORAGE=s3
#   SCREENSHOT_S3_REGION          falls back to AWS_REGION
#   SCREENSHOT_S3_PREFIX          default "screenshots"
#   SCREENSHOT_S3_URL_EXPIRY      seconds, default 3600
#
# On EKS, give the pod an IRSA-bound service account for S3; do NOT bake
# AWS credentials into the image.


# --- Build stage ---
FROM node:24-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./

# Skip Puppeteer's Chrome download; the runtime stage installs system Chromium.
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN npm ci --omit=dev

COPY . .


# --- Runtime stage ---
FROM node:24-slim

RUN apt-get -qq update \
    && DEBIAN_FRONTEND=noninteractive apt-get -yqq --no-install-recommends upgrade \
    && DEBIAN_FRONTEND=noninteractive apt-get -yqq --no-install-recommends install \
        ca-certificates \
        chromium \
        dumb-init \
        fonts-liberation \
        fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# The app only needs `node` at runtime. Drop the base image's bundled npm,
# npx and corepack: they're never used here and carry their own vulnerable
# dependencies (e.g. tar) that image scanners flag.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

RUN groupadd -r pa11y && useradd -r -g pa11y -G audio,video -m -d /home/pa11y pa11y

WORKDIR /app
COPY --from=build --chown=pa11y:pa11y /app /app

# Create the embedded-database folder owned by the runtime user so a mounted
# volume (named or bind) is writable when running with the default embedded DB.
RUN mkdir -p /app/.pgdata && chown pa11y:pa11y /app/.pgdata

USER pa11y

ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    PUPPETEER_SKIP_DOWNLOAD=true \
    CHROMIUM_EXECUTABLE=/usr/bin/chromium \
    CHROMIUM_FLAGS=--no-sandbox,--disable-setuid-sandbox,--disable-dev-shm-usage

# Embedded PGlite database lives here; mount a volume to persist it. (Ignored
# when DATABASE_URL points at an external Postgres.)
VOLUME ["/app/.pgdata"]

EXPOSE 4000

# dumb-init reaps zombie Chromium child processes left behind by Puppeteer.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "index.js"]
