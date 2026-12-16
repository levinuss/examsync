import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { fragmentName } from '../domain/exam.js';
import { fieldText } from '../domain/question-text.js';
import type { Connection } from './database.js';
import { readExistingOmc, type Position } from './workbook.js';

async function readPosition(c: Connection, examId: string, position: Position) {
  const row = (await c.query(
    'SELECT p.id, q.id AS question_id, q.revision, q.correct_answer_id, q.case_id, q.existing_omc_url, q.existing_omc_id, q.existing_omc_note, k.name AS case_name FROM placements p JOIN questions q ON q.id = p.question_id LEFT JOIN cases k ON k.id = q.case_id WHERE p.exam_id = ? AND p.version = ? AND p.question_number = ?',
    [examId, position.version, position.number]))[0];
  if (!row) return null;
  return readQuestion(c, row);
}

async function readQuestion(c: Connection, row: Record<string, unknown>, previousOrder?: string[]) {
  const answers = await c.query(
    'SELECT a.id FROM answers a LEFT JOIN placement_answers pa ON pa.placement_id = ? AND pa.answer_id = a.id WHERE a.question_id = ? ORDER BY COALESCE(pa.position, a.canonical_order)',
    [row.id, row.question_id]);
  const images = await c.query('SELECT id FROM images WHERE question_id = ? ORDER BY position, id', [row.question_id]);
  const orderedAnswers = previousOrder?.length ? previousOrder.map(id => ({id})) : answers;
  return { row, answers: orderedAnswers, imageIds: images.map(image => String(image.id)) };
}

function describe(entry: Awaited<ReturnType<typeof readQuestion>>, doc: Y.Doc) {
  const fields: string[] = [];
  function text(entity: 'question'|'answer'|'case', id: string, field: 'text'|'hint'|'comment') {
    const name = fragmentName(entity, id, field);
    fields.push(doc.share.has(name) ? doc.getXmlFragment(name).toString() : '');
    return fieldText(doc, name);
  }
  const questionId = String(entry.row.question_id);
  const question = {
    questionId, stem: text('question',questionId,'text'), hint: text('question',questionId,'hint'),
    explanation: text('question',questionId,'comment'),
    caseText: entry.row.case_id ? text('case',String(entry.row.case_id),'text') : '',
    caseName: entry.row.case_name as string | null,
    existingOmc: readExistingOmc(entry.row),
    imageIds: entry.imageIds,
    answers: entry.answers.map(({id}) => ({
      id: String(id), text: text('answer',String(id),'text'), hint: text('answer',String(id),'hint'),
      correct: id === entry.row.correct_answer_id,
    })),
  };
  return {question, fields};
}

export async function readOriginalQuestion(c: Connection, examId: string, position: Position) {
  const row = (await c.query(
    'SELECT q.id AS question_id, q.correct_answer_id, q.case_id, q.existing_omc_url, q.existing_omc_id, q.existing_omc_note, k.name AS case_name, p.previous_answer_order FROM placements p JOIN questions q ON q.id = p.previous_question_id AND q.exam_id = p.exam_id LEFT JOIN cases k ON k.id = q.case_id WHERE p.exam_id = ? AND p.version = ? AND p.question_number = ?',
    [examId, position.version, position.number]))[0];
  if (!row) return null;
  const entry = await readQuestion(c, {...row, id: null}, JSON.parse(String(row.previous_answer_order)));
  const doc = await readLinkDocument(c, examId);
  try { return describe(entry, doc).question; }
  finally { doc.destroy(); }
}

// The exam lock (confirmation) or repeatable-read transaction (preview) keeps
// these rows consistent. Text is checked again against the live doc before commit.
export async function readLinkComparison(c: Connection, examId: string, position: Position, source: Position) {
  const positions = [position, source];
  const rows = [await readPosition(c, examId, position), await readPosition(c, examId, source)];
  return (doc: Y.Doc) => {
    const signatures: string[] = [];
    const questions = rows.map((entry, i) => {
      const described = entry ? describe(entry, doc) : null;
      signatures.push(JSON.stringify([positions[i]!.version,positions[i]!.number,entry,described?.fields ?? []]));
      return described?.question;
    });
    // Either question may be selected as the one to keep.
    const fingerprint = createHash('sha256').update(JSON.stringify(signatures.sort())).digest('hex');
    return { current: questions[0] ?? null, candidate: questions[1] ?? null, fingerprint };
  };
}

export async function readLinkDocument(c: Connection, examId: string) {
  const doc = new Y.Doc();
  const row = (await c.query('SELECT state FROM documents WHERE exam_id = ?', [examId]))[0]!;
  Y.applyUpdate(doc, new Uint8Array(row.state as Uint8Array));
  return doc;
}
