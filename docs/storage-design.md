# Storage and collaboration design

ExamSync uses one shared editing capability per exam. The public exam ID grants no
access; the capability is sent in an authorization header or the WebSocket protocol,
never a query parameter. SQL stores only its SHA-256 hash. Every content operation
checks exam ownership and capability access. The application has no exam deletion
endpoint.

## SQL structure

Separate Drizzle schemas and generated migration histories cover SQLite and
PostgreSQL. Each starts from the same clean pre-release baseline. UUIDs and UTC ISO
timestamps are application-generated text in both engines; binary text state is
SQLite BLOB / PostgreSQL bytea. Drizzle owns schema and migration generation; the
small driver boundary uses prepared better-sqlite3 and pg queries.

Canonical questions belong to an exam. Placements map an enabled version and
question number to a question. Composite foreign keys prevent cross-exam question
and case references, foreign correct answers, and answer-order entries from other
questions. Position uniqueness is enforced on (exam, version, number). The API also
validates that the number is within 1..questionCount. Version answer-order overrides
must be complete permutations.

SQLite enables foreign keys, WAL and a bounded busy timeout. Its connection is
serialized across awaited transactions. PostgreSQL uses pooled connections and
row locks for allocation/scalar changes. Migrations run transactionally, under a
PostgreSQL advisory lock where applicable, and verify checksums. Do not use schema
push on production data. The complete broader `ExamStorage` interface is still a
specification: snapshots and restore are not implemented yet.

## Text ownership and saving

Rich text exists only in a binary Yjs document per exam. SQL has no editable HTML
copy. Fields use `entity/UUID/field`; provider document names include a generation
UUID. The server initializes paragraph fragments once for known question/answer
fields. The editor never seeds content on every mount. A future restore must change
the document generation to keep stale clients from replaying into the restored state.

Hocuspocus v4 shares the HTTP port at `/collaboration`. It checks Origin, capability,
generation, frame size and document size. Persistence requests are serialized per
document, with snapshots captured inside that queue to prevent older asynchronous
writes from overwriting newer state.

A save barrier follows the client's ordered sync frames, including deletes. The
server acknowledges it only after a SQL commit. A local sequence tracker prevents
an old acknowledgement from marking newer text as saved. Reconnect reauthenticates,
refetches metadata, merges text and requests a fresh acknowledgement. IndexedDB
retains unsent local text where available; failures stay visible. There is no manual per-question text-backup workflow.

Tiptap editors mount only for the selected question. Optional fields mount when
expanded. Collaborative undo is local to the contributor. Metadata refresh preserves
active editor instances and focus. Answer addition/removal and correct selection
use transactional revisions. Removing an answer retains its text fragments for
future recovery; deleting a selected answer first clears the scalar selection.

## Readiness and export

Live coverage derives empty/started/complete states from text and correct-answer
selection. Untouched answer placeholders do not block completeness. Images mark a question as started. Partial rows
with feedback still count as incomplete. These checks say nothing about factual
correctness. The phone navigator uses a full-height Mantine drawer.

Export authenticates, flushes any live document, then reads structure and persisted
binary text in a consistent SQL transaction (repeatable-read in PostgreSQL). The
same constrained editor schema serializes HTML, followed by sanitization and the
OMC schema-1 adapter. Field/reference errors block download; incomplete content
produces warnings. Untouched empty answers and wholly empty questions are omitted, with the skipped
question count returned. An entirely empty export is rejected. The dialog downloads that
frozen result. Images are read from private storage and embedded in the frozen archive.
Unversioned export uses question-number order without a redundant scope selector.

Automated checks cover the SQL/HTTP contract, collaboration, save failure/retry,
reconnection, local draft recovery, local undo, progress states and the React app's
create/edit/save/reopen/download workflow with a real WebSocket connection. The UI
check verifies that remote metadata updates preserve editor focus. DOM integration
checks do not replace real phone and visual review.

PostgreSQL tests require TEST_DATABASE_URL and an isolated-schema-capable role. They
remain skipped in this workspace because no test database is configured and Docker
access is unavailable. Duplicate linking, full-project snapshots/backup/restore, bounded retained-media
cleanup and capacity testing remain outstanding.

## Image and case workflow

PrivateMedia accepts only raster signatures for PNG/JPEG/GIF/WebP before decoding,
limits bytes/pixels, and re-encodes a resized PNG. UUID filenames are never supplied
by clients. Access requires the editing capability and a matching exam/image join.
Images are fetched as blobs for previews and never enter Yjs. Removing an image
removes its SQL association; bytes remain for consistent in-flight export/recovery.
Failed metadata inserts discard the newly written file. Images are capped at eight
per question and total embedded export media at 64 MB.

Case associations use the question revision and reject cross-exam/stale updates.
Case text has one stable shared fragment, initialized on the server, with a 4,000
serialized-character export limit verified against OMC v0.32.0's ApiCaseController.
Detaching leaves the case entity/text intact for reuse. Names are scalar internal
labels; the OMC archive carries only case IDs and text.

MC is the only authoring type; no manual answer-ordering or archive-import workflow
is exposed. Legacy-format fixture conversion is test-only. Filled optional fields
expand on mount and when remote text first appears. Automated checks cover access
isolation, image validation/embedding/removal, case reuse and non-empty export.
