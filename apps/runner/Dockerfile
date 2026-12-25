# Build from the repository root: docker build -f apps/runner/Dockerfile .
# The image carries the Chromium build that matches playwright-core and its system
# libraries, so the runner needs no downloads when it starts (air-gapped installs too).
# Keep the Playwright tag in step with playwright-core in package.json.
FROM mcr.microsoft.com/playwright:v1.66.1-noble AS build
WORKDIR /app
COPY apps/runner/package.json apps/runner/package-lock.json ./
RUN npm ci
COPY apps/runner/tsconfig.json ./
COPY apps/runner/src ./src
RUN npm run build && npm prune --omit=dev \
 && rm -rf /ms-playwright/firefox-* /ms-playwright/webkit-* /ms-playwright/chromium-* /ms-playwright/ffmpeg-*

FROM node:22-bookworm-slim AS node

# Only headless Chromium: Firefox, WebKit and full Chrome stay out of the image.
FROM ubuntu:24.04
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
RUN node node_modules/playwright-core/cli.js install-deps chromium-headless-shell \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 1001 --create-home runner
COPY --from=build /ms-playwright/ /ms-playwright/
COPY --from=build /app/dist ./dist
COPY apps/runner/package.json ./
USER 1001
CMD ["node", "dist/main.js"]
