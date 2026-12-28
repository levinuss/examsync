<p align="center">
  <img src="assets/icon.svg" width="64" height="64" alt="ExamSync icon">
</p>

<h1 align="center">ExamSync</h1>

<p align="center">
  Collaborative exam reconstruction without accounts.<br>
  German interface &middot; capability-based editing links &middot; OpenMultipleChoice archive export.
</p>

## Features

- **No accounts required** — Create an exam and share a single secret editing link (or a deep link to a specific version and question number). Only SHA-256 hashes of links are stored in the database.
- **Real-time collaborative editing** — Powered by Yjs, Hocuspocus, and Tiptap with live collaborator presence per question and field, local undo, offline IndexedDB draft recovery, and SQL commit acknowledgements.
- **Exam versions (A–D) & duplicate linking** — Track multiple exam sheets, detect candidate duplicates across versions, link shared questions with per-version answer-order permutations, and merge content non-destructively.
- **Rich MC authoring** — Question stems, answers, hints, explanations, per-answer feedback, shared case vignettes, German negation signal-word highlighting, paste-to-split answer parsing, and keyboard shortcuts (`Alt + PageUp/PageDown`, `Alt + 1–5`).
- **Images & self-hosted browser OCR** — Upload or paste up to 8 images per question (validated, resized, EXIF-stripped, stored privately). Contributors can also open local reference photos with fully client-side Tesseract.js OCR (nothing leaves the device).
- **1:1 existing OMC question links** — Flag slots that match an existing OpenMultipleChoice question and get a deduplicated post-import checklist on export.
- **OpenMultipleChoice export** — Downloads a validated schema-1 `.omcarchive.json` archive (all unique questions or a single version in sheet order) with embedded images and completeness checks.
- **Organizer controls & snapshots** — Edit exam metadata, pause/resume editing, create and restore snapshots (automatic checkpoints + manual saves, up to 30 per exam), rotate the shared link, or soft-delete an exam.
- **Optional OIDC gate for exam creation** — Restrict who can create new exams via Keycloak or any standard OpenID Connect provider while keeping link-based editing open to contributors.

## Quick start with Docker Compose

ExamSync ships multi-architecture (`linux/amd64`, `linux/arm64`) container images on GitHub Container Registry:

```
ghcr.io/levinuss/examsync:latest
```

1. Create a `.env` file alongside [`compose.yaml`](compose.yaml):

   ```dotenv
   POSTGRES_PASSWORD=change-me-to-a-strong-password
   APP_ORIGIN=https://examsync.example.org
   # Optional:
   # OMC_BASE_URL=https://omc.example.org
   # EXAMSYNC_PORT=3002
   ```

2. Start PostgreSQL and ExamSync:

   ```sh
   docker compose up -d
   ```

3. Put a reverse proxy (Caddy, nginx, Traefik, etc.) in front of `127.0.0.1:3002` with HTTPS and WebSocket upgrade forwarding for `/collaboration`.

To build the image locally instead of pulling from GHCR, uncomment `build: .` in [`compose.yaml`](compose.yaml) and run `docker compose up -d --build`.

## Running locally from source

Requires **Node.js 22.16+** and npm on a platform supported by the bundled native binaries (`better-sqlite3` and `sharp`). The repository sets `ignore-scripts=true` in [`.npmrc`](.npmrc) so npm uses prebuilt binaries without attempting unnecessary source rebuilds.

```sh
npm ci
npm run check
npm start
```

Open `http://localhost:3000`. By default, ExamSync uses SQLite stored at `data/examsync.sqlite` and runs database migrations automatically on startup.

For frontend development with hot reload, run the backend and Vite dev server in separate terminals:

```sh
npm run dev
npm run dev:client
```

Vite proxies `/api` and `/collaboration` to port `3000`. If you set `APP_ORIGIN` in development, point it at Vite's origin (usually `http://localhost:5173`).

> **Note:** ExamSync does not automatically load `.env` files outside Docker Compose; export environment variables in your shell or process manager.

## Configuration

See [`.env.example`](.env.example) for a complete template.

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` inside containers). |
| `PORT` | `3000` | HTTP and WebSocket (`/collaboration`) port. |
| `APP_ORIGIN` | *(unset)* | Public origin (e.g. `https://examsync.example.org`). Enforces `Origin` checks on API writes and WebSocket upgrades; required for OIDC. |
| `TRUST_PROXY` | `false` | Set to `true` or a proxy IP/CIDR behind a reverse proxy so rate limiting uses client IPs. |
| `DATABASE_DIALECT` | `sqlite` | `sqlite` or `postgres`. |
| `SQLITE_PATH` | `data/examsync.sqlite` | Path to the SQLite database file (keep on persistent local disk). |
| `DATABASE_URL` | *(unset)* | PostgreSQL connection URL (required when `DATABASE_DIALECT=postgres`). |
| `PRIVATE_MEDIA_PATH` | `data/media` | Persistent directory for uploaded question images, outside `dist/client`. |
| `OMC_BASE_URL` | *(unset)* | Optional base URL (e.g. `https://omc.example.org`) restricting 1:1 OMC links to one instance and allowing bare question IDs. |
| `OIDC_ISSUER` | *(unset)* | Optional HTTPS OpenID Connect issuer URL for exam creation sign-in. |
| `OIDC_CLIENT_ID` | *(unset)* | OIDC client ID (set together with `OIDC_ISSUER` and `OIDC_CLIENT_SECRET`). |
| `OIDC_CLIENT_SECRET` | *(unset)* | OIDC confidential client secret. |

### Optional OIDC sign-in for creating exams

With all `OIDC_*` variables unset, anyone can create exams. To require sign-in for creation:

1. Register a confidential OpenID Connect client (e.g. in Keycloak) with **Standard flow** and **PKCE (S256)** enabled.
2. Add `<APP_ORIGIN>/api/creation-auth/callback` as a valid redirect URI.
3. Set `APP_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET`.

Signed-in creators stay authenticated for up to one hour (or until server restart). Anyone with an exam's edit link can still open, edit, and export that exam without signing in.

## Organizer controls & backups

Open any question position and choose **Verwalten** to access organizer controls (settings, pause/resume, snapshots, link rotation, soft-delete).

Snapshots share the same database and media volume as live data. For disaster recovery, take coordinated backups of both your database (`SQLITE_PATH` or PostgreSQL dump) and `PRIVATE_MEDIA_PATH`.

## Development & testing

```sh
npm run typecheck   # TypeScript type check
npm run build       # Production Vite build (including self-hosted OCR assets)
npm test            # Unit, schema, API, WebSocket, and UI integration tests (SQLite)
npm run check       # Runs typecheck + build + test
```

To also run the workflow test suite against PostgreSQL (requires a role with `CREATE SCHEMA` permission; tests create and drop isolated temporary schemas):

```sh
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/examsync_test npm run test:postgres
```

To run the local 150-client concurrency smoke test:

```sh
npm run test:capacity
```

When changing database schemas, regenerate both migration sets so SQLite and PostgreSQL stay logically equivalent:

```sh
npm run db:generate:sqlite
npm run db:generate:postgres
```

See [`docs/architecture.md`](docs/architecture.md) for an overview of the storage model, collaboration protocol, and OMC export pipeline.

## Contributing

Changes are developed on feature branches and merged via pull requests targeting `main` after CI passes. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for branch naming, commit conventions, and local verification steps.

## License

[MIT](LICENSE)

