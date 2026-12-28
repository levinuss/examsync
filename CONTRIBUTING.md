# Contributing to ExamSync

ExamSync uses a feature-branch and pull-request workflow. Direct pushes to `main` are avoided so every change goes through CI (`npm run check` against SQLite and PostgreSQL, plus Docker build verification) and review before merging.

## Workflow

1. **Branch from `main`**
   ```sh
   git checkout main
   git pull --ff-only
   git checkout -b feat/short-description
   ```
   Use a short descriptive prefix such as `feat/`, `fix/`, `docs/`, `refactor/`, or `chore/`.

2. **Make focused changes & verify locally**
   Run the full check suite before pushing:
   ```sh
   npm run check
   ```
   If you change database schemas under `src/storage/schema/`, regenerate both migration sets so SQLite and PostgreSQL remain logically equivalent:
   ```sh
   npm run db:generate:sqlite
   npm run db:generate:postgres
   ```

3. **Write clear commits**
   Use [Conventional Commits](https://www.conventionalcommits.org/) (`type: imperative summary`), e.g.:
   - `feat: add keyboard shortcut for answer selection`
   - `fix: preserve focus during remote metadata refresh`
   - `docs: document Docker Compose deployment`

   Keep each commit focused on one logical change, including its tests and directly related documentation.

4. **Open a pull request**
   Push your branch and open a pull request targeting `main`:
   - Summarize **why** the change is needed and what changed.
   - Note how you verified the change (automated tests, manual checks, or screenshots for UI changes).
   - Wait for CI checks (`Typecheck, build & test` and `Docker`) to pass before merging.

## Releasing

Container images are published to `ghcr.io/levinuss/examsync` only when a `v*` version tag is pushed:

```sh
git checkout main
git pull --ff-only
git tag v0.1.0
git push origin v0.1.0
```

Stable semver tags (e.g. `v0.1.0`) publish multi-arch (`linux/amd64`, `linux/arm64`) images tagged with the version (`0.1.0`, `0.1`, `0`) and update `latest`. Pre-release tags (e.g. `v0.2.0-rc.1`) publish their version tag without moving `latest`.
