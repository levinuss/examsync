import type { CreateExam } from '../domain/exam.js';
import type { Version } from '../omc/archive.js';

export interface ExamRecord extends CreateExam {
  id: string; revision: number; createdAt: string;
}
export interface TextState {
  generation: string; state: Uint8Array; persistedRevision: number;
}
export type RevisionResult<T> = { status: 'updated'; value: T } | { status: 'conflict'; current: T };

// Implementations must authenticate before accessing these internal operations.
// No adapter implementation or HTTP endpoint is exposed yet.
export interface ExamStorage {
  createExam(input: CreateExam, editHash: string): Promise<ExamRecord>;
  findByCapability(examId: string, tokenHash: string): Promise<ExamRecord | null>;
  // Validate version and 1..N, then atomically insert-or-open. Losing races must
  // return the existing question and leave no orphan question/answer rows.
  createOrOpenPosition(examId: string, version: Version, number: number): Promise<{ questionId: string; created: boolean }>;
  // Revisions apply to the question scalar row, never to rich text.
  selectCorrectAnswer(examId: string, questionId: string, answerId: string | null, expectedRevision: number): Promise<RevisionResult<{ correctAnswerId: string | null; revision: number }>>;
  loadTextState(examId: string): Promise<TextState>;
  // CAS generation + revision; a stale writer cannot acknowledge or replace newer state.
  persistTextState(examId: string, state: TextState, expectedRevision: number): Promise<boolean>;
  // Capture SQL structure and binary document state together, including media keys.
  createSnapshot(examId: string): Promise<string>;
  // Restore atomically with a fresh generation; retain original snapshot IDs.
  restoreSnapshot(examId: string, snapshotId: string): Promise<{ generation: string }>;
}
