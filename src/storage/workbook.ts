import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { STANDARD_ANSWER_COUNT, createExamSchema, validatePosition, type CreateExam } from '../domain/exam.js';
import type { ExamRecord } from './contract.js';
import type { Version } from '../omc/archive.js';
import type { Connection, DatabaseHandle } from './database.js';

export class MissingExam extends Error {}
export class InvalidPosition extends Error {}
export interface CaseRecord {id:string;name:string}
export interface ImageRecord {id:string;mimeType:string;sizeBytes:number}
export interface QuestionRecord {
  id: string; type: 'mc'; correctAnswerId: string | null; revision: number;
  answers: { id: string; order: number }[];
  caseId?:string|null; images?:ImageRecord[];
}
export interface PlacementRecord { version: Version; number: number; questionId: string }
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
  // Authorization and reads/mutations share one transaction. Tokens never reach returned records.
  private async authorized<T>(id: string, hash: string, work: (c: Connection, exam: ExamRecord) => Promise<T>): Promise<T> {
    return this.db.transaction(async c => {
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
    return this.authorized(id, hash, async (c, exam) => ({ exam,
      generation: String((await c.query('SELECT generation FROM documents WHERE exam_id = ?', [id]))[0]!.generation),
      questions: await this.questions(c, id),
      cases:(await c.query('SELECT id, name FROM cases WHERE exam_id = ? ORDER BY id',[id])).map(r=>({id:String(r.id),name:String(r.name)})),
      placements: (await c.query('SELECT version, question_number, question_id FROM placements WHERE exam_id = ? ORDER BY version, question_number', [id]))
        .map(p => ({ version: p.version as Version, number: Number(p.question_number), questionId: String(p.question_id) })),
    }));
  }
  async openPosition(id: string, hash: string, version: Version, number: number) {
    return this.authorized(id, hash, async (c, exam) => {
      try { validatePosition(exam, version, number); } catch { throw new InvalidPosition(); }
      // Per-exam transaction lock gives identical allocation behavior in both engines.
      // SQLite already holds BEGIN IMMEDIATE's writer lock.
      if (this.db.dialect === 'postgres') await c.query('SELECT id FROM exams WHERE id = ? FOR UPDATE', [id]);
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
  private async questions(c: Connection, examId: string): Promise<QuestionRecord[]> {
    const rows = await c.query('SELECT id, type, correct_answer_id, case_id, revision FROM questions WHERE exam_id = ? AND deleted_at IS NULL ORDER BY id', [examId]);
    const answers = await c.query('SELECT a.id, a.question_id, a.canonical_order FROM answers a JOIN questions q ON a.question_id = q.id WHERE q.exam_id = ? ORDER BY a.canonical_order', [examId]);
    const images=await c.query('SELECT i.id, i.question_id, i.mime_type, i.size_bytes FROM images i JOIN questions q ON q.id = i.question_id WHERE q.exam_id = ? ORDER BY i.position, i.id',[examId]);
    return rows.map(q => ({ id: String(q.id), type: q.type as 'mc', correctAnswerId: q.correct_answer_id as string | null, revision: Number(q.revision),caseId:q.case_id as string|null,
      images:images.filter(i=>i.question_id===q.id).map(i=>({id:String(i.id),mimeType:String(i.mime_type),sizeBytes:Number(i.size_bytes)})),
      answers: answers.filter(a => a.question_id === q.id).map(a => ({ id: String(a.id), order: Number(a.canonical_order) })) }));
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
      if (this.db.dialect === 'postgres') await c.query('SELECT id FROM questions WHERE id = ? AND exam_id = ? FOR UPDATE', [questionId, id]);
      const current = (await this.questions(c, id)).find(q => q.id === questionId);
      if (!current) throw new MissingExam();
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
        if (current.correctAnswerId === operation.answerId) await c.query('UPDATE questions SET correct_answer_id = NULL WHERE id = ?', [questionId]);
        await c.query('DELETE FROM placement_answers WHERE answer_id = ?', [operation.answerId]);
        await c.query('DELETE FROM answers WHERE id = ? AND question_id = ?', [operation.answerId, questionId]);
        // Retain the removed answer's Yjs fragments for future recovery.
        await c.query('UPDATE questions SET revision = revision + 1 WHERE id = ?', [questionId]);
      }
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?', [id]);
      return {status:'updated' as const, value:(await this.questions(c,id)).find(q => q.id === questionId)!};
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
        questions:await c.query('SELECT * FROM questions WHERE exam_id = ? AND deleted_at IS NULL ORDER BY id',[id]),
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
      const rows=await c.query(`SELECT id FROM questions WHERE id = ? AND exam_id = ? AND deleted_at IS NULL${this.db.dialect==='postgres'?' FOR UPDATE':''}`,[questionId,id]);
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
      const row=(await c.query('SELECT i.id FROM images i JOIN questions q ON q.id = i.question_id WHERE i.id = ? AND q.exam_id = ?',[imageId,id]))[0];
      if(!row)throw new MissingExam();await c.query('DELETE FROM images WHERE id = ?',[imageId]);
      await c.query('UPDATE exams SET revision = revision + 1 WHERE id = ?',[id]);
      // Retain private bytes for consistent in-flight exports and future recovery.
    });
  }
  async assignCase(id:string,hash:string,questionId:string,revision:number,operation:{kind:'new';name:string}|{kind:'attach';caseId:string}|{kind:'detach'}) {
    return this.authorized(id,hash,async (c, exam)=>{
      if(!exam.hasCases && operation.kind!=='detach')throw new InvalidPosition('Für diese Klausur sind keine Fallbeschreibungen vorgesehen.');
      const row=(await c.query(`SELECT revision FROM questions WHERE id = ? AND exam_id = ? AND deleted_at IS NULL${this.db.dialect==='postgres'?' FOR UPDATE':''}`,[questionId,id]))[0];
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
