import { readLinkComparison, readLinkDocument, readOriginalQuestion } from './link-comparison.js';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { STANDARD_ANSWER_COUNT, createExamSchema, updateExamSchema, validatePosition, type CreateExam, type UpdateExam } from '../domain/exam.js';
import type { Version } from '../omc/archive.js';
import type { Connection, DatabaseHandle } from './database.js';

export interface ExamRecord extends CreateExam {
  id: string; revision: number; createdAt: string;
}

export class MissingExam extends Error {}
export class InvalidPosition extends Error {}
export class LinkConflict extends Error {}
export type Position = { version: Version; number: number };


async function lockExam(c: Connection, dialect: DatabaseHandle['dialect'], id: string) {
  if (dialect === 'postgres') await c.query('SELECT id FROM exams WHERE id = ? FOR UPDATE', [id]);
}
export interface CaseRecord {id:string;name:string}
export interface ImageRecord {id:string;mimeType:string;sizeBytes:number}
export interface QuestionRecord {
  id: string; type: 'mc'; correctAnswerId: string | null; revision: number;
  answers: { id: string; order: number }[];
  caseId?:string|null; images?:ImageRecord[]; expectsImage?:boolean;
}
export interface PlacementRecord extends Position { questionId: string; answerOrder?: string[]; canUndoLink?: boolean; hasOriginalQuestion?: boolean }
async function readExam(c: Connection, examId: string): Promise<ExamRecord> {
  const r = (await c.query('SELECT id, name, exam_at, question_count, has_cases, revision, created_at FROM exams WHERE id = ? AND deleted_at IS NULL', [examId]))[0];
  if (!r) throw new MissingExam();
  const versions = await c.query('SELECT version FROM exam_versions WHERE exam_id = ? ORDER BY version', [examId]);
  return { id: String(r.id), name: String(r.name), examAt: r.exam_at as string | null,
    questionCount: Number(r.question_count), hasCases: Boolean(r.has_cases), revision: Number(r.revision), createdAt: String(r.created_at),
    versions: versions.map(v => v.version as Version) };
}
export class WorkbookStore {
  constructor(readonly db: DatabaseHandle) {}
  async create(input: CreateExam, editHash: string): Promise<ExamRecord> {
    const parsed = createExamSchema.parse(input);
    return this.db.transaction(async c => {
      const id = randomUUID(), now = new Date().toISOString();
      await c.query('INSERT INTO exams (id, name, exam_at, question_count, has_cases, edit_token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, parsed.name, parsed.examAt, parsed.questionCount, this.db.dialect === 'sqlite' ? Number(parsed.hasCases) : parsed.hasCases, editHash, now]);
      for (const version of parsed.versions) await c.query('INSERT INTO exam_versions (exam_id, version) VALUES (?, ?)', [id, version]);
      const doc = new Y.Doc();
      const state = Buffer.from(Y.encodeStateAsUpdate(doc)); doc.destroy();
      await c.query('INSERT INTO documents (exam_id, generation, state, persisted_revision, updated_at) VALUES (?, ?, ?, 0, ?)', [id, randomUUID(), state, now]);
      return readExam(c, id);
    });
  }
  async updateExam(id: string, hash: string, input: UpdateExam) {
    const parsed = updateExamSchema.parse(input);
    return this.authorized(id, hash, async (c, exam) => {
      await lockExam(c, this.db.dialect, id);
      const current = await readExam(c, id);
      if (current.revision !== parsed.revision) return { status: 'conflict' as const, current };
      if (parsed.questionCount < current.questionCount) {
        const row = (await c.query('SELECT MAX(question_number) AS max_num FROM placements WHERE exam_id = ?', [id]))[0];
        const maxNum = row?.max_num === null || row?.max_num === undefined ? 0 : Number(row.max_num);
        if (maxNum > parsed.questionCount) {
          throw new InvalidPosition(`Die Fragenanzahl kann nicht unter Frage ${maxNum} verringert werden, da dort bereits Inhalte liegen.`);
        }
      }
      if (!parsed.hasCases && current.hasCases) {
        const existingCases = await c.query('SELECT id FROM cases WHERE exam_id = ? LIMIT 1', [id]);
        if (existingCases.length) {
          throw new InvalidPosition('Fallbeschreibungen können nicht deaktiviert werden, solange bereits Fälle angelegt sind.');
        }
      }
      await c.query(
        'UPDATE exams SET name = ?, exam_at = ?, question_count = ?, has_cases = ?, revision = revision + 1 WHERE id = ?',
        [parsed.name, parsed.examAt, parsed.questionCount, this.db.dialect === 'sqlite' ? Number(parsed.hasCases) : parsed.hasCases, id],
      );
      return { status: 'updated' as const, value: await readExam(c, id) };
    });
  }
  // Authorization and reads/mutations share one transaction. Tokens never reach returned records.
  private async authorized<T>(id: string, hash: string, work: (c: Connection, exam: ExamRecord) => Promise<T>, consistentRead = false): Promise<T> {
    return this.db.transaction(async c => {
      if (consistentRead && this.db.dialect === 'postgres') await c.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const rows = await c.query(`SELECT id FROM exams WHERE id = ? AND edit_token_hash = ? AND deleted_at IS NULL`, [id, hash]);
      if (!rows.length) throw new MissingExam();
      return work(c, await readExam(c, id));
    });
  }
  async previewName(id: string): Promise<string | null> {
    return this.db.transaction(async c => {
      const row = (await c.query('SELECT name FROM exams WHERE id = ? AND deleted_at IS NULL', [id]))[0];
      return row ? String(row.name) : null;
    });
  }
  async get(id: string, hash: string) {
    return this.authorized(id, hash, async (c, exam) => {
      const rows = await c.query('SELECT * FROM placements WHERE exam_id = ? ORDER BY version, question_number', [id]);
      const orders = await c.query('SELECT pa.placement_id, pa.answer_id FROM placement_answers pa JOIN placements p ON p.id = pa.placement_id WHERE p.exam_id = ? ORDER BY pa.position', [id]);
      const ordersByPlacement = new Map<string, string[]>();
      for (const order of orders) {
        const key = String(order.placement_id);
        const list = ordersByPlacement.get(key);
        if (list) list.push(String(order.answer_id));
        else ordersByPlacement.set(key, [String(order.answer_id)]);
      }
      const questionIds = new Set(rows.map(p => p.question_id));
      return {
        exam,
        generation: String((await c.query('SELECT generation FROM documents WHERE exam_id = ?', [id]))[0]!.generation),
        questions: (await this.questions(c, id)).filter(q => questionIds.has(q.id)),
        cases: (await c.query('SELECT id, name FROM cases WHERE exam_id = ? ORDER BY id', [id])).map(r => ({id:String(r.id),name:String(r.name)})),
        placements: rows.map((p): PlacementRecord => {
          const order = ordersByPlacement.get(String(p.id)) ?? [];
          return { version: p.version as Version, number: Number(p.question_number), questionId: String(p.question_id),
            ...(order.length ? {answerOrder: order} : {}), ...(p.previous_answer_order !== null ? {canUndoLink: true} : {}),
            ...(p.previous_question_id !== null ? {hasOriginalQuestion: true} : {}) };
        }),
      };
    }, true);
  }

  async previewLink(id: string, hash: string, position: Position, source: Position) {
    return this.authorized(id, hash, async (c, exam) => {
      try {
        validatePosition(exam, position.version, position.number);
        validatePosition(exam, source.version, source.number);
      } catch { throw new InvalidPosition('Diese Fragenposition gehört nicht zur Klausur.'); }
      if (position.version === source.version) throw new InvalidPosition('Wähle eine Frage aus einer anderen Version.');
      const compare = await readLinkComparison(c, id, position, source);
      const doc = await readLinkDocument(c, id);
      try {
        const result = compare(doc);
        if (!result.candidate) throw new LinkConflict('Die ausgewählte Frage ist nicht mehr verfügbar.');
        return {...result, candidate: result.candidate};
      } finally { doc.destroy(); }
    }, true);
  }

  async originalLinkedQuestion(id: string, hash: string, position: Position) {
    return this.authorized(id, hash, async c => {
      const question = await readOriginalQuestion(c, id, position);
      if (!question) throw new LinkConflict('An dieser Position ist keine frühere Frage verfügbar.');
      return question;
    }, true);
  }

  async linkPosition(id: string, hash: string, position: Position, source: Position, answerOrder: string[] | undefined,
    fingerprint: string, liveDocument: () => Y.Doc | undefined) {
    return this.authorized(id, hash, async (c, exam) => {
      try {
        validatePosition(exam, position.version, position.number);
        validatePosition(exam, source.version, source.number);
      } catch { throw new InvalidPosition('Diese Fragenposition gehört nicht zur Klausur.'); }
      if (position.version === source.version) throw new InvalidPosition('Wähle eine Frage aus einer anderen Version.');
      await lockExam(c, this.db.dialect, id);
      const target = (await c.query('SELECT * FROM placements WHERE exam_id = ? AND version = ? AND question_number = ?', [id, position.version, position.number]))[0];
      const original = (await c.query('SELECT * FROM placements WHERE exam_id = ? AND version = ? AND question_number = ?', [id, source.version, source.number]))[0];
      if (!original) throw new LinkConflict('Die ausgewählte Frage ist nicht mehr verfügbar.');
      const questionId = String(original.question_id);
      const sameVersion = await c.query('SELECT id FROM placements WHERE exam_id = ? AND version = ? AND question_id = ?', [id, position.version, questionId]);
      if (sameVersion.length) throw new LinkConflict('Diese Frage ist in dieser Version schon verknüpft.');
      if (answerOrder) {
        const answers = await c.query('SELECT id FROM answers WHERE question_id = ?', [questionId]);
        const answerIds = new Set(answers.map(a => a.id));
        if (answerOrder.length !== answerIds.size || new Set(answerOrder).size !== answerIds.size ||
          answerOrder.some(answer => !answerIds.has(answer))) {
          throw new LinkConflict('Die Antwortmöglichkeiten haben sich geändert. Bitte erneut vergleichen.');
        }
      }
      if (target) {
        const aliases = await c.query('SELECT id FROM placements WHERE exam_id = ? AND question_id = ?', [id, target.question_id]);
        if (target.previous_answer_order !== null || aliases.length !== 1) {
          throw new LinkConflict('Löse zuerst die bestehende Verknüpfung dieser Position.');
        }
      }
      const previousOrder = target ? await c.query('SELECT answer_id FROM placement_answers WHERE placement_id = ? ORDER BY position', [target.id]) : [];
      const compare = await readLinkComparison(c, id, position, source);
      const persisted = liveDocument() ? undefined : await readLinkDocument(c, id);
      const checkFingerprint = () => {
        const doc = liveDocument() ?? persisted;
        if (!doc || fingerprint !== compare(doc).fingerprint) {
          throw new LinkConflict('Eine der verglichenen Fragen wurde inzwischen bearbeitet. Bitte erneut vergleichen.');
        }
      };
      try {
        checkFingerprint();
        const placementId = target ? String(target.id) : randomUUID();
        const savedOrder = JSON.stringify(previousOrder.map(row => row.answer_id));
        if (target) {
          await c.query('DELETE FROM placement_answers WHERE placement_id = ?', [placementId]);
          await c.query('UPDATE placements SET question_id = ?, previous_question_id = ?, previous_answer_order = ? WHERE id = ?',
            [questionId, target.question_id, savedOrder, placementId]);
        } else {
          await c.query('INSERT INTO placements (id, exam_id, version, question_number, question_id, previous_answer_order) VALUES (?, ?, ?, ?, ?, ?)',
            [placementId, id, position.version, position.number, questionId, savedOrder]);
        }
        if (answerOrder) await this.writePlacementOrder(c, placementId, questionId, answerOrder);
        await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?', [id]);
        checkFingerprint();
        return { questionId };
      } finally { persisted?.destroy(); }
    });
  }

  async undoLink(id: string, hash: string, position: Position, expectedQuestionId: string) {
    return this.authorized(id, hash, async c => {
      await lockExam(c, this.db.dialect, id);
      const row = (await c.query('SELECT * FROM placements WHERE exam_id = ? AND version = ? AND question_number = ?', [id, position.version, position.number]))[0];
      if (!row || row.previous_answer_order === null || row.question_id !== expectedQuestionId) {
        throw new LinkConflict('Diese Verknüpfung hat sich inzwischen geändert.');
      }
      const remaining = await c.query('SELECT id FROM placements WHERE exam_id = ? AND question_id = ? AND id <> ?', [id, row.question_id, row.id]);
      if (!remaining.length) throw new LinkConflict('Diese Position ist die letzte Zuordnung der gemeinsamen Frage.');
      await c.query('DELETE FROM placement_answers WHERE placement_id = ?', [row.id]);
      if (row.previous_question_id === null) {
        await c.query('DELETE FROM placements WHERE id = ?', [row.id]);
      } else {
        await c.query('UPDATE placements SET question_id = ?, previous_question_id = NULL, previous_answer_order = NULL WHERE id = ?',
          [row.previous_question_id, row.id]);
        await this.writePlacementOrder(c, String(row.id), String(row.previous_question_id), JSON.parse(String(row.previous_answer_order)));
      }
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?', [id]);
    });
  }

  private async writePlacementOrder(c: Connection, placementId: string, questionId: string, answerOrder: string[]) {
    for (const [index, answerId] of answerOrder.entries()) {
      await c.query('INSERT INTO placement_answers (placement_id, question_id, answer_id, position) VALUES (?, ?, ?, ?)',
        [placementId, questionId, answerId, index]);
    }
  }

  async openPosition(id: string, hash: string, version: Version, number: number) {
    return this.authorized(id, hash, async (c, exam) => {
      try { validatePosition(exam, version, number); } catch { throw new InvalidPosition(); }
      // Per-exam transaction lock gives identical allocation behavior in both engines.
      // SQLite already holds BEGIN IMMEDIATE's writer lock.
      await lockExam(c, this.db.dialect, id);
      const existing = (await c.query('SELECT question_id FROM placements WHERE exam_id = ? AND version = ? AND question_number = ?', [id, version, number]))[0];
      if (existing) return { questionId: String(existing.question_id), created: false };
      const questionId = randomUUID();
      await c.query('INSERT INTO questions (id, exam_id) VALUES (?, ?)', [questionId, id]);
      for (let i = 0; i < STANDARD_ANSWER_COUNT; i++) await c.query('INSERT INTO answers (id, question_id, canonical_order) VALUES (?, ?, ?)', [randomUUID(), questionId, i]);
      await c.query('INSERT INTO placements (id, exam_id, version, question_number, question_id) VALUES (?, ?, ?, ?, ?)', [randomUUID(), id, version, number, questionId]);
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?', [id]);
      return { questionId, created: true };
    });
  }
  private async questions(c: Connection, examId: string, onlyQuestionId?: string): Promise<QuestionRecord[]> {
    const rows = onlyQuestionId
      ? await c.query('SELECT id, type, correct_answer_id, case_id, expects_image, revision FROM questions WHERE exam_id = ? AND id = ? AND deleted_at IS NULL', [examId, onlyQuestionId])
      : await c.query('SELECT id, type, correct_answer_id, case_id, expects_image, revision FROM questions WHERE exam_id = ? AND deleted_at IS NULL ORDER BY id', [examId]);
    const answers = onlyQuestionId
      ? await c.query('SELECT id, question_id, canonical_order FROM answers WHERE question_id = ? ORDER BY canonical_order', [onlyQuestionId])
      : await c.query('SELECT a.id, a.question_id, a.canonical_order FROM answers a JOIN questions q ON a.question_id = q.id WHERE q.exam_id = ? ORDER BY a.canonical_order', [examId]);
    const images = onlyQuestionId
      ? await c.query('SELECT id, question_id, mime_type, size_bytes FROM images WHERE question_id = ? ORDER BY position, id', [onlyQuestionId])
      : await c.query('SELECT i.id, i.question_id, i.mime_type, i.size_bytes FROM images i JOIN questions q ON q.id = i.question_id WHERE q.exam_id = ? ORDER BY i.position, i.id', [examId]);
    const answersByQuestion = new Map<string, { id: string; order: number }[]>();
    for (const a of answers) {
      const qid = String(a.question_id);
      const list = answersByQuestion.get(qid);
      const entry = { id: String(a.id), order: Number(a.canonical_order) };
      if (list) list.push(entry);
      else answersByQuestion.set(qid, [entry]);
    }
    const imagesByQuestion = new Map<string, ImageRecord[]>();
    for (const i of images) {
      const qid = String(i.question_id);
      const list = imagesByQuestion.get(qid);
      const entry = { id: String(i.id), mimeType: String(i.mime_type), sizeBytes: Number(i.size_bytes) };
      if (list) list.push(entry);
      else imagesByQuestion.set(qid, [entry]);
    }
    return rows.map(q => {
      const qid = String(q.id);
      return {
        id: qid, type: q.type as 'mc', correctAnswerId: q.correct_answer_id as string | null,
        revision: Number(q.revision), caseId: q.case_id as string | null,
        expectsImage: Boolean(q.expects_image),
        images: imagesByQuestion.get(qid) ?? [],
        answers: answersByQuestion.get(qid) ?? [],
      };
    });
  }
  async authorizeDocument(id: string, hash: string, generation: string) {
    return this.authorized(id, hash, async c => {
      const r = (await c.query('SELECT generation FROM documents WHERE exam_id = ?', [id]))[0];
      if (!r || r.generation !== generation) throw new MissingExam();
    });
  }
  async loadDocument(id: string, generation: string): Promise<Uint8Array> {
    return this.db.transaction(async c => {
      const row = (await c.query('SELECT state FROM documents WHERE exam_id = ? AND generation = ?', [id, generation]))[0];
      if (!row) throw new MissingExam();
      return new Uint8Array(row.state as Uint8Array);
    });
  }
  async saveDocument(id: string, generation: string, state: Uint8Array): Promise<number> {
    return this.db.transaction(async c => {
      const rows = await c.query('UPDATE documents SET state = ?, persisted_revision = persisted_revision + 1, updated_at = ? WHERE exam_id = ? AND generation = ? RETURNING persisted_revision', [Buffer.from(state), new Date().toISOString(), id, generation]);
      if (!rows[0]) throw new MissingExam();
      return Number(rows[0].persisted_revision);
    });
  }
  async changeAnswers(id: string, hash: string, questionId: string, expectedRevision: number,
    operation: {kind:'correct'; answerId:string|null} | {kind:'add'} | {kind:'remove'; answerId:string}) {
    return this.authorized(id, hash, async c => {
      await lockExam(c, this.db.dialect, id);
      if (this.db.dialect === 'postgres') await c.query('SELECT id FROM questions WHERE id = ? AND exam_id = ? FOR UPDATE', [questionId, id]);
      const current = (await this.questions(c, id, questionId))[0];
      if (!current || !(await c.query('SELECT id FROM placements WHERE question_id = ?', [questionId])).length) throw new MissingExam();
      if (current.revision !== expectedRevision) return {status:'conflict' as const, current};
      if (operation.kind !== 'add' && operation.answerId !== null && !current.answers.some(a => a.id === operation.answerId)) throw new InvalidPosition();
      if (operation.kind === 'correct') {
        await c.query('UPDATE questions SET correct_answer_id = ?, revision = revision + 1 WHERE id = ?', [operation.answerId, questionId]);
      } else if (operation.kind === 'add') {
        if (current.answers.length >= 20) throw new InvalidPosition();
        const answerId=randomUUID();
        await c.query('INSERT INTO answers (id, question_id, canonical_order) VALUES (?, ?, ?)', [answerId, questionId, Math.max(-1,...current.answers.map(a => a.order))+1]);
        const orders=await c.query('SELECT placement_id, MAX(position) AS last FROM placement_answers WHERE question_id = ? GROUP BY placement_id',[questionId]);
        for(const order of orders) await c.query('INSERT INTO placement_answers (placement_id, question_id, answer_id, position) VALUES (?, ?, ?, ?)',[order.placement_id,questionId,answerId,Number(order.last)+1]);
        await c.query('UPDATE questions SET revision = revision + 1 WHERE id = ?', [questionId]);
      } else {
        if (current.answers.length <= 1) throw new InvalidPosition('Mindestens eine Antwortmöglichkeit muss erhalten bleiben.');
        if (current.correctAnswerId === operation.answerId) await c.query('UPDATE questions SET correct_answer_id = NULL WHERE id = ?', [questionId]);
        await c.query('DELETE FROM placement_answers WHERE answer_id = ?', [operation.answerId]);
        await c.query('DELETE FROM answers WHERE id = ? AND question_id = ?', [operation.answerId, questionId]);
        // Retain the removed answer's Yjs fragments for future recovery.
        await c.query('UPDATE questions SET revision = revision + 1 WHERE id = ?', [questionId]);
      }
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?', [id]);
      return {status:'updated' as const, value:(await this.questions(c, id, questionId))[0]!};
    });
  }

  async exportSnapshot(id:string,hash:string) {
    // PostgreSQL needs repeatable-read before the first query; SQLite's
    // BEGIN IMMEDIATE already provides a consistent structure + binary snapshot.
    return this.db.transaction(async c=>{
      if(this.db.dialect==='postgres') await c.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const access=(await c.query('SELECT id FROM exams WHERE id = ? AND edit_token_hash = ? AND deleted_at IS NULL',[id,hash]))[0];
      if(!access)throw new MissingExam();
      return {exam:await readExam(c,id),
        questions:await c.query('SELECT q.* FROM questions q WHERE q.exam_id = ? AND q.deleted_at IS NULL AND EXISTS (SELECT 1 FROM placements p WHERE p.question_id = q.id) ORDER BY q.id',[id]),
        answers:await c.query('SELECT a.* FROM answers a JOIN questions q ON a.question_id = q.id WHERE q.exam_id = ? ORDER BY a.canonical_order',[id]),
        cases:await c.query('SELECT * FROM cases WHERE exam_id = ? ORDER BY id',[id]),
        images:await c.query('SELECT i.* FROM images i JOIN questions q ON i.question_id = q.id WHERE q.exam_id = ?',[id]),
        placements:await c.query('SELECT * FROM placements WHERE exam_id = ? ORDER BY version, question_number',[id]),
        orders:await c.query('SELECT pa.* FROM placement_answers pa JOIN placements p ON p.id = pa.placement_id WHERE p.exam_id = ? ORDER BY pa.position',[id]),
        state:(await c.query('SELECT state FROM documents WHERE exam_id = ?',[id]))[0]!.state as Uint8Array,
      };
    });
  }

  async addImage(id:string,hash:string,questionId:string,image:{storageKey:string;mimeType:string;sizeBytes:number}) {
    return this.authorized(id,hash,async c=>{
      await lockExam(c, this.db.dialect, id);
      const rows=await c.query(`SELECT id FROM questions WHERE id = ? AND exam_id = ? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM placements WHERE question_id = questions.id)${this.db.dialect==='postgres'?' FOR UPDATE':''}`,[questionId,id]);
      if(!rows.length)throw new MissingExam();
      const existing=await c.query('SELECT position FROM images WHERE question_id = ?',[questionId]);
      if(existing.length>=8)throw new InvalidPosition('Pro Frage sind höchstens acht Bilder möglich.');
      const imageId=randomUUID();
      await c.query('INSERT INTO images (id,question_id,storage_key,mime_type,size_bytes,position) VALUES (?, ?, ?, ?, ?, ?)',[imageId,questionId,image.storageKey,image.mimeType,image.sizeBytes,Math.max(-1,...existing.map(i=>Number(i.position)))+1]);
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?',[id]);
      return {id:imageId,mimeType:image.mimeType,sizeBytes:image.sizeBytes};
    });
  }
  async image(id:string,hash:string,imageId:string) {
    return this.authorized(id,hash,async c=>{
      const row=(await c.query('SELECT i.storage_key, i.mime_type FROM images i JOIN questions q ON q.id = i.question_id WHERE i.id = ? AND q.exam_id = ? AND q.deleted_at IS NULL',[imageId,id]))[0];
      if(!row)throw new MissingExam();return {storageKey:String(row.storage_key),mimeType:String(row.mime_type)};
    });
  }
  async removeImage(id:string,hash:string,imageId:string) {
    return this.authorized(id,hash,async c=>{
      await lockExam(c, this.db.dialect, id);
      const row=(await c.query('SELECT i.id FROM images i JOIN questions q ON q.id = i.question_id WHERE i.id = ? AND q.exam_id = ? AND EXISTS (SELECT 1 FROM placements WHERE question_id = q.id)',[imageId,id]))[0];
      if(!row)throw new MissingExam();await c.query('DELETE FROM images WHERE id = ?',[imageId]);
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?',[id]);
      // Retain private bytes for consistent in-flight exports and future recovery.
    });
  }
  async setExpectsImage(id:string,hash:string,questionId:string,expectsImage:boolean) {
    return this.authorized(id,hash,async c=>{
      await lockExam(c, this.db.dialect, id);
      const rows=await c.query(`SELECT id FROM questions WHERE id = ? AND exam_id = ? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM placements WHERE question_id = questions.id)${this.db.dialect==='postgres'?' FOR UPDATE':''}`,[questionId,id]);
      if(!rows.length)throw new MissingExam();
      await c.query('UPDATE questions SET expects_image = ?, revision = revision + 1 WHERE id = ?',[this.db.dialect==='sqlite'?Number(expectsImage):expectsImage,questionId]);
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?',[id]);
      return {expectsImage};
    });
  }
  async assignCase(id:string,hash:string,questionId:string,revision:number,operation:{kind:'new';name:string}|{kind:'attach';caseId:string}|{kind:'detach'}) {
    return this.authorized(id,hash,async (c, exam)=>{
      await lockExam(c, this.db.dialect, id);
      if(!exam.hasCases && operation.kind!=='detach')throw new InvalidPosition('Für diese Klausur sind keine Fallbeschreibungen vorgesehen.');
      const row=(await c.query(`SELECT revision FROM questions WHERE id = ? AND exam_id = ? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM placements WHERE question_id = questions.id)${this.db.dialect==='postgres'?' FOR UPDATE':''}`,[questionId,id]))[0];
      if(!row)throw new MissingExam();if(Number(row.revision)!==revision)return {status:'conflict' as const};
      let caseId:string|null=null;
      if(operation.kind==='new'){caseId=randomUUID();await c.query('INSERT INTO cases (id,exam_id,name) VALUES (?, ?, ?)',[caseId,id,operation.name]);}
      if(operation.kind==='attach'){
        if(!(await c.query('SELECT id FROM cases WHERE id = ? AND exam_id = ?',[operation.caseId,id])).length)throw new MissingExam();caseId=operation.caseId;
      }
      await c.query('UPDATE questions SET case_id = ?, revision = revision + 1 WHERE id = ?',[caseId,questionId]);
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?',[id]);
      return {status:'updated' as const,caseId};
    });
  }

}
