import { z } from 'zod';

export const versionSchema = z.enum(['A', 'B', 'C', 'D', 'unversioned']);
export const createExamSchema = z.object({
  name: z.string().trim().min(1, 'Bitte einen Klausurnamen eingeben.').max(200),
  questionCount: z.number().int().min(1, 'Mindestens eine Frage erforderlich.').max(1000),
  versions: z.array(versionSchema).min(1, 'Bitte eine Klausurversion auswählen.'),
  hasCases: z.boolean().default(true),
  examAt: z.string().date().nullable().default(null),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.versions).size !== value.versions.length ||
      (value.versions.includes('unversioned') && value.versions.length !== 1)) {
    ctx.addIssue({ code: 'custom', path: ['versions'], message: 'Ungültige Kombination von Klausurversionen.' });
  }
});
export const STANDARD_ANSWER_COUNT = 5;

export function isQuestionComplete(hasStem: boolean, answerHasText: boolean[], correctAnswerIndex: number): boolean {
  return hasStem && answerHasText.length >= STANDARD_ANSWER_COUNT &&
    answerHasText.slice(0, STANDARD_ANSWER_COUNT).every(Boolean) &&
    answerHasText[correctAnswerIndex] === true;
}

export type CreateExam = z.infer<typeof createExamSchema>;

export const updateExamSchema = z.object({
  revision: z.number().int().nonnegative(),
  name: z.string().trim().min(1, 'Bitte einen Klausurnamen eingeben.').max(200),
  questionCount: z.number().int().min(1, 'Mindestens eine Frage erforderlich.').max(1000),
  hasCases: z.boolean(),
  examAt: z.string().date().nullable(),
}).strict();
export type UpdateExam = z.infer<typeof updateExamSchema>;

export function validatePosition(exam: Pick<CreateExam, 'questionCount' | 'versions'>, version: z.infer<typeof versionSchema>, number: number): void {
  if (!exam.versions.includes(version) || !Number.isInteger(number) || number < 1 || number > exam.questionCount) {
    throw new Error('Diese Fragenposition gehört nicht zur Klausur.');
  }
}

// One XML fragment per rich-text field. Exam document generation is part of the
// provider's document name, not the field name, so restoring can invalidate clients.
const entityId = z.string().uuid();
export function fragmentName(
  entity: 'exam' | 'question' | 'answer' | 'case', id: string,
  field: 'description' | 'text' | 'hint' | 'comment',
): string {
  entityId.parse(id);
  const fields = { exam: ['description'], question: ['text', 'hint', 'comment'], answer: ['text', 'hint'], case: ['text'] };
  if (!fields[entity].includes(field)) throw new Error('Unbekanntes Textfeld.');
  return `${entity}/${id}/${field}`;
}
export function documentName(examId: string, generation: string): string {
  return `exam/${entityId.parse(examId)}/${entityId.parse(generation)}`;
}

export const documentSizeCloseReason = 'Dokument zu groß.';
