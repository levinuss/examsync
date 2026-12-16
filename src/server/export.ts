import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { getSchema } from '@tiptap/core';
import { generateHTML } from '@tiptap/html/server';
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import { authoringExtensions } from '../editor/extensions.js';
import { fragmentName, STANDARD_ANSWER_COUNT } from '../domain/exam.js';
import {
  archiveFilename,
  exportArchive,
  sanitize,
  type MaterializedExam,
  type Version,
} from '../omc/archive.js';
import type { WorkbookStore } from '../storage/workbook.js';
import { encodeOmcImage, type PrivateMedia } from './media.js';
export class ExportError extends Error {}
export interface ExportQuestionNotice {
  label: string;
  reasons: string[];
}
export interface ExportExistingQuestion {
  url: string;
  omcQuestionId: number;
  labels: string[];
  notes: string[];
}
export interface ExportOptions {
  preview?: boolean;
  expected?: string;
  includeIncomplete?: boolean;
  isCreator?: boolean;
}
export async function prepareExport(
  store: WorkbookStore,
  id: string,
  hash: string,
  version?: Version,
  media?: PrivateMedia,
  options: ExportOptions = {},
) {
  const includeIncomplete = Boolean(options.includeIncomplete);
  const isCreator = options.isCreator ?? true;
  const snapshot = await store.exportSnapshot(id, hash);
  if (version && !snapshot.exam.versions.includes(version))
    throw new ExportError('Diese Klausurversion ist nicht vorhanden.');
  const stamp = createHash('sha256')
    .update(JSON.stringify([snapshot.exam.revision, version, includeIncomplete, isCreator]))
    .update(snapshot.state)
    .digest('hex');
  if (options.expected && options.expected !== stamp)
    throw new ExportError('Die Klausur wurde geändert. Bitte erneut prüfen.');
  const filename = archiveFilename(snapshot.exam.name).replace(
    '.omcarchive.json',
    (version && version !== 'unversioned' ? '-' + version : '') + '.omcarchive.json',
  );
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, snapshot.state);
    const extensions = authoringExtensions(),
      schema = getSchema(extensions),
      cache = new Map<string, string | null>();
    const text = (
      entity: 'exam' | 'question' | 'answer' | 'case',
      entityId: string,
      field: 'description' | 'text' | 'hint' | 'comment',
    ) => {
      const name = fragmentName(entity, entityId, field);
      if (cache.has(name)) return cache.get(name)!;
      if (!doc.share.has(name)) return null;
      const root = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(name), schema);
      const value = root.textContent.trim() ? sanitize(generateHTML(root.toJSON(), extensions)) : null;
      cache.set(name, value);
      return value;
    };
    const groupBy = <T extends Record<string, unknown>>(rows: T[], key: string) => {
      const map = new Map<string, T[]>();
      for (const row of rows) {
        const id = String(row[key]);
        const list = map.get(id);
        if (list) list.push(row);
        else map.set(id, [row]);
      }
      return map;
    };
    const answersByQuestion = groupBy(snapshot.answers, 'question_id');
    const imagesByQuestion = groupBy(snapshot.images, 'question_id');
    const placementsByQuestion = groupBy(snapshot.placements, 'question_id');
    const ordersByPlacement = groupBy(snapshot.orders, 'placement_id');
    const warnings: string[] = [];
    const includedIncomplete: ExportQuestionNotice[] = [];
    const excludedIncomplete: ExportQuestionNotice[] = [];
    const existingByUrl = new Map<
      string,
      { url: string; omcQuestionId: number; labels: Map<string, number>; notes: Set<string>; rank: number }
    >();
    const positionRank = (p: Record<string, unknown>) =>
      snapshot.exam.versions.indexOf(p.version as Version) * (snapshot.exam.questionCount + 1) +
      Number(p.question_number);
    const positionLabel = (p: Record<string, unknown>) =>
      p.version === 'unversioned' ? `Frage ${p.question_number}` : `${p.version}/${p.question_number}`;
    const scoped = version ?? (snapshot.exam.versions.length === 1 ? snapshot.exam.versions[0] : undefined);
    const captured = new Set<number>();
    const problems: ExportQuestionNotice[] = [];
    const summary = () => {
      const missing = scoped
        ? Array.from({ length: snapshot.exam.questionCount }, (_, i) => i + 1).filter((n) => !captured.has(n))
        : [];
      return {
        stamp,
        filename,
        problems,
        missing,
        excludedEmpty: scoped ? missing.length : excludedEmpty,
        count: questions.length,
        expectedCount: snapshot.exam.questionCount,
      };
    };
    let excludedEmpty = 0;
    const populatedVersions = new Set<Version>();
    const questions: MaterializedExam['questions'] = [];
    let embeddedBytes = 0;
    const rank = (id: string) => Math.min(...(placementsByQuestion.get(id) ?? []).map(positionRank));
    snapshot.questions.sort((a, b) => rank(String(a.id)) - rank(String(b.id)));
    for (const q of snapshot.questions) {
      const qid = String(q.id);
      const positions = placementsByQuestion.get(qid) ?? [];
      const inScope = version === undefined || positions.some((p) => p.version === version);
      if (
        q.existing_omc_url !== null &&
        q.existing_omc_url !== undefined &&
        q.existing_omc_id !== null &&
        q.existing_omc_id !== undefined
      ) {
        positions.forEach((p) => populatedVersions.add(p.version as Version));
        if (!inScope) continue;
        const scopedPositions =
          version === undefined ? positions : positions.filter((p) => p.version === version);
        const url = String(q.existing_omc_url);
        const omcQuestionId = Number(q.existing_omc_id);
        const note = typeof q.existing_omc_note === 'string' ? q.existing_omc_note.trim() : '';
        const existing = existingByUrl.get(url) ?? {
          url,
          omcQuestionId,
          labels: new Map<string, number>(),
          notes: new Set<string>(),
          rank: Infinity,
        };
        for (const p of scopedPositions) {
          if (p.version === scoped) captured.add(Number(p.question_number));
          const rank = positionRank(p);
          const posLabel = positionLabel(p);
          const prev = existing.labels.get(posLabel);
          if (prev === undefined || rank < prev) existing.labels.set(posLabel, rank);
          if (rank < existing.rank) existing.rank = rank;
        }
        if (note) existing.notes.add(note);
        existingByUrl.set(url, existing);
        continue;
      }
      const stem = text('question', qid, 'text'),
        hint = text('question', qid, 'hint'),
        comment = text('question', qid, 'comment');
      const allAnswers = (answersByQuestion.get(qid) ?? []).map((a) => ({
        id: String(a.id),
        text: text('answer', String(a.id), 'text'),
        hint: text('answer', String(a.id), 'hint'),
      }));
      const answers = allAnswers.filter(
        (a) => a.text !== null || a.hint !== null || a.id === q.correct_answer_id,
      );
      const sourceImages = imagesByQuestion.get(qid) ?? [];
      const expectsImage = Boolean(q.expects_image);
      if (!stem && !hint && !comment && !sourceImages.length && !expectsImage && !answers.length) {
        if (inScope) excludedEmpty++;
        continue;
      }
      positions.forEach((p) => populatedVersions.add(p.version as Version));
      if (!inScope) continue;
      for (const p of positions) if (p.version === scoped) captured.add(Number(p.question_number));
      const label = positions
        .filter((p) => !scoped || p.version === scoped)
        .map(positionLabel)
        .join(', ');
      const reasonsTooLong: string[] = [];
      function limit(name: string, value: string | null, max = 2000) {
        if (value && [...value].length > max) reasonsTooLong.push(name + ' über ' + max + ' Zeichen');
      }
      limit('Fragentext', stem, 6000);
      limit('Hinweis', hint);
      limit('Erklärung', comment);
      if (q.case_id) limit('Fallbeschreibung', text('case', String(q.case_id), 'text'), 4000);
      const localOrder = ordersByPlacement.get(String(positions.find((p) => p.version === scoped)?.id));
      allAnswers.forEach((a, i) => {
        const letter = String.fromCharCode(
          65 + (localOrder ? localOrder.findIndex((r) => r.answer_id === a.id) : i),
        );
        limit('Antwort ' + letter, a.text);
        limit('Antworthinweis ' + letter, a.hint);
      });

      const correctIndex = allAnswers.findIndex((a) => a.id === q.correct_answer_id);
      const hasValidCorrect = correctIndex >= 0 && Boolean(allAnswers[correctIndex]?.text);
      const filledAnswers = allAnswers.filter((a) => Boolean(a.text)).length;
      const missingExpectedImage = expectsImage && sourceImages.length === 0;
      const missingRequired: string[] = [];
      if (!stem) missingRequired.push('Fragentext fehlt');
      if (missingExpectedImage && !isCreator) missingRequired.push('Bild fehlt noch');
      const missingOptional: string[] = [];
      if (q.case_id && !text('case', String(q.case_id), 'text'))
        missingOptional.push('Fallbeschreibung ist leer');
      if (!hasValidCorrect) missingOptional.push('keine richtige Antwort ausgewählt');
      if (filledAnswers < STANDARD_ANSWER_COUNT)
        missingOptional.push(
          filledAnswers === 0
            ? 'keine Antwortmöglichkeiten eingetragen'
            : `nur ${filledAnswers} von ${STANDARD_ANSWER_COUNT} Antworten ausgefüllt`,
        );
      else if (answers.some((a) => !a.text)) missingOptional.push('eine markierte Antwort hat keinen Text');
      if (missingExpectedImage && isCreator) missingOptional.push('Bild fehlt noch');
      const reasons = [...missingRequired, ...missingOptional];
      if ((missingRequired.length > 0 && !includeIncomplete) || (missingExpectedImage && !isCreator)) {
        excludedIncomplete.push({ label, reasons });
        continue;
      }
      if (reasonsTooLong.length) problems.push({ label, reasons: reasonsTooLong });
      const images: MaterializedExam['questions'][number]['images'] = [];
      if (!options.preview)
        for (const image of sourceImages) {
          if (!media) throw new ExportError('Der Bildspeicher ist nicht verfügbar.');
          const { bytes, mimeType } = await encodeOmcImage(
            await media.read(String(image.storage_key)),
            String(image.mime_type),
          );
          embeddedBytes += bytes.length;
          if (embeddedBytes > 64 * 1024 * 1024)
            throw new ExportError(
              'Die Bilder überschreiten zusammen 64 MB. Bitte eine einzelne Version exportieren.',
            );
          images.push({
            id: String(image.id),
            base64: `data:${mimeType};base64,${bytes.toString('base64')}`,
          });
        }
      if (reasons.length > 0) {
        includedIncomplete.push({ label, reasons });
        warnings.push(`${label}: ${reasons.join(', ')}.`);
      }
      questions.push({
        id: qid,
        type: 'mc',
        text: stem,
        hint,
        comment,
        case_id: q.case_id as string | null,
        correct_answer_id: q.correct_answer_id as string | null,
        needs_review: Boolean(q.needs_review),
        is_invalid: Boolean(q.is_invalid),
        answers,
        images,
      });
    }
    const existingQuestions: ExportExistingQuestion[] = [...existingByUrl.values()]
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => ({
        url: entry.url,
        omcQuestionId: entry.omcQuestionId,
        labels: [...entry.labels.entries()].sort((a, b) => a[1] - b[1]).map(([posLabel]) => posLabel),
        notes: [...entry.notes],
      }));
    if (options.preview)
      return {
        ...summary(),
        archive: null,
        warnings,
        includedIncomplete,
        excludedIncomplete,
        existingQuestions,
      };
    if (!questions.length && !excludedIncomplete.length && !existingQuestions.length)
      throw new ExportError(
        'Es sind noch keine Fragen mit Inhalt vorhanden. Leere Fragen werden nicht exportiert.',
      );
    if (!questions.length) {
      return {
        archive: null,
        ...summary(),
        warnings,
        includedIncomplete,
        excludedIncomplete,
        existingQuestions,
      };
    }
    const keptQuestions = new Map(questions.map((q) => [q.id, q]));
    const placements = snapshot.placements
      .filter((p) => keptQuestions.has(String(p.question_id)))
      .map((p) => {
        const keptAnswers = new Set(keptQuestions.get(String(p.question_id))!.answers.map((a) => a.id));
        const order = (ordersByPlacement.get(String(p.id)) ?? []).map((o) => String(o.answer_id));
        return {
          version: p.version as Version,
          number: Number(p.question_number),
          questionId: String(p.question_id),
          ...(order.length ? { answerOrder: order.filter((a) => keptAnswers.has(a)) } : {}),
        };
      });
    // Stable workbook order for the combined archive, never UUID order.
    const rankByQuestion = new Map<string, number>();
    for (const p of placements) {
      const value = snapshot.exam.versions.indexOf(p.version) * (snapshot.exam.questionCount + 1) + p.number;
      const existing = rankByQuestion.get(p.questionId);
      if (existing === undefined || value < existing) rankByQuestion.set(p.questionId, value);
    }
    questions.sort((a, b) => (rankByQuestion.get(a.id) ?? Infinity) - (rankByQuestion.get(b.id) ?? Infinity));
    const caseIds = new Set(questions.map((q) => q.case_id).filter(Boolean));
    const represented = snapshot.exam.versions.filter((v) => v !== 'unversioned' && populatedVersions.has(v));
    const originalDescription = text('exam', id, 'description');
    const description = represented.length
      ? [
          originalDescription,
          `<p>Klausurversionen mit erfassten Fragen: ${represented.length} (${represented.join(', ')}).</p>`,
          version && `<p>Exportierte Klausurversion: ${version}.</p>`,
        ]
          .filter(Boolean)
          .join('')
      : originalDescription;
    const model: MaterializedExam = {
      id,
      name: snapshot.exam.name,
      exam_at: snapshot.exam.examAt,
      description,
      questions,
      placements,
      cases: snapshot.cases
        .filter((c) => caseIds.has(String(c.id)))
        .map((c) => ({ id: String(c.id), text: text('case', String(c.id), 'text') })),
    };
    return {
      archive: exportArchive(model, version),
      ...summary(),
      warnings,
      includedIncomplete,
      excludedIncomplete,
      existingQuestions,
    };
  } finally {
    doc.destroy();
  }
}
