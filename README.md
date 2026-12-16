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
migrations. The workflow suite has been exercised against a disposable PostgreSQL 17 database.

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
signing in, including when the identity provider is unavailable. The signed session
identifies the creator by a hash of the verified issuer and subject. A different
signed-in creator with the edit link has ordinary contributor access. If the
session expires, sign in again on the home page and reopen the same exam.

Without OIDC, a one-year HttpOnly cookie identifies the creating browser. Clearing
it or switching browsers loses organizer access. Exams predating the organizer
migration have no recorded owner. They remain editable and exportable by link.
No visitor can claim them automatically.

## Organizer controls and recovery

Open a position, wait for saving to finish and choose **Verwalten**. The creator
can edit exam settings, pause/resume editing, create and restore snapshots,
rotate the shared link and soft-delete the exam. Everyone retains export access
during a pause. Rotation invalidates old exam and question links. Restore, rotation,
pause, resume and deletion disconnect active editors and change the document
generation. Ask contributors to finish syncing first. Offline edits from an older
generation cannot replay into a restored exam. A deleted exam remains in storage
and is inaccessible through the app.

Snapshots capture the persisted Yjs state and SQL content including prior versions
and references to immutable files. The app keeps the latest 30 per exam. Document
saves create a checkpoint when no snapshot exists in the last five minutes.
Additional checkpoints precede destructive changes such as linking, removing
answers or images and restoring an earlier snapshot. Immediate removal undo is
offered for 90 seconds and requires unchanged exam structure. Take separate,
coordinated database and private media backups for disaster recovery. Snapshots
share the same database and files as live content. Local reference photos stay
on the device.

## Current checkpoint

Create an exam, keep and share its single editing link, select a version,
and open numbered question positions. New versioned exams offer A through D.
Reloading or restarting the server preserves
exams and positions. Concurrent selection of one position returns the same question.
Public IDs and wrong secrets cannot read an editing endpoint. The shared link does not grant organizer access.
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

Question images can now be uploaded or pasted into the question editor. Each upload
is limited to 20 MB / 50 megapixels, decoded, resized to at most 2400×2400 and re-encoded
as PNG or JPEG up to 8 MB without EXIF. Images are stored under PRIVATE_MEDIA_PATH outside the public
frontend. Previews use authorized fetches; exports embed the bytes. GIFs use their
first frame. Up to eight images can be attached to a question. Removed image files
are retained privately for in-flight exports and future recovery; a bounded cleanup
policy still needs implementation before public deployment.

Shared cases can be created, assigned to several questions, detached without deleting
the content, and collaboratively edited. Their formatted text is limited to 4,000
characters for OMC compatibility.

Empty question slots require an explicit start action regardless of navigation, or can
be flagged directly as a 1:1 existing OMC question ("1:1-Altfrage") by link (sanitizing
`/decks/<deck>/questions/<id>` URLs to `/questions/<id>`). Flagged slots count as handled
in progress, preserve any earlier local draft/Yjs content non-destructively, and appear in
a deduplicated post-import checklist on export (with copyable links and OMC question IDs).
Set optional `OMC_BASE_URL` to restrict links to one OMC instance and allow bare question IDs.
Filled optional fields open automatically. There is one export scope for unversioned
exams; versioned exams distinguish all versions together from one version in its
original question order. Empty questions are excluded and reported; an entirely empty
export is rejected. Partial questions with content still export with warnings.

The app authors MC questions only. Flashcard authoring, manual answer reordering and
archive import are outside scope. Upstream archive fixtures still exercise the OMC
format, including card content; the fixture converter lives only in tests.

## Reconstruction and export

Use **Link teilen** for the exam or for the current numbered position. Both
links grant the same editing access. A position link opens the selected sheet
and number even when the recipient had a different position saved.

Versioned exams always offer A–D. **Versionen abgleichen** shows recorded
questions and their known positions. Missing mappings and unused variants
never prevent completion. The editor suggests up to three candidates from
other sheets using partial stems, character trigrams, shared words and
unordered answer text. Identical recorded OMC references are also suggested.
There are no external lookups. Check negations, figures and wording before
choosing which version to keep. Suggestions never link automatically.

The link dialog maps unambiguous permutations by answer text. For an empty
position, expand the answer-order option if the paper uses another order.
Confirm uncertain mappings and conflicting solutions explicitly. Optional
merging fills empty fields, keeps the selected solution when present, and
copies images when the chosen question has none. The earlier question stays
available for reference. Unlinking restores its old mapping. Changes already
made to the shared question remain there.

Paste a question with A), B), etc. on separate lines into the stem for a
split preview. Gaps or repeated letters need correction before splitting.
Outside text inputs, Alt + Page Up/Down navigates and Alt + 1–5 selects an answer.

Export checks field completeness, missing images, length limits and selected
scope. Single-sheet checks include unopened positions. Combined checks count
linked questions once and list existing OMC references separately. The app
builds the image archive at download time and requests a fresh check when
the underlying state changes. The OMC checklist is local to the browser and
export scope. Reset it before adding questions to another destination deck.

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
the explicit test database URL. Use `npm run test:capacity` for a local stress smoke test. It starts an
isolated SQLite server in a child process with 150 simulated WebSocket clients,
four variants, concurrent position creation, three edit bursts, small image
uploads, simultaneous exports and an offline reconnect. It checks persisted
text and reports acknowledgement latency, server event-loop delay and peak
memory. This is a local simulation without browser rendering or real devices.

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
