<img src="assets/icon.svg" width="64" height="64" alt="">

# ExamSync

Shared exam reconstruction, without accounts. German interface; secret editing
links; OMC-compatible archives. Work in progress, not ready for public deployment.

## Run locally

Requires **Node 22.16+** and npm on a platform supported by the bundled native
binaries. The project disables dependency install scripts in `.npmrc`: better-sqlite3
ships its native binaries, and npm otherwise attempts an unnecessary source rebuild.
The clean install, production build and full test suite are checked with this setting.
Other platforms require a separately configured native build toolchain.

```sh
npm ci
npm run check
npm start
```

Open http://localhost:3000. `check` builds the frontend; `start` serves that build
and the API in one Node process. SQLite is the default, stored in
`data/examsync.sqlite` (with WAL sidecars). Migrations run automatically on startup,
transactionally, with checksums. Keep the data directory on persistent local disk.
The pre-release migration history was consolidated into a clean baseline before
review. This is the starting point for future versioned migrations.

For frontend development, run `npm run dev` and `npm run dev:client` in separate
terminals, then open Vite's local URL. `/api` is proxied to port 3000. Set
`APP_ORIGIN` to the browser's origin when enabling origin enforcement (Vite is
usually http://localhost:5173). `.env.example` documents settings; `.env` is not
automatically loaded. Export variables in your shell or process manager.

For PostgreSQL, supply `DATABASE_DIALECT=postgres` and `DATABASE_URL` before starting.
Use an empty database for first setup and take backups before applying future
migrations. PostgreSQL execution has not been verified in this workspace; see below.

## Optional sign-in for creating exams

With all OIDC variables unset, creation is open. To require sign-in, register a
confidential OpenID Connect client in Keycloak with **Client authentication** and
**Standard flow** enabled. Use the S256 PKCE method. Set its valid redirect URI to
`<APP_ORIGIN>/api/creation-auth/callback` and give eligible creators access to the
client through Keycloak. Set `OIDC_ISSUER` to the HTTPS realm issuer URL and supply
`OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` to the ExamSync process. Use the public
HTTPS origin as `APP_ORIGIN` (loopback HTTP is supported for local development).

ExamSync keeps the creator signed in for up to one hour or until the app process
restarts. Anyone with an edit link can open, edit and export that exam without
signing in, including when the identity provider is unavailable.

## Current checkpoint

Create an exam, keep and share its single editing link, select a version,
and open numbered question positions. New versioned exams offer A through D.
Reloading or restarting the server preserves
exams and positions. Concurrent selection of one position returns the same question.
Public IDs and wrong secrets cannot read an editing endpoint. There is no exam deletion endpoint or user-facing link rotation.
Only token hashes are stored in SQL. Recent links remain in this browser's local
storage; anyone using that browser profile can access them.

You can now write question text, five initial answer rows, question hints,
explanations and per-answer hints using collaborative rich text. Answers can be
added/removed, and one correct answer selected. Text uses Yjs/Hocuspocus; scalar
answer choices use revision conflict checks. Presence shows anonymous exam-wide
connection counts. Editors support local undo and constrained formatting.

“Gespeichert” requires a database commit acknowledgement for your changes. Offline
text is retained in IndexedDB where available; the UI reports unavailable local
storage. Recovery is automatic; there is no per-question backup download.

“Prüfen und exportieren” downloads a validated schema-1 OMC archive from a persisted
snapshot, with incomplete-content warnings. All unique questions or one version can
be selected. The deck description counts and lists the exam versions with
exportable questions. Untouched empty answer placeholders are omitted. The corrected sample
passed manual OMC v0.32.0 import; the newly connected editor-to-export workflow still
needs manual verification.

Question images can now be uploaded or pasted into the question editor. Each image
is limited to 8 MB / 24 megapixels, decoded, resized to at most 2400×2400 and re-encoded
as PNG without EXIF. Images are stored under PRIVATE_MEDIA_PATH outside the public
frontend. Previews use authorized fetches; exports embed the bytes. GIFs use their
first frame. Up to eight images can be attached to a question. Removed image files
are retained privately for in-flight exports and future recovery; a bounded cleanup
policy still needs implementation before public deployment.

Shared cases can be created, assigned to several questions, detached without deleting
the content, and collaboratively edited. Their formatted text is limited to 4,000
characters for OMC compatibility.

Empty question slots require an explicit start action regardless of navigation.
Filled optional fields open automatically. There is one export scope for unversioned
exams; versioned exams distinguish all versions together from one version in its
original question order. Empty questions are excluded and reported; an entirely empty
export is rejected. Partial questions with content still export with warnings.

The app authors MC questions only. Flashcard authoring, manual answer reordering and
archive import are outside scope. Upstream archive fixtures still exercise the OMC
format, including card content; the fixture converter lives only in tests.

In an exam with multiple versions, use **Mit anderer Version verknüpfen** to
compare two positions. Choose the question to share. New links use the shared
question’s answer order. Edits then appear in both versions. Use
**Frühere Fassung ansehen** to look up and copy details from the replaced question. Use
**Verknüpfung lösen** on the linked position to restore its previous question
or empty slot. Matching question stems are suggested after normalizing case
and whitespace. Dismissals are saved in the current browser.

Full-project snapshots/backup/restore, bounded retained-media
cleanup and capacity testing remain unfinished. Manual phone and OMC review of
images/cases is the next checkpoint.

The previous create/reopen checkpoint was deferred by the user. When available,
verify in two independent browser contexts: create → share → choose the same question
→ edit together → undo locally → choose an answer → wait for “Gespeichert” → reload
and restart the server → export and import into OMC. Also test typing offline and
refreshing before reconnecting, and an unversioned exam on a phone.

## Verification

`npm test` runs archive, domain, SQLite schema, and HTTP/storage workflow tests.
The same workflow suite runs against PostgreSQL when `TEST_DATABASE_URL` is supplied:

```sh
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/test_db npm run test:postgres
```

Tests create isolated randomly named schemas and drop only those schemas afterward;
the test role needs CREATE SCHEMA permission. PostgreSQL tests are explicitly skipped
without that setting. SQLite uses a temporary database and tests reopening after
closing every connection. Editor behavior is tested with a DOM implementation; live WebSocket integration and
local draft recovery are also tested. The browser interface has been production-built
and type checked. Full browser and phone review remains pending. No 150-user capacity or production-readiness claim is made.

Generate schema migrations with `npm run db:generate:sqlite` and
`npm run db:generate:postgres`. Both schemas must stay logically equivalent.

See [the implementation plan](docs/implementation-plan.md),
[storage design](docs/storage-design.md), and
[OMC compatibility record](docs/compatibility-checkpoint.md).

## Collaboration configuration

The WebSocket service shares the API port at `/collaboration`. Authentication is a
provider protocol message, never a URL token. Upgrades require a matching Origin;
set `APP_ORIGIN` to the exact public HTTPS origin behind a reverse proxy, or Vite's
origin during development. The proxy must forward WebSocket upgrades. Unknown
origins, wrong edit secrets, and stale document generations are rejected. Text
messages are limited to 1 MiB and persisted documents to 8 MiB in this initial slice.
Do not expose this unfinished application publicly yet.

Live integration tests bind an ephemeral loopback port. Restricted sandboxes must
allow that operation; they are not silently skipped. PostgreSQL tests still require
the explicit test database URL. No load-capacity or mobile reliability measurement
has been performed.

## Review readiness

The current pre-release schema starts from a clean baseline with one editing
capability. The React app has a workflow integration test against the real API and
WebSocket service: creation, rich text, answer selection, server-acknowledged saving,
focus preservation during remote changes, reopening, and validated archive download.
The share dialog appears after creation and does not reopen on every refresh.

The Mantine interface includes contextual German help, one sharing dialog, phone
navigation drawer, live completion filters and on-demand answer formatting. Review
it on a real phone as well as desktop; layout and software-keyboard behavior need
human verification. See [review-checklist.md](docs/review-checklist.md) for a short path.
