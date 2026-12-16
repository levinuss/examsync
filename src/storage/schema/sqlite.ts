import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, check, unique, foreignKey, blob, index } from 'drizzle-orm/sqlite-core';
type Constraint = ReturnType<typeof check> | ReturnType<ReturnType<typeof unique>['on']> | ReturnType<typeof foreignKey>;

export const exams = sqliteTable('exams', {
  id: text('id').primaryKey(), name: text('name').notNull(), examAt: text('exam_at'),
  hasCases: integer('has_cases', { mode: 'boolean' }).notNull().default(true),
  questionCount: integer('question_count').notNull(), revision: integer('revision').notNull().default(0),
  ownerHash: text('owner_hash'),
  frozen: integer('frozen').notNull().default(0),
  editTokenHash: text('edit_token_hash').notNull(),
  createdAt: text('created_at').notNull(), deletedAt: text('deleted_at'),
}, t => [check('exam_count_positive', sql`${t.questionCount} > 0`), check('exam_revision_nonnegative', sql`${t.revision} >= 0`)]);

export const versions = sqliteTable('exam_versions', {
  examId: text('exam_id').notNull().references(() => exams.id),
  version: text('version').notNull(),
}, t => [unique('version_position').on(t.examId, t.version),
  check('version_known', sql`${t.version} IN ('A', 'B', 'C', 'D', 'unversioned')`)]);

export const cases = sqliteTable('cases', {
  id: text('id').primaryKey(), examId: text('exam_id').notNull().references(() => exams.id),
  name: text('name').notNull().default('Fallbeschreibung'),
}, t => [unique('case_exam_id').on(t.examId, t.id)]);

export const questions = sqliteTable('questions', {
  id: text('id').primaryKey(), examId: text('exam_id').notNull().references(() => exams.id),
  type: text('type').notNull().default('mc'), correctAnswerId: text('correct_answer_id'), caseId: text('case_id'),
  needsReview: integer('needs_review', { mode: 'boolean' }).notNull().default(false), isInvalid: integer('is_invalid', { mode: 'boolean' }).notNull().default(false),
  expectsImage: integer('expects_image', { mode: 'boolean' }).notNull().default(false),
  existingOmcUrl: text('existing_omc_url'),
  existingOmcId: integer('existing_omc_id'),
  existingOmcNote: text('existing_omc_note'),
  revision: integer('revision').notNull().default(0), deletedAt: text('deleted_at'),
}, (t): Constraint[] => [unique('question_exam_id').on(t.examId, t.id),
  check('question_type', sql`${t.type} IN ('mc', 'card')`),
  check('question_revision_nonnegative', sql`${t.revision} >= 0`),
  foreignKey({ columns: [t.examId, t.caseId], foreignColumns: [cases.examId, cases.id] }),
  foreignKey({ columns: [t.id, t.correctAnswerId], foreignColumns: [answers.questionId, answers.id] }),
]);

export const answers = sqliteTable('answers', {
  id: text('id').primaryKey(), questionId: text('question_id').notNull().references(() => questions.id),
  canonicalOrder: integer('canonical_order').notNull(),
}, (t): Constraint[] => [unique('answer_question_id').on(t.questionId, t.id),
  unique('answer_order_unique').on(t.questionId, t.canonicalOrder),
  check('answer_order_nonnegative', sql`${t.canonicalOrder} >= 0`)]);

export const placements = sqliteTable('placements', {
  id: text('id').primaryKey(), examId: text('exam_id').notNull(), version: text('version').notNull(),
  questionNumber: integer('question_number').notNull(), questionId: text('question_id').notNull(),
  previousQuestionId: text('previous_question_id'), previousAnswerOrder: text('previous_answer_order'),
}, t => [unique('placement_position').on(t.examId, t.version, t.questionNumber),
  unique('placement_question_id').on(t.id, t.questionId),
  check('placement_number_positive', sql`${t.questionNumber} > 0`),
  foreignKey({ columns: [t.examId, t.version], foreignColumns: [versions.examId, versions.version] }),
  foreignKey({ columns: [t.examId, t.questionId], foreignColumns: [questions.examId, questions.id] }),
  index('placements_question_id').on(t.questionId),
]);

// Empty means canonical order; overrides must be complete permutations in the transaction layer.
export const placementAnswers = sqliteTable('placement_answers', {
  placementId: text('placement_id').notNull(), questionId: text('question_id').notNull(),
  answerId: text('answer_id').notNull(), position: integer('position').notNull(),
}, t => [unique('placement_answer_unique').on(t.placementId, t.answerId),
  unique('placement_answer_position').on(t.placementId, t.position),
  check('placement_answer_nonnegative', sql`${t.position} >= 0`),
  foreignKey({ columns: [t.placementId, t.questionId], foreignColumns: [placements.id, placements.questionId] }),
  foreignKey({ columns: [t.questionId, t.answerId], foreignColumns: [answers.questionId, answers.id] }),
  index('placement_answers_question_id').on(t.questionId),
  index('placement_answers_answer_id').on(t.answerId),
]);

export const images = sqliteTable('images', {
  id: text('id').primaryKey(), questionId: text('question_id').notNull().references(() => questions.id),
  storageKey: text('storage_key').notNull().unique(), mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(), position: integer('position').notNull(),
}, t => [check('image_size_positive', sql`${t.sizeBytes} > 0`),
  check('image_position_nonnegative', sql`${t.position} >= 0`),
  check('image_raster', sql`${t.mimeType} IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')`),
  index('images_question_id').on(t.questionId)]);

// No HTML columns: rich text is owned exclusively by the binary Yjs document.
export const documents = sqliteTable('documents', {
  examId: text('exam_id').primaryKey().references(() => exams.id),
  generation: text('generation').notNull(), state: blob('state', { mode: 'buffer' }).notNull(),
  persistedRevision: integer('persisted_revision').notNull().default(0), updatedAt: text('updated_at').notNull(),
}, t => [check('document_revision_nonnegative', sql`${t.persistedRevision} >= 0`)]);

// Portable structure manifest includes retained private image keys; no inline HTML.
export const snapshots = sqliteTable('snapshots', {
  id: text('id').primaryKey(), examId: text('exam_id').notNull().references(() => exams.id),
  generation: text('generation').notNull(), reason: text('reason').notNull().default('Sicherung'), structureJson: text('structure_json').notNull(),
  state: blob('state', { mode: 'buffer' }).notNull(), createdAt: text('created_at').notNull(),
}, t=>[index('snapshots_exam_created').on(t.examId,t.createdAt)]);
