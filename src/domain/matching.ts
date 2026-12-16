import { normalizeStem } from './question-text.js';

type Choice = { id: string; text: string; correct: boolean };
export function answerMapping(kept: Choice[], replaced: Choice[]) {
  const remaining = new Set(kept.map((a) => a.id));
  const order = replaced.map((answer) => {
    const value = normalizeStem(answer.text);
    const matches = kept.filter((a) => value && normalizeStem(a.text) === value);
    if (matches.length !== 1 || !remaining.delete(matches[0]!.id)) return '';
    return matches[0]!.id;
  });
  const uncertain = order.some(Boolean) || replaced.some((a) => a.text || a.correct);
  const blanks = [...remaining];
  const proposed = order.map((id) => id || blanks.shift() || '');
  return { order: proposed, confirm: uncertain && (order.includes('') || remaining.size > 0) };
}

export interface Signature {
  stem: string;
  tokens: Set<string>;
  grams: Set<string>;
  answers: Set<string>;
}
const filler = new Set(
  'der die das den dem des eine einer einen ist sind welche welcher welches folgenden trifft zu von auf bei am und oder für aussage aussagen'.split(
    ' ',
  ),
);
export function signature(text: string, answers: string[]): Signature {
  const stem = normalizeStem(text).replace(/^\d+[.)]\s*/, '');
  const tokens = new Set((stem.match(/[\p{L}\d]+/gu) ?? []).filter((t) => !filler.has(t)));
  const grams = new Set<string>();
  for (const t of tokens) for (let i = 0; i < t.length - 2; i++) grams.add(t.slice(i, i + 3));
  return { stem, tokens, grams, answers: new Set(answers.map(normalizeStem).filter(Boolean)) };
}
function common(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const item of a) if (b.has(item)) n++;
  return n;
}
export function similarity(a: Signature, b: Signature) {
  const answers = common(a.answers, b.answers);
  if (a.stem && a.stem === b.stem) return 1 + answers / 100;
  const smaller = Math.min(a.grams.size, b.grams.size);
  const prefix = a.stem.startsWith(b.stem) || b.stem.startsWith(a.stem);
  const dice = (2 * common(a.grams, b.grams)) / Math.max(1, a.grams.size + b.grams.size);
  const shared = common(a.tokens, b.tokens);
  const score = Math.max(prefix && smaller >= 9 ? 0.86 : 0, smaller >= 8 && shared >= 1 ? dice : 0);
  return answers >= 3 || score >= 0.64 || (answers >= 2 && dice >= 0.35) ? score + answers * 0.08 : 0;
}
