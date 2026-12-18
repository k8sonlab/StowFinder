# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Releases are cut automatically from the squash-merged pull request title (see [CONTRIBUTING.md](CONTRIBUTING.md)); the entries below are written by hand when a release is prepared.

## [Unreleased]

## [1.0.0] - 2026-12-18

First stable release.

### Added

- Inventory of items by category, with search, multi-add, quantities, expiry dates and a Cables category.
- Shelves and boxes: rename and delete shelves, move a box or all boxes to another shelf, and location photos with clickable squares.
- Backup and restore from the Manage page; backups include accounts.
- Login, accounts and a settings page with three access levels (read, write, admin), plus sign-in with a linked Google account.
- JSON audit logs with request ids, and one JSON access-log line per request in the API and Nginx.
- New field values can be added straight from the item forms.
- Light and dark theme, mobile layout, and an installable Android app (PWA).
- Helm chart published to GHCR (`oci://ghcr.io/k8sonlab/inventory`) with Artifact Hub metadata; SQLite or PostgreSQL storage.
- User guide, install guide, API reference and deployment guide.
- First-run setup: the first visitor is offered to create an administrator account.

### Changed

- Management pages moved into a settings cog menu.

### Fixed

- The lowest free box number on a shelf is reused.
- The battery expiration date shows when editing.
- Read-only users no longer see write controls, and the version shows in a footer.
- The API and Nginx are hardened against cross-site requests.
- The Helm chart now keeps the SQLite file on the persistent volume (it set `DATABASE_PATH`, which the server ignores) and runs one backend replica by default, because SQLite replicas overwrite each other. Use PostgreSQL for more replicas.
- Docker Compose uses PostgreSQL (`DB_TYPE=postgres`), reads the database password from `docker/.env`, and the web app reaches the API through nginx.
