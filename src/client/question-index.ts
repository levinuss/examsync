import { useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import type { QuestionRecord } from '../storage/workbook.js';
import { fieldText } from '../domain/question-text.js';
import { signature, type Signature } from '../domain/matching.js';
import { questionProgress, type QuestionProgress } from './progress.js';

export interface IndexedQuestion {
  progress: QuestionProgress;
  signature: Signature;
  title: string;
}
export type Index = Map<string, IndexedQuestion>;

function observeQuestions(doc: Y.Doc, publish: (next: Index) => void) {
  const subscriptions = new Map<string, { q: QuestionRecord; stop: () => void }>();
  const index: Index = new Map();
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    timer = undefined;
    for (const id of dirty) {
      const q = subscriptions.get(id)?.q;
      if (!q) continue;
      const title = fieldText(doc, 'question/' + id + '/text');
      index.set(id, {
        title,
        progress: questionProgress(doc, q),
        signature: signature(
          title,
          q.answers.map((a) => fieldText(doc, 'answer/' + a.id + '/text')),
        ),
      });
    }
    dirty.clear();
    publish(new Map(index));
  }
  return {
    sync(questions: QuestionRecord[]) {
      const current = new Set(questions.map((q) => q.id));
      for (const [id, entry] of subscriptions)
        if (!current.has(id)) {
          entry.stop();
          subscriptions.delete(id);
          index.delete(id);
        }
      for (const q of questions) {
        const prev = subscriptions.get(q.id);
        if (prev?.q === q) continue;
        prev?.stop();
        const changed = () => {
          dirty.add(q.id);
          timer ??= setTimeout(flush, 150);
        };
        const fields = ['text', 'hint', 'comment']
          .map((f) => 'question/' + q.id + '/' + f)
          .concat(q.answers.flatMap((a) => ['answer/' + a.id + '/text', 'answer/' + a.id + '/hint']));
        const fragments = fields.map((name) => doc.getXmlFragment(name));
        for (const f of fragments) f.observeDeep(changed);
        subscriptions.set(q.id, { q, stop: () => fragments.forEach((f) => f.unobserveDeep(changed)) });
        dirty.add(q.id);
      }
      clearTimeout(timer);
      flush();
    },
    destroy() {
      clearTimeout(timer);
      for (const entry of subscriptions.values()) entry.stop();
    },
  };
}

export function useQuestionIndex(doc: Y.Doc | undefined, questions: QuestionRecord[]) {
  const [index, setIndex] = useState<Index>(new Map());
  const observer = useRef<ReturnType<typeof observeQuestions> | null>(null);
  useEffect(() => {
    observer.current = doc ? observeQuestions(doc, setIndex) : null;
    return () => observer.current?.destroy();
  }, [doc]);
  useEffect(() => observer.current?.sync(questions), [doc, questions]);
  return index;
}
