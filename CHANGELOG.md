# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Releases are cut automatically from the squash-merged pull request title (see [CONTRIBUTING.md](CONTRIBUTING.md)); the entries below are written by hand when a release is prepared.

## [Unreleased]

## [1.0.0] - 2026-12-20

First stable release as **StowFinder**. This is a fresh version line: the earlier `inventory` releases, tags and chart are retired.

### Added

- Name and logo: the app, favicon, installable app icons and docs are StowFinder.
- Helm chart `stowfinder`, published to `oci://ghcr.io/k8sonlab/stowfinder`, and the images `ghcr.io/k8sonlab/stowfinder-server` and `stowfinder-client`.
- Everything the app already did: items by category with search, quantities and expiry dates, shelves and boxes with photos, backup and restore, login with three access levels, audit logs, light and dark theme, an installable Android app, SQLite or PostgreSQL storage.
