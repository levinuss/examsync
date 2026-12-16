# Review checkpoint

Current private review URL: http://100.64.0.3:3100/ (reachable from the server's
Tailscale network). Refresh existing tabs to load the latest build.

## Suggested review path

1. Create a short exam without versions. Keep/share its single editing link.
2. Open question 1, write a question and two answers, and mark one correct.
3. Wait for “Gespeichert”, then reload. Check wording, formatting and selection.
4. Open the same link in another browser context. Edit together, then undo a local
   edit. Check the active text cursor stays stable when answers change remotely.
5. Add an optional hint, explanation and Antworthinweis. Check the guidance helps
   distinguish those fields and that the controls are discoverable.
6. Check the coverage states and filters. “Vollständig” means the content fields
   are filled; it is not an assertion that the selected solution is correct.
7. Upload/paste an image and assign the same case to two questions. Check the case
   text changes in both places, then detach one question without losing the case.
8. Prepare an OMC export. Download the .omcarchive.json file and import it into OMC.
9. Repeat with versions A/B and on a phone, including the question drawer, long text,
   keyboard opening/closing, and briefly interrupted connectivity.

10. Link an empty position to another version, then compare two filled positions
    with the same stem. Choose which question to keep and open the earlier version for reference. Check
    the correct answer in both version exports and the combined export.
    Undo the link on the replaced position and verify its original content returns.

## Verified automatically

- Fresh SQLite schema, capability access/isolation, atomic question allocation and
  scalar revision conflicts; exam DELETE requests cannot remove an exam.
- Real WebSocket text merging, SQL save acknowledgement for inserts/deletes,
  persistence failure/retry, rejected credentials/generations and reconnect.
- IndexedDB recovery, local undo, repeat editor mounts and progress states.
- React StrictMode app flow through creation, editing, saving, reopening and the
  actual archive download; editor identity and focus survive metadata refresh.
- Archive reference validation, supported formatting and sanitization.

These are DOM and integration checks, not a substitute for visual/phone review.
The workflow suite also runs on PostgreSQL 17. The local capacity simulation does not cover browser rendering or mobile networks.

## Scope and remaining work

MC authoring only. No flashcard authoring, answer-reordering UI, archive import or
per-question backup download is planned. Automatic local draft recovery remains.
Empty questions never appear in an export; meaningful partial questions can still be
included with warnings. Versioned exams offer either all versions combined or one
version in question-number order; unversioned exams do not show a redundant choice.

Test snapshot restore and link replacement with two browsers. Independent disaster recovery backups and retained-media cleanup remain operational work. Images and shared-case export need manual
OMC verification, along with real-phone upload and keyboard checks.
