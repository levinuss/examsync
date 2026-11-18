import type * as Y from 'yjs';
import { hasFieldContent } from './field-content.js';
import { fragmentName } from '../domain/exam.js';
import type { QuestionRecord } from '../storage/workbook.js';
export type QuestionProgress = 'empty'|'started'|'complete';
export const progressLabels:Record<QuestionProgress,string>={empty:'Leer',started:'Begonnen',complete:'Vollständig'};
export function questionProgress(doc:Y.Doc,question:QuestionRecord):QuestionProgress {
  const has=(entity:'question'|'answer',id:string,field:'text'|'hint'|'comment')=>{
    const name=fragmentName(entity,id,field);
    return hasFieldContent(doc,name);
  };
  const stem=has('question',question.id,'text');
  const answers=question.answers.filter(a=>has('answer',a.id,'text') || has('answer',a.id,'hint') || a.id===question.correctAnswerId);
  const complete=stem && answers.length>=2 && answers.every(a=>has('answer',a.id,'text')) && answers.some(a=>a.id===question.correctAnswerId);
  if(complete)return 'complete';
  if(stem || question.images?.length || answers.length || has('question',question.id,'hint') || has('question',question.id,'comment'))return 'started';
  return 'empty';
}
