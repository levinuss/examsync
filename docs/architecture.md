# Architecture

ExamSync is a single-process Node.js application (Fastify HTTP API + Hocuspocus
WebSocket server + React/Mantine SPA) backed by SQLite or PostgreSQL.

## Access model

- **Capability links**: Each exam has one shared editing secret. The public exam
  ID alone grants no read or write access. The secret is sent in an authorization
  header or the Hocuspocus authentication message, never as a query parameter.
  Only its SHA-256 hash is persisted in SQL.
- **Organizer access**: Exam management actions (settings, pause/resume,
  snapshots, link rotation, soft-delete) are restricted to the exam creator.
  When OIDC is configured, the creator is identified by a hash of the verified
  issuer and subject; otherwise, a one-year HttpOnly cookie identifies the
  creating browser.
- **Origin enforcement**: When `APP_ORIGIN` is configured, state-changing HTTP
  requests and WebSocket upgrades require a matching `Origin` header.

## Storage & migrations

- **Dual-dialect SQL**: Separate Drizzle schemas (`src/storage/schema/sqlite.ts`
  and `src/storage/schema/postgres.ts`) and versioned SQL migrations under
  `migrations/` keep SQLite and PostgreSQL logically equivalent.
- **Automatic migrations**: Migrations run transactionally on startup with
  checksum verification (and an advisory lock on PostgreSQL).
- **Content vs. placement**: Canonical questions belong to an exam, while
  placements map `(exam, version, number)` to a question and an optional
  version-specific answer-order permutation. Composite foreign keys prevent
  cross-exam references.
- **Snapshots & recovery**: Document saves create periodic checkpoints (every
  5 minutes) plus automatic checkpoints before destructive actions (linking,
  removing answers/images, restoring snapshots). Up to 30 snapshots are kept per
  exam. Restoring a snapshot, rotating the link, pausing, or deleting increments
  the document generation and disconnects active editors so stale offline edits
  cannot replay.

## Real-time collaboration

- **Yjs + Hocuspocus**: All rich-text fields live in a single binary Yjs
  document per exam (`entity/<uuid>/<field>` fragments), synced over
  `/collaboration` on the same port as the HTTP API.
- **Save acknowledgements**: Persistence is serialized per document. A save
  barrier follows ordered sync frames and is acknowledged only after the SQL
  commit succeeds.
- **Offline drafts**: Unsent local text is retained in browser IndexedDB via
  `y-indexeddb` and merged automatically on reconnect.
- **Scalar fields**: Answer selection, answer addition/removal, case assignment,
  and exam metadata use HTTP endpoints with optimistic revision checks.

## Media, cases & OCR

- **Question images**: Uploads and pastes are validated by raster signature
  (PNG, JPEG, GIF first frame, WebP), capped at 20 MB / 50 MP, resized to at
  most 2400×2400, stripped of EXIF metadata, and stored under
  `PRIVATE_MEDIA_PATH` outside the public static directory. Up to 8 images per
  question are allowed; previews use authenticated fetches.
- **Shared cases**: Case vignettes are reusable across multiple questions and
  stored as shared Yjs fragments with a 4,000-character serialized HTML limit
  matching OpenMultipleChoice.
- **Reference images & OCR**: Reference photos stay local to the contributor's
  browser (IndexedDB). Self-hosted Tesseract.js assets are bundled into
  `dist/client/ocr/` at build time so OCR runs entirely client-side with no
  external network requests.

## OpenMultipleChoice export

Exports flush any live Yjs document, read structure and persisted binary state
in a consistent SQL transaction, serialize and sanitize HTML using the
constrained Tiptap schema, embed private images as base64 data URLs, and
validate against the OMC archive schema version 1 (targeting
[OpenMultipleChoice v0.32.0](https://github.com/openmultiplechoice/openmultiplechoice/tree/v0.32.0)).
Empty questions are omitted and reported; 1:1 linked existing OMC questions are
surfaced in a deduplicated post-import checklist.
