############################################
# PowerSync service runtime (vendor)
############################################
# 1.28+ ships an Alpine (musl) node binary and native modules, which cannot run in the Debian base image.
ARG POWERSYNC_VERSION=1.27.2
FROM journeyapps/powersync-service:${POWERSYNC_VERSION} AS powersync_vendor

############################################
# Shared PHP runtime
############################################
FROM serversideup/php:8.6-frankenphp AS base

WORKDIR /var/www/html

USER root

RUN install-php-extensions intl gd exif

COPY deploy/config/caddy/server-extra-directives /etc/caddy/server-extra-directives
COPY --chmod=755 deploy/entrypoint.d/50-caddy-server-extra-directives.sh /etc/entrypoint.d/50-caddy-server-extra-directives.sh

############################################
# Development tools (Sail-like all-in-one)
############################################
FROM base AS devtools

ARG NODE_VERSION=24

ENV DEBIAN_FRONTEND=noninteractive
ENV TZ=UTC

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        dnsutils \
        fd-find \
        ffmpeg \
        fswatch \
        git \
        gnupg \
        nano \
        openssh-client \
        postgresql-client \
        redis-tools \
        ripgrep \
        sqlite3 \
        unzip \
        zip \
    && ln -sf /usr/bin/fdfind /usr/local/bin/fd \
    && mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
        | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_VERSION}.x nodistro main" \
        > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g pnpm bun \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

ENV COMPOSER_HOME=/composer

RUN if ! command -v composer >/dev/null 2>&1; then \
        curl -sLS https://getcomposer.org/installer | php -- --install-dir=/usr/bin --filename=composer; \
    fi

RUN mkdir -p /composer \
    && composer global require overtrue/phplint --no-interaction \
    && ln -sf /composer/vendor/bin/phplint /usr/local/bin/phplint

############################################
# Development runtime target
############################################
FROM devtools AS development

ARG WWWGROUP=1000
ARG WWWUSER=1000

COPY --from=powersync_vendor /app /opt/powersync
COPY --from=powersync_vendor /usr/local/bin/node /usr/local/bin/node
COPY --chmod=755 deploy/entrypoint.d/ /etc/entrypoint.d/
COPY --chmod=755 deploy/config/powersync/entrypoint.sh /opt/powersync/entrypoint.sh

RUN groupadd --force -g "${WWWGROUP}" sail \
    && useradd -ms /bin/bash --no-user-group -g "${WWWGROUP}" -u "${WWWUSER}" sail \
    && mkdir -p /composer/cache \
    && mkdir -p /home/sail/.composer \
    && chown -R sail:sail /composer /home/sail /var/www/html

USER sail
RUN git config --global --add safe.directory /var/www/html

############################################
# Production build stages
############################################
FROM base AS composer_deps

WORKDIR /var/www/html

COPY composer.json artisan composer.lock ./
COPY bootstrap/ bootstrap/

RUN composer install \
    --optimize-autoloader \
    --no-dev \
    --no-interaction \
    --no-scripts \
    --prefer-dist

FROM node:24-bookworm-slim AS frontend_assets

WORKDIR /var/www/html

COPY package.json package-lock.json .npmrc ./

# Apart from the build, so that no package install can read the Sentry token.
RUN npm ci

COPY vite.config.ts ./
COPY resources/js/ resources/js/
COPY resources/css/ resources/css/
COPY public/ public/

ENV DISABLE_WAYFINDER=true

ARG VITE_SENTRY_DSN=
ARG VITE_SENTRY_RELEASE=
ARG VITE_SENTRY_SEND_DEFAULT_PII=false
ARG SENTRY_ENVIRONMENT=production
ARG SENTRY_UPLOAD=false
ARG SENTRY_ORG=
ARG SENTRY_PROJECT=
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
ENV VITE_SENTRY_RELEASE=$VITE_SENTRY_RELEASE
ENV VITE_SENTRY_SEND_DEFAULT_PII=$VITE_SENTRY_SEND_DEFAULT_PII
ENV VITE_SENTRY_ENVIRONMENT=$SENTRY_ENVIRONMENT
ENV SENTRY_UPLOAD=$SENTRY_UPLOAD
ENV SENTRY_ORG=$SENTRY_ORG
ENV SENTRY_PROJECT=$SENTRY_PROJECT

RUN --mount=type=secret,id=sentry_auth_token,env=SENTRY_AUTH_TOKEN \
    npm run build

# The Sentry plugin deletes the source maps once it has sent them, but leaves the one of the service worker, built later.
RUN find public/build -name '*.map' -delete

############################################
# Production runtime target
############################################
FROM base AS production

WORKDIR /var/www/html

ARG SENTRY_RELEASE=
ENV SENTRY_RELEASE=$SENTRY_RELEASE
ARG SENTRY_ENVIRONMENT=production
ENV SENTRY_ENVIRONMENT=$SENTRY_ENVIRONMENT

# Built into the frontend above: the content security policy has to allow it.
ARG VITE_SENTRY_DSN=
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN

ENV S6_CMD_WAIT_FOR_SERVICES=1
ENV OCTANE_SERVER=frankenphp
ENV PHP_OPCACHE_ENABLE=1
ENV PHP_OPCACHE_VALIDATE_TIMESTAMPS=0

COPY --chmod=755 ./deploy/entrypoint.d/ /etc/entrypoint.d/
COPY --chown=www-data:www-data . .
COPY --from=composer_deps /var/www/html/vendor/ ./vendor
COPY --from=frontend_assets /var/www/html/public/build ./public/build
COPY --from=powersync_vendor /app /opt/powersync
COPY --from=powersync_vendor /usr/local/bin/node /usr/local/bin/node
COPY --chmod=755 deploy/config/powersync/entrypoint.sh /opt/powersync/entrypoint.sh
COPY deploy/config/powersync/ /config/

RUN composer dump-autoload --optimize --classmap-authoritative --no-dev

USER www-data