# The Lobby's image: the SDK, a program of its own (bifrost-sdk), started with Bifrost's folder as it is built, and
# nothing else. The build context holds bifrost-platform/ and bifrost-ui/ side by side (infra's pipeline
# bifrost-build-lobby). The first stage is the Console's, line for line, so the installed packages come from its cache.
FROM node:22-alpine AS builder

WORKDIR /build/bifrost-ui
COPY bifrost-ui/ ./
RUN npm ci --no-audit --no-fund

WORKDIR /build/bifrost-platform/console
COPY bifrost-platform/console/package.json bifrost-platform/console/package-lock.json* ./
RUN npm ci --no-audit --no-fund

COPY bifrost-platform/console/ ./
RUN npm run build:lobby

FROM node:22-alpine
COPY --from=builder /build/bifrost-platform/console/node_modules/bifrost-sdk /lobby/node_modules/bifrost-sdk
COPY --from=builder /build/bifrost-platform/console/dist-lobby /lobby/bifrost
# Not root. What it keeps is in /keep, which the cluster gives it.
RUN mkdir /keep && chown 101:101 /keep
USER 101:101
ENV SYSTEM=/lobby/bifrost KEEP=/keep BASE=/lobby HOST=0.0.0.0 PORT=8080
EXPOSE 8080
CMD ["node", "/lobby/node_modules/bifrost-sdk/sdk/run/run.mjs"]
