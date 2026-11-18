import { randomUUID } from 'node:crypto';
import { archiveSchema, sanitize, type MaterializedExam, type Version } from '../../src/omc/archive.js';

// Test-only translation from the pinned OMC fixture to an internal export model.
export function fixtureExam(input: unknown, version: Version): MaterializedExam {
  const deck = archiveSchema.parse(input);
  const cases = new Map(deck.cases.map(c => [c.id, randomUUID()]));
  const questions = deck.questions.map(q => {
    const answers = new Map(q.answers.map(a => [a.id, randomUUID()]));
    return { id: randomUUID(), text: sanitize(q.text), hint: sanitize(q.hint), comment: sanitize(q.comment), type: q.type,
      needs_review: q.needs_review, is_invalid: q.is_invalid,
      case_id: q.case_id === null ? null : cases.get(q.case_id)!,
      correct_answer_id: q.correct_answer_id === null ? null : answers.get(q.correct_answer_id)!,
      answers: q.answers.map(a => ({ id: answers.get(a.id)!, text: sanitize(a.text), hint: sanitize(a.hint) })),
      images: q.images.map(img => ({ id: randomUUID(), base64: img.base64 })),
    };
  });
  return { id: randomUUID(), name: deck.name, description: sanitize(deck.description), exam_at: deck.exam_at,
    cases: deck.cases.map(c => ({ id: cases.get(c.id)!, text: sanitize(c.text) })), questions,
    placements: questions.map((q, i) => ({ version, number: i + 1, questionId: q.id })),
  };
}
