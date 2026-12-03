import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';

// Limits apply to serialized HTML, as in the pinned OMC API validator.
const html = (max: number) => z.string().refine(v => [...v].length <= max,
  `Formatierter Text darf höchstens ${max} Zeichen enthalten.`).nullable();
const id = z.number().int().positive().safe();
const answer = z.object({ id, question_id: id, text: html(2000), hint: html(2000) }).strict();
const question = z.object({
  id, text: html(6000), hint: html(2000), comment: html(2000),
  type: z.enum(['mc', 'card']), correct_answer_id: id.nullable(),
  is_invalid: z.boolean(), needs_review: z.boolean(), case_id: id.nullable(),
  answers: z.array(answer), images: z.array(z.object({ id, question_id: id,
    base64: z.string().regex(/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/),
  }).strict()),
}).strict();
export const archiveSchema = z.object({
  id, name: z.string().min(1), description: z.string().nullable(), exam_at: z.string().nullable(),
  omcarchive: z.object({ schemaVersion: z.literal(1) }).strict(),
  cases: z.array(z.object({ id, text: html(4000) }).strict()),
  questions: z.array(question),
}).strict().superRefine((deck, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  const unique = (ids: number[]) => new Set(ids).size === ids.length;
  for (const ids of [deck.cases.map(c => c.id), deck.questions.map(q => q.id),
    deck.questions.flatMap(q => q.answers.map(a => a.id)), deck.questions.flatMap(q => q.images.map(i => i.id))]) {
    if (!unique(ids)) fail('Doppelte IDs im Archiv.');
  }
  for (const q of deck.questions) {
    if (q.case_id !== null && !deck.cases.some(c => c.id === q.case_id)) fail('Fallreferenz fehlt.');
    if (q.correct_answer_id !== null && !q.answers.some(a => a.id === q.correct_answer_id)) fail('Richtige Antwort gehört nicht zur Frage.');
    if ([...q.answers, ...q.images].some(a => a.question_id !== q.id)) fail('Ungültige Fragenreferenz.');
  }
});
export type Archive = z.infer<typeof archiveSchema>;
export type Version = 'A' | 'B' | 'C' | 'D' | 'unversioned';

// A materialized export/import boundary, never an independently editable SQL HTML copy.
export interface MaterializedExam {
  id: string; name: string; description: string | null; exam_at: string | null;
  cases: { id: string; text: string | null }[];
  questions: (Omit<Archive['questions'][number], 'id' | 'case_id' | 'correct_answer_id' | 'answers' | 'images'> & {
    id: string; case_id: string | null; correct_answer_id: string | null;
    answers: { id: string; text: string | null; hint: string | null }[];
    images: { id: string; base64: string }[];
  })[];
  placements: { version: Version; number: number; questionId: string; answerOrder?: string[] }[];
}
export const sanitize = (value: string | null): string | null => value === null ? null : sanitizeHtml(value, {
  allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'a', 'sub', 'sup'],
  allowedAttributes: { a: ['href', 'title'] }, allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
});

export function exportArchive(exam: MaterializedExam, version?: Version): Archive {
  const placements = exam.placements.filter(p => p.version === version).sort((a, b) => a.number - b.number);
  const questions = version === undefined ? exam.questions : placements.map(p => {
    const q = exam.questions.find(q => q.id === p.questionId);
    if (!q) throw new Error('Fragenreferenz fehlt.');
    if (!p.answerOrder) return q;
    if (p.answerOrder.length !== q.answers.length || new Set(p.answerOrder).size !== q.answers.length ||
      p.answerOrder.some(id => !q.answers.some(a => a.id === id))) throw new Error('Ungültige Antwortreihenfolge.');
    return { ...q, answers: p.answerOrder.map(id => q.answers.find(a => a.id === id)!) };
  });
  const caseIds = new Map(exam.cases.map((c, i) => [c.id, i + 1]));
  let nextAnswer = 0, nextImage = 0;
  return archiveSchema.parse({ id: 1, name: exam.name, description: sanitize(exam.description), exam_at: exam.exam_at,
    omcarchive: { schemaVersion: 1 }, cases: exam.cases.map(c => ({ id: caseIds.get(c.id), text: sanitize(c.text) })),
    questions: questions.map((q, i) => {
      const answers = q.answers.map(a => ({ id: ++nextAnswer, question_id: i + 1, text: sanitize(a.text), hint: sanitize(a.hint) }));
      const correctIndex = q.answers.findIndex(a => a.id === q.correct_answer_id);
      if (q.correct_answer_id !== null && correctIndex < 0) throw new Error('Richtige Antwort fehlt.');
      if (q.case_id !== null && !caseIds.has(q.case_id)) throw new Error('Fallreferenz fehlt.');
      return { id: i + 1, text: sanitize(q.text), hint: sanitize(q.hint), comment: sanitize(q.comment), type: q.type,
        needs_review: q.needs_review, is_invalid: q.is_invalid,
        case_id: q.case_id === null ? null : caseIds.get(q.case_id),
        correct_answer_id: correctIndex < 0 ? null : answers[correctIndex]!.id, answers,
        images: q.images.map(img => ({ id: ++nextImage, question_id: i + 1, base64: img.base64 })),
      };
    }),
  });
}

export function archiveFilename(name: string): string {
  return `${name.normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 100) || 'Klausur'}.omcarchive.json`;
}
