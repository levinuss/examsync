import * as Y from 'yjs';
import { fieldText } from '../domain/question-text.js';
import type { Connection } from './database.js';
import type { readLinkComparison } from './link-comparison.js';
import type { PrivateMedia } from '../server/media.js';
import { randomUUID } from 'node:crypto';

type Compared = NonNullable<ReturnType<Awaited<ReturnType<typeof readLinkComparison>>>['current']>;
export async function mergeExtras(
  c: Connection,
  doc: Y.Doc,
  kept: Compared,
  old: Compared,
  order: string[],
  media: PrivateMedia,
  created: string[],
) {
  const copy = new Y.Doc();
  try {
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const vector = Y.encodeStateVector(copy);
    function fill(from: string, to: string) {
      if (fieldText(copy, to) || !fieldText(copy, from)) return;
      const target = copy.getXmlFragment(to);
      const content = copy
        .getXmlFragment(from)
        .toArray()
        .filter((node) => node instanceof Y.XmlElement || node instanceof Y.XmlText)
        .map((node) => node.clone());
      target.delete(0, target.length);
      target.insert(0, content);
    }
    for (const field of ['text', 'hint', 'comment'])
      fill('question/' + old.questionId + '/' + field, 'question/' + kept.questionId + '/' + field);
    for (const [i, a] of old.answers.entries()) {
      const dest = order[i];
      if (!dest) continue;
      for (const field of ['text', 'hint'])
        fill('answer/' + a.id + '/' + field, 'answer/' + dest + '/' + field);
    }
    const correct = order[old.answers.findIndex((a) => a.correct)] ?? null;
    await c.query(
      'UPDATE questions SET correct_answer_id=COALESCE(correct_answer_id,?),case_id=COALESCE(case_id,(SELECT q.case_id FROM questions q WHERE q.id=?)),revision=revision+1 WHERE id=?',
      [correct, old.questionId, kept.questionId],
    );
    if (!kept.imageIds.length) {
      for (const image of await c.query('SELECT * FROM images WHERE question_id=?', [old.questionId])) {
        const key = await media.duplicate(String(image.storage_key));
        created.push(key);
        await c.query(
          'INSERT INTO images(id,question_id,storage_key,mime_type,size_bytes,position) VALUES(?,?,?,?,?,?)',
          [randomUUID(), kept.questionId, key, image.mime_type, image.size_bytes, image.position],
        );
      }
    }
    return Y.encodeStateAsUpdate(copy, vector);
  } finally {
    copy.destroy();
  }
}
