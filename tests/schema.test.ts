import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = new URL('../migrations/sqlite/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  for (const id of ['exam1','exam2']) {
    db.prepare('INSERT INTO exams (id,name,question_count,edit_token_hash,created_at) VALUES (?, ?, 40, ?, ?)')
      .run(id,'Klausur','hash-edit','2026-11-08T00:00:00.000Z');
    db.prepare("INSERT INTO exam_versions VALUES (?, 'A')").run(id);
  }
  db.exec("INSERT INTO questions (id,exam_id) VALUES ('q1','exam1'), ('q2','exam2')");
});
afterEach(() => db.close());
it('enforces one canonical question per exam/version/position and exam isolation', () => {
  db.exec("INSERT INTO placements (id,exam_id,version,question_number,question_id) VALUES ('p1','exam1','A',1,'q1')");
  expect(() => db.exec("INSERT INTO placements (id,exam_id,version,question_number,question_id) VALUES ('p2','exam1','A',1,'q1')")).toThrow();
  expect(() => db.exec("INSERT INTO placements (id,exam_id,version,question_number,question_id) VALUES ('p3','exam1','A',2,'q2')")).toThrow();
  expect(() => db.exec("INSERT INTO placements (id,exam_id,version,question_number,question_id) VALUES ('p4','exam1','B',2,'q1')")).toThrow();
  expect(() => db.exec("INSERT INTO placements (id,exam_id,version,question_number,question_id) VALUES ('p5','exam1','A',0,'q1')")).toThrow();
});
it('rejects foreign correct answers and preserves binary collaborative state', () => {
  db.exec("INSERT INTO answers VALUES ('a1','q1',0), ('a2','q2',0)");
  expect(() => db.exec("UPDATE questions SET correct_answer_id='a2' WHERE id='q1'")).toThrow();
  db.exec("UPDATE questions SET correct_answer_id='a1' WHERE id='q1'");
  expect(() => db.exec("DELETE FROM answers WHERE id='a1'")).toThrow();
  const bytes = Buffer.from([0,255,10,128]);
  db.prepare('INSERT INTO documents VALUES (?, ?, ?, 1, ?)').run('exam1','generation',bytes,'2026-11-08T00:00:00.000Z');
  const state = db.prepare('SELECT state FROM documents').get()!.state as Uint8Array;
  expect(Buffer.from(state)).toEqual(bytes);
});
it('prevents cross-question answer orders and cross-exam case references', () => {
  db.exec("INSERT INTO placements (id,exam_id,version,question_number,question_id) VALUES ('p1','exam1','A',1,'q1')");
  db.exec("INSERT INTO answers VALUES ('a1','q1',0), ('a2','q2',0)");
  db.exec("INSERT INTO placement_answers VALUES ('p1','q1','a1',0)");
  expect(() => db.exec("INSERT INTO placement_answers VALUES ('p1','q1','a2',1)")).toThrow();
  db.exec("INSERT INTO cases (id,exam_id) VALUES ('case2','exam2')");
  expect(() => db.exec("UPDATE questions SET case_id='case2' WHERE id='q1'")).toThrow();
});
