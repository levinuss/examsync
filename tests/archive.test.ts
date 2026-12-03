import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { archiveSchema, exportArchive, sanitize, archiveFilename } from '../src/omc/archive.js';
import { fixtureExam } from './fixtures/materialize.js';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/representative.omcarchive.json', import.meta.url), 'utf8'));
describe('OMC schema 1 boundary', () => {
  it('round-trips content, relationships, flags, nulls and embedded images with new internal IDs', () => {
    const exam = fixtureExam(fixture, 'B');
    expect(exam.placements.map(p => [p.version, p.number])).toEqual([['B', 1], ['B', 2]]);
    expect(exportArchive(fixtureExam(exportArchive(exam), 'A'))).toEqual(exportArchive(exam));
    expect(exportArchive(exam).questions[0]?.needs_review).toBe(true);
    expect(fixtureExam(fixture, 'B').id).not.toBe(exam.id);
  });
  it('stores a flashcard back in its first answer, separately from its explanation', () => {
    const exam = fixtureExam(fixture, 'A');
    const card = exam.questions.find(q => q.type === 'card')!;
    expect(card.answers).toHaveLength(1);
    expect(card.answers[0]!.text).toBe('<p>Wasser</p>');
    expect(card.comment).toContain('Wasserstoffatomen');
    // OMC renders answers[0] for cards; no MCQ correct-answer selection is needed.
    expect(card.correct_answer_id).toBeNull();
    const exported = exportArchive(exam).questions.find(q => q.type === 'card')!;
    expect(exported.answers[0]!.text).toBe('<p>Wasser</p>');
    expect(exported.answers[0]!.question_id).toBe(exported.id);
    expect(exported.comment).toBe(card.comment);
  });
  it('preserves correct answer identity when a version shuffles answers', () => {
    const exam = fixtureExam(fixture, 'A');
    exam.placements[0]!.answerOrder = exam.questions[0]!.answers.map(a => a.id).reverse();
    const q = exportArchive(exam, 'A').questions[0]!;
    expect(q.answers[0]!.text).toContain('Antwort B');
    expect(q.correct_answer_id).toBe(q.answers[0]!.id);
  });
  it('rejects duplicate IDs, missing references and overlong HTML', () => {
    for (const mutate of [
      (d: typeof fixture) => { d.questions[0].correct_answer_id = 999; },
      (d: typeof fixture) => { d.questions[0].case_id = 999; },
      (d: typeof fixture) => { d.questions[0].answers[0].question_id = 999; },
      (d: typeof fixture) => { d.questions[1].id = d.questions[0].id; },
      (d: typeof fixture) => { d.questions[0].text = 'a'.repeat(6001); },
    ]) { const copy = structuredClone(fixture); mutate(copy); expect(archiveSchema.safeParse(copy).success).toBe(false); }
  });
  it('removes executable HTML and external media while retaining supported formatting', () => {
    expect(sanitize('<script>alert(1)</script><p onclick="x()">H<sub>2</sub>O <u>wichtig</u><img src="https://x"></p><a href="javascript:x()">x</a>'))
      .toBe('<p>H<sub>2</sub>O <u>wichtig</u></p><a>x</a>');
    expect(sanitize(null)).toBeNull();
  });
  it('creates a safe archive filename', () => {
    expect(archiveFilename('../../Prüfung')).toBe('-Prüfung.omcarchive.json');
  });
});
