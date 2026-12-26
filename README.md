# Billet Bateau

Local-first **program operations + public booking** platform for seasonal boat activities. Staff use an offline-capable admin PWA (Quasar + TanStack DB + PowerSync); guests use a public catalog and checkout without payment.

**Stack:** Laravel 13 API · Vue 3 · Quasar · PostgreSQL + PostGIS · Redis · PowerSync · RustFS (dev) / Cloudflare R2 (prod) · Docker Compose (Sail dev / `deploy/` prod).

What is planned and in progress: [GitHub issues](https://github.com/marcag3/billet-bateau/issues). Conventions for contributors: [`AGENTS.md`](AGENTS.md).

---

## Local development

```bash
cp .env.example .env
php artisan key:generate
# Sail (see compose.yaml): docker compose up -d
php artisan migrate
npm install && npm run dev
```

Tests: `php artisan test --compact` (uses `DB_DATABASE=testing`; PostGIS extension required for geometry tests).

PowerSync + RustFS + Mailpit ports: see [Compose-only variables](docs/configuration.md#compose-only-not-laravel).

---

## Documentation

- [Architecture](docs/architecture.md): sync streams, synced data, domain model, key code locations
- [Configuration](docs/configuration.md): environment variables and their defaults
- [Deployment](docs/deployment.md): first install, later deploys, object storage, CI
- [Disaster recovery](docs/disaster-recovery.md): backups, restore, full server rebuild

---

## License

Copyright (C) 2026 Marc-Antoine Gallant

Billet Bateau is free software under the [GNU Affero General Public License](LICENSE), version 3 or (at your option) any later version. If you run a modified version that people use over a network, you must offer them its source code.

The production image also contains the [PowerSync Service](https://github.com/powersync-ja/powersync-service), a separate program under its own license: FSL-1.1-ALv2 for the version set in the `Dockerfile` (1.27.2).
