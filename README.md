# Billet Bateau

Run boat tours from the dock, even when the network drops.

Billet Bateau is for organizations that offer boat trips during a season. Guests book online, and staff check them in at the dock on a phone or a computer. [En français](#en-français)

## What it does

- **Works at the dock without a network.** Staff check guests in, add walk-ins and start departures offline. The changes are sent when the network comes back. If the server refuses one, staff see which one and why, until they dismiss the notice.
- **Takes bookings online.** Guests choose a trip and their tickets, in French or in English. The emails about their booking are in the language they booked in.
- **Helps fill the seats.** Guests who booked ahead with an email address get reminders before the trip, with a button to cancel if they are not coming. From 5 minutes before departure, staff can release the seats of absent guests and give them to people waiting at the dock.
- **Lets guests manage their booking.** In "My bookings", opened from a link sent by email, they change departure, remove seats or cancel. They can do so until they board, the trip leaves or their seat is given away.
- **Shows who is on board.** Each departure has its passenger list. Two devices can check people in offline for the same departure: once both have synced, the list shows the people from both, even if the boat is over capacity.
- **Plans the season.** Staff keep a list of boats and guides, and draw each route on a map. A template day holds the usual departures, and applying it to a date creates the trips of that day.

## Current limits

- There is no online payment. Guests see the total when they book, and pay on site if there is something to pay.
- Guests need a network to book or change a booking.
- Before working offline, staff must sign in and open the program once on the device, with a network. The app closes after 7 days without reaching the server.

## En français

Billet Bateau aide les organisations qui offrent des sorties en bateau en saison. Les clients réservent en ligne, en français ou en anglais. Au quai, l'équipe embarque les clients, ajoute ceux qui n'ont pas de réservation et lance les départs, même sans réseau. Les changements sont envoyés au retour du réseau. Il n'y a pas de paiement en ligne : s'il y a un montant à payer, il se règle sur place. L'application est offerte dans les deux langues ; le reste de cette documentation est en anglais.

## How it is built

The staff app is local-first: it reads and writes a database on the device, then syncs with the server.

- **Vue 3 and Quasar**: the booking site, and the staff app that installs on a phone or a computer
- **PowerSync**: keeps the database of each device in sync with the server
- **Laravel 13**: the API, which checks every change, takes the bookings and sends the emails
- **PostgreSQL and PostGIS**: the main database, with the routes drawn on the map
- **Redis**: the queue of emails, the cache and the sessions
- **S3-compatible storage**: the images of programs and trips
- **Docker Compose**: runs all of it, in development and in production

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
