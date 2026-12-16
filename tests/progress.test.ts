import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { isQuestionHandled, questionProgress } from '../src/client/progress.js';
import { fragmentName } from '../src/domain/exam.js';
import type { QuestionRecord } from '../src/storage/workbook.js';
const questionId='550e8400-e29b-41d4-a716-446655440000';
const a='550e8400-e29b-41d4-a716-446655440001',b='550e8400-e29b-41d4-a716-446655440002',c='550e8400-e29b-41d4-a716-446655440003',d='550e8400-e29b-41d4-a716-446655440004',e='550e8400-e29b-41d4-a716-446655440005';
it('distinguishes untouched placeholders, partial answers and completeness without asserting correctness',()=>{
  const doc=new Y.Doc();
  const question:QuestionRecord={id:questionId,type:'mc',revision:0,correctAnswerId:null,answers:[a,b,c,d,e].map((id,order)=>({id,order}))};
  const write=(entity:'question'|'answer',id:string,field:'text'|'hint',text:string)=>{
    const p=new Y.XmlElement('paragraph'),t=new Y.XmlText();t.insert(0,text);p.insert(0,[t]);doc.getXmlFragment(fragmentName(entity,id,field)).insert(0,[p]);
  };
  expect(questionProgress(doc,question)).toBe('empty');
  write('question',questionId,'text','Welche Aussage ist nicht richtig?');
  expect(questionProgress(doc,question)).toBe('started');
  write('answer',a,'text','Eine Antwort');write('answer',b,'text','Andere Antwort');
  expect(questionProgress(doc,question)).toBe('started');
  question.correctAnswerId=b;expect(questionProgress(doc,question)).toBe('started');
  write('answer',c,'hint','Begründung, aber noch kein Antworttext');
  expect(questionProgress(doc,question)).toBe('started');
  for(const id of [c,d,e])write('answer',id,'text','Weitere Antwort');
  expect(questionProgress(doc,question)).toBe('complete');
  question.answers.pop();
  expect(questionProgress(doc,question)).toBe('started');
  doc.destroy();
});

it('recognizes angle-bracket notation like < 7.35 > as non-empty content', () => {
  const doc = new Y.Doc();
  const question: QuestionRecord = {
    id: questionId, type: 'mc', revision: 0, correctAnswerId: null,
    answers: [a, b, c, d, e].map((id, order) => ({ id, order })),
  };
  const p = new Y.XmlElement('paragraph'), t = new Y.XmlText();
  t.insert(0, '< 7.35 >');
  p.insert(0, [t]);
  doc.getXmlFragment(fragmentName('answer', a, 'text')).insert(0, [p]);
  expect(questionProgress(doc, question)).toBe('started');
  doc.destroy();
});

it('treats questions expecting an image as started until an image is uploaded', () => {
  const doc = new Y.Doc();
  const question: QuestionRecord = {
    id: questionId, type: 'mc', revision: 0, correctAnswerId: b, expectsImage: true, images: [],
    answers: [a, b, c, d, e].map((id, order) => ({ id, order })),
  };
  const write = (entity: 'question' | 'answer', id: string, text: string) => {
    const p = new Y.XmlElement('paragraph'), t = new Y.XmlText();
    t.insert(0, text); p.insert(0, [t]);
    doc.getXmlFragment(fragmentName(entity, id, 'text')).insert(0, [p]);
  };
  expect(questionProgress(doc, question)).toBe('started');
  write('question', questionId, 'Was zeigt das Bild?');
  for (const id of [a, b, c, d, e]) write('answer', id, 'Antwort');
  expect(questionProgress(doc, question)).toBe('started');
  question.images = [{ id: '550e8400-e29b-41d4-a716-446655440099', mimeType: 'image/png', sizeBytes: 123 }];
  expect(questionProgress(doc, question)).toBe('complete');
  doc.destroy();
});

it('treats questions flagged as 1:1 existing OMC questions as handled with state existing', () => {
  const doc = new Y.Doc();
  const baseQuestion: QuestionRecord = {
    id: questionId,
    type: 'mc',
    revision: 0,
    correctAnswerId: null,
    expectsImage: true,
    existingOmc: { url: 'https://omc.example.org/questions/42', questionId: 42, note: 'Altfrage' },
    answers: [a, b, c, d, e].map((id, order) => ({ id, order })),
  };
  expect(questionProgress(doc, baseQuestion)).toBe('existing');
  expect(isQuestionHandled('existing')).toBe(true);
  expect(isQuestionHandled('complete')).toBe(true);
  expect(isQuestionHandled('started')).toBe(false);
  expect(isQuestionHandled('empty')).toBe(false);
  doc.destroy();
});
