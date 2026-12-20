# Contributing

Thanks for helping improve StowFinder. See the [README](./README.md) for setup instructions.

## Test coverage

CI fails when coverage drops: at least 85% of lines, statements and functions on both the server (`cd server && npm run test:coverage`) and the client (`cd client && npm run test:coverage`). Branch coverage floors are 65% (server) and 80% (client). Add tests with the code you change. AI assistants follow the same rule via [CLAUDE.md](./CLAUDE.md).

## Development

```bash
cd server && npm install && npm test
cd ../client && npm install && npm run build
helm lint helm/stowfinder
```

The same checks run on every pull request.

## Pull requests

1. Fork the repository and branch from `main`.
2. Keep each PR focused on one change.
3. Make sure the CI checks pass.
4. Give the PR a title that follows the format below.

PRs are **squash-merged**, so the PR title becomes the commit message on `main`. Releases and their versions are decided from this title.

### PR title format

```
<type>: <short description>
```

| Type | Use for | Release |
|------|---------|---------|
| `feat` | A new feature | minor |
| `fix` | A bug fix | patch |
| `perf` | A performance improvement | patch |
| `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert` | Everything else | no release |

Add `!` after the type for a breaking change, for example `feat!: rename the DB_SSL values`. While the project is below 1.0, breaking changes bump the minor version. To release an exact version, such as the first `1.0.0`, add a `Release-As: 1.0.0` line to the PR description (it ends up in the squash commit message).

Examples:

- `feat: add quantity editing for washers`
- `fix: use /healthz for backend probes`
- `docs: explain PostgreSQL SSL settings`

An optional scope is allowed, such as `fix(helm): ...`.

## Releases

Releases are automatic. Maintainers do not tag by hand.

1. When a PR titled `feat`, `fix` or `perf` is merged into `main`, the `Tag Release` workflow picks the next `vX.Y.Z` version and creates a GitHub Release with generated notes. PRs with other types do not create a release.
2. It then starts the release workflow for that tag. The release workflow builds and publishes the `stowfinder-server` and `stowfinder-client` images and the Helm chart, all with the same version.

### Pre-releases (beta and release candidates)

Large changes can be developed on the long-lived `v2` branch (PRs target `v2`, and CI runs there). Merging into `v2` never makes a stable release. Put a switch in the PR title scope to publish a test build when it merges: `feat(beta): ...` publishes the next `X.Y.Z-beta.N` (work in progress) and `fix(rc): ...` the next `X.Y.Z-rc.N` (feature complete). A title without a switch builds nothing. See [DEPLOYMENT.md](./DEPLOYMENT.md). When the work is done, `v2` is merged into `main` with a `feat!:` title, which releases the next major version.

## Security

Login is optional and **off by default**: with it off, anybody who can reach the app has the access level set under Settings (administrator unless you change it). Before exposing the app beyond your own network, create an administrator account, turn login on, and serve it over HTTPS. See [Login, accounts and settings](./README.md#login-accounts-and-settings).
