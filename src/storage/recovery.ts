import { randomUUID } from 'node:crypto';
import type { Connection } from './database.js';

const tables = {
  cases: 'id,exam_id,name',
  questions:
    'id,exam_id,type,correct_answer_id,case_id,needs_review,is_invalid,expects_image,existing_omc_url,existing_omc_id,existing_omc_note,revision,deleted_at',
  answers: 'id,question_id,canonical_order',
  placements: 'id,exam_id,version,question_number,question_id,previous_question_id,previous_answer_order',
  placement_answers: 'placement_id,question_id,answer_id,position',
  images: 'id,question_id,storage_key,mime_type,size_bytes,position',
};
type Table = keyof typeof tables;
type Row = Record<string, unknown>;
type Manifest = Record<Table, Row[]> & { exam: Row };
const order = Object.keys(tables) as Table[];
const scope = (table: Table) =>
  ['answers', 'placement_answers', 'images'].includes(table)
    ? 'question_id IN (SELECT id FROM questions WHERE exam_id = ?)'
    : 'exam_id = ?';

// Snapshots contain immutable private media references. Never copy credentials or access state.
export async function checkpoint(c: Connection, id: string, reason: string, periodic = false) {
  if (
    periodic &&
    (
      await c.query('SELECT id FROM snapshots WHERE exam_id=? AND created_at>? LIMIT 1', [
        id,
        new Date(Date.now() - 300_000).toISOString(),
      ])
    ).length
  )
    return;
  const manifest = {} as Manifest;
  manifest.exam = (
    await c.query('SELECT revision,name,exam_at,question_count,has_cases FROM exams WHERE id=?', [id])
  )[0]!;
  for (const table of order)
    manifest[table] = await c.query(`SELECT ${tables[table]} FROM ${table} WHERE ${scope(table)}`, [id]);
  const key = randomUUID();
  await c.query(
    'INSERT INTO snapshots (id,exam_id,generation,structure_json,state,created_at,reason) SELECT ?,exam_id,generation,?,state,?,? FROM documents WHERE exam_id=?',
    [key, JSON.stringify(manifest), new Date().toISOString(), reason, id],
  );
  await c.query(
    'DELETE FROM snapshots WHERE exam_id=? AND id NOT IN (SELECT id FROM snapshots WHERE exam_id=? ORDER BY created_at DESC,id DESC LIMIT 30)',
    [id, id],
  );
  return key;
}

async function insert(c: Connection, table: Table, row: Row) {
  const fields = tables[table].split(',');
  await c.query(
    `INSERT INTO ${table} (${tables[table]}) VALUES (${fields.map(() => '?').join(',')})`,
    fields.map((k) => row[k]),
  );
}

export async function restore(c: Connection, id: string, key: string) {
  const row = (
    await c.query('SELECT structure_json,state FROM snapshots WHERE id=? AND exam_id=?', [key, id])
  )[0];
  if (!row) return false;
  const data = JSON.parse(String(row.structure_json)) as Manifest;
  await checkpoint(c, id, 'Vor Wiederherstellung');
  await c.query('UPDATE questions SET correct_answer_id=NULL WHERE exam_id=?', [id]);
  for (const table of [...order].reverse()) await c.query(`DELETE FROM ${table} WHERE ${scope(table)}`, [id]);
  for (const table of order)
    for (const item of data[table]) {
      await insert(c, table, table === 'questions' ? { ...item, correct_answer_id: null } : item);
    }
  for (const q of data.questions)
    if (q.correct_answer_id)
      await c.query('UPDATE questions SET correct_answer_id=? WHERE id=?', [q.correct_answer_id, q.id]);
  const e = data.exam;
  await c.query(
    'UPDATE exams SET name=?,exam_at=?,question_count=?,has_cases=?,revision=revision+1 WHERE id=?',
    [e.name, e.exam_at, e.question_count, e.has_cases, id],
  );
  await c.query(
    'UPDATE documents SET state=?,generation=?,updated_at=?,persisted_revision=persisted_revision+1 WHERE exam_id=?',
    [row.state, randomUUID(), new Date().toISOString(), id],
  );
  return true;
}

// Only undo the most recent removal against unchanged structure. Text lives in retained Yjs fragments.
export async function undoRemoval(c: Connection, id: string, key: string, revision: number) {
  const row = (
    await c.query(
      'SELECT s.structure_json,s.reason FROM snapshots s JOIN exams e ON e.id=s.exam_id JOIN documents d ON d.exam_id=e.id WHERE s.id=? AND e.id=? AND e.revision=? AND s.generation=d.generation AND s.created_at>?',
      [key, id, revision, new Date(Date.now() - 120_000).toISOString()],
    )
  )[0];
  if (!row) return false;
  const data = JSON.parse(String(row.structure_json)) as Manifest;
  if (Number(data.exam.revision) + 1 !== revision) return false;
  const [kind, removed] = String(row.reason).split('|');
  if (kind === 'Bild entfernt') {
    const image = data.images.find((i) => i.id === removed);
    if (!image) return false;
    await insert(c, 'images', image);
  } else if (kind === 'Antwort entfernt') {
    const answer = data.answers.find((a) => a.id === removed);
    if (!answer) return false;
    await insert(c, 'answers', answer);
    for (const entry of data.placement_answers)
      if (entry.answer_id === removed) await insert(c, 'placement_answers', entry);
    const q = data.questions.find((q) => q.id === answer.question_id)!;
    await c.query('UPDATE questions SET correct_answer_id=?,revision=revision+1 WHERE id=?', [
      q.correct_answer_id,
      q.id,
    ]);
  } else return false;
  await c.query('UPDATE exams SET revision=revision+1 WHERE id=?', [id]);
  return true;
}
