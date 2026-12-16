import { expect, it } from 'vitest';
import { answerMapping, signature, similarity } from '../src/domain/matching.js';
import { parseMcOcrText } from '../src/client/ocr-parser.js';

it('suggests partial and paraphrased stems, ignores boilerplate, and recognizes shuffled answers', () => {
  const score = (a: string, b: string) => similarity(signature(a, []), signature(b, []));
  expect(
    score('Welche Wirkung haben Betablocker', 'Welche Wirkung haben Betablocker auf die Herzfrequenz?'),
  ).toBeGreaterThan(0);
  expect(score('Herzfrequenz unter Betablockern', 'Betablocker und Herzfrequenz')).toBeGreaterThan(0);
  expect(
    score('Welche der folgenden Aussagen trifft zu?', 'Welche der folgenden Aussagen trifft nicht zu?'),
  ).toBe(0);
  expect(
    similarity(
      signature('Wirkung', ['hoch', 'tief', 'normal']),
      signature('Effekt', ['normal', 'hoch', 'tief']),
    ),
  ).toBeGreaterThan(0);
});
it('only maps unambiguous permutations without confirmation', () => {
  const choices = (text: string[]) => text.map((text, i) => ({ text, id: String(i), correct: false }));
  expect(answerMapping(choices(['A', 'B', 'C']), choices(['C', 'A', 'B']))).toEqual({
    order: ['2', '0', '1'],
    confirm: false,
  });
  expect(answerMapping(choices(['A', 'A', 'C']), choices(['A', 'A', 'C'])).confirm).toBe(true);
  expect(answerMapping(choices(['A', 'B', 'C']), choices(['A', '', 'C'])).confirm).toBe(true);
});
it('never folds missing or repeated letters into the previous answer', () => {
  for (const line of ['D. vier', 'B. zwei']) {
    const result = parseMcOcrText('Frage\nA. eins\nB. zwei\n' + line);
    expect(result.warning).toContain('C erwartet');
    expect(result.answers).toEqual([]);
  }
});
