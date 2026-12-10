# The Lobby's image. The build context holds bifrost-platform/ and bifrost-ui/ side by side (infra's pipeline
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

FROM nginx:1.27-alpine
COPY --from=builder /build/bifrost-platform/console/dist-lobby /usr/share/nginx/html/lobby
COPY bifrost-platform/console/lobby/nginx.conf /etc/nginx/conf.d/default.conf
# It runs as the image's own user nginx (101), not root: its pid and its temporary files are where that user may write.
RUN sed -i -e '/^user /d' -e 's#^pid .*#pid /tmp/nginx.pid;#' /etc/nginx/nginx.conf && chown -R nginx:nginx /var/cache/nginx
USER 101

EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
