import * as Y from 'yjs';
import { fragmentName, validatePosition } from '../domain/exam.js';
import { fieldText } from '../domain/question-text.js';
import { InvalidPosition, LinkConflict, linkFingerprint, type Position, type WorkbookStore } from '../storage/workbook.js';

export async function previewLink(store: WorkbookStore, id: string, hash: string, position: Position, source: Position) {
  const snapshot = await store.exportSnapshot(id, hash);
  try {
    validatePosition(snapshot.exam, position.version, position.number);
    validatePosition(snapshot.exam, source.version, source.number);
  } catch {
    throw new InvalidPosition('Diese Fragenposition gehört nicht zur Klausur.');
  }
  if (position.version === source.version) throw new InvalidPosition('Wähle eine Frage aus einer anderen Version.');
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, snapshot.state);
    const compare = ({version, number}: Position) => {
      const placement = snapshot.placements.find(row => row.version === version && Number(row.question_number) === number);
      const question = snapshot.questions.find(row => row.id === placement?.question_id);
      if (!placement || !question) return null;
      const questionId = String(question.id);
      const findText = (entity: 'question' | 'answer' | 'case', id: string, field: 'text' | 'hint' | 'comment') =>
        fieldText(doc, fragmentName(entity, id, field));
      const order = snapshot.orders.filter(row => row.placement_id === placement.id).map(row => row.answer_id);
      const answers = snapshot.answers.filter(row => row.question_id === questionId);
      const ordered = order.length ? order.map(id => answers.find(answer => answer.id === id)!) : answers;
      return {
        questionId,
        stem: findText('question', questionId, 'text'),
        hint: findText('question', questionId, 'hint'),
        explanation: findText('question', questionId, 'comment'),
        caseText: question.case_id ? findText('case', String(question.case_id), 'text') : '',
        caseName: snapshot.cases.find(row => row.id === question.case_id)?.name as string | undefined,
        imageIds: snapshot.images.filter(row => row.question_id === questionId).map(row => String(row.id)),
        answers: ordered.map(row => ({
          id: String(row.id),
          text: findText('answer', String(row.id), 'text'),
          hint: findText('answer', String(row.id), 'hint'),
          correct: row.id === question.correct_answer_id,
        })),
      };
    };
    const candidate = compare(source);
    if (!candidate) throw new LinkConflict('Die ausgewählte Frage ist nicht mehr verfügbar.');
    return {
      current: compare(position),
      candidate,
      fingerprint: linkFingerprint(snapshot.exam.revision, snapshot.state),
    };
  } finally {
    doc.destroy();
  }
}

export type LinkPreview = Awaited<ReturnType<typeof previewLink>>;
