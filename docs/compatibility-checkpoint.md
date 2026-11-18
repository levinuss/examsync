# OMC compatibility checkpoint

Implemented: TypeScript setup and lockfile; Zod schema-1 validation; materialized
import/export adapter; deterministic integer archive IDs; reference validation;
HTML sanitization; version-specific answer ordering; safe filenames; representative
synthetic fixture and six automated tests. Imported review flags are preserved.

The materialized exam is an adapter boundary, not a persistence model. Future Yjs
fragments will supply its rich text. Import currently returns a new in-memory exam
with UUIDs and sequential placements for an explicitly supplied version. It does
not persist or publish an exam. The archive contains no ExamSync placement metadata.

## Human verification needed

Use OMC **v0.32.0**, create a private test deck by importing
`artifacts/compatibility-check.omcarchive.json`, and confirm:

1. Both questions import: one MCQ and one flashcard.
2. The MCQ retains its case vignette, correct answer B, answer feedback,
   explanation, bold text, superscript, German characters and tiny embedded PNG.
3. The flashcard retains subscript, shows “Wasser” as its back, and separately
   displays the explanation about hydrogen and oxygen atoms.
4. Review flags and empty optional values behave as expected.
5. Export the imported deck as JSON and compare content and relationships;
   numeric IDs may change. Report any rejected fields or lost formatting.

Automated round trips exercise ExamSync's adapter, not OMC's running importer.
Compatibility was confirmed by user import testing, including the corrected flashcard back. The fixture is
synthetic, not an archive captured from a running OMC instance.

## References

The files under `docs/references/` were retrieved verbatim from the
`openmultiplechoice/openmultiplechoice` repository at tag `v0.32.0`:

- `resources/js/DeckExport.svelte` — field whitelist and schema version.
- `resources/js/DeckImport.svelte` — import relationship mapping and image handling.
- `app/Http/Controllers/ApiDeckQuestionController.php` — serialized HTML limits.

Upstream source: https://github.com/openmultiplechoice/openmultiplechoice/tree/v0.32.0
These are third-party reference material, not application code.

## Still pending in Phase 1

Full OMC re-export comparison remains pending. SQL schemas, stable fragment naming,
and a responsive phone/desktop layout sketch are now implemented; see storage-design.md. Later phases implement the UI, API,
persistence, capability access, collaboration and full backup/restore.

This adapter is not yet an untrusted-file HTTP endpoint: request size limits,
image byte verification and private media persistence must precede exposing import.

## First import feedback

The initial sample imported successfully except that its flashcard had an
explanation but no back. Corrected the synthetic fixture: a card's back belongs in
`answers[0].text`, not `comment`; `correct_answer_id` may remain null. This follows
`resources/js/SessionQuestionView.svelte` (card branch) and
`SessionCardAnswerView.svelte` at the pinned tag. The adapter needed no change.
The user confirmed the corrected sample works; the live compatibility checkpoint passed.
