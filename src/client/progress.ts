import type * as Y from 'yjs';
import { hasFieldContent } from './field-content.js';
import { fragmentName, isQuestionComplete } from '../domain/exam.js';
import type { QuestionRecord } from '../storage/workbook.js';
export type QuestionProgress = 'empty'|'started'|'complete';
export const progressLabels:Record<QuestionProgress,string>={empty:'Leer',started:'Begonnen',complete:'Vollständig'};
export function questionProgress(doc:Y.Doc,question:QuestionRecord):QuestionProgress {
  const has=(entity:'question'|'answer',id:string,field:'text'|'hint'|'comment')=>{
    const name=fragmentName(entity,id,field);
    return hasFieldContent(doc,name);
  };
  const stem=has('question',question.id,'text');
  const answerHasText=question.answers.map(a=>has('answer',a.id,'text'));
  const correctAnswerIndex=question.answers.findIndex(a=>a.id===question.correctAnswerId);
  const missingExpectedImage = Boolean(question.expectsImage && !question.images?.length);
  if(!missingExpectedImage && isQuestionComplete(stem,answerHasText,correctAnswerIndex))return 'complete';
  if(stem || question.images?.length || question.expectsImage || answerHasText.some(Boolean) || correctAnswerIndex>=0 ||
    question.answers.some(a=>has('answer',a.id,'hint')) ||
    has('question',question.id,'hint') || has('question',question.id,'comment'))return 'started';
  return 'empty';
}
