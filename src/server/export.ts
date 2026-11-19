import * as Y from 'yjs';
import { getSchema } from '@tiptap/core';
import { generateHTML } from '@tiptap/html/server';
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import { authoringExtensions } from '../editor/extensions.js';
import { fragmentName, isQuestionComplete } from '../domain/exam.js';
import { archiveFilename, exportArchive, sanitize, type MaterializedExam, type Version } from '../omc/archive.js';
import type { WorkbookStore } from '../storage/workbook.js';
import { encodeOmcImage, type PrivateMedia } from './media.js';
export class ExportError extends Error {}
export async function prepareExport(store:WorkbookStore,id:string,hash:string,version?:Version,media?:PrivateMedia) {
  const snapshot=await store.exportSnapshot(id,hash);
  if(version&&!snapshot.exam.versions.includes(version))throw new ExportError('Diese Klausurversion ist nicht vorhanden.');
  const doc=new Y.Doc();
  try {
    Y.applyUpdate(doc,snapshot.state);
    const extensions=authoringExtensions(),schema=getSchema(extensions),cache=new Map<string,string|null>();
    const text=(entity:'exam'|'question'|'answer'|'case',entityId:string,field:'description'|'text'|'hint'|'comment')=>{
      const name=fragmentName(entity,entityId,field);
      if(cache.has(name))return cache.get(name)!;
      if(!doc.share.has(name))return null;
      const root=yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(name),schema);
      const value=root.textContent.trim()?sanitize(generateHTML(root.toJSON(),extensions)):null;cache.set(name,value);return value;
    };
    const warnings:string[]=[];
    let excludedEmpty=0;
    const populatedVersions = new Set<Version>();
    const questions:MaterializedExam['questions']=[];
    let embeddedBytes=0;
    for(const q of snapshot.questions){
      const qid=String(q.id),stem=text('question',qid,'text'),hint=text('question',qid,'hint'),comment=text('question',qid,'comment');
      const allAnswers=snapshot.answers.filter(a=>a.question_id===qid).map(a=>({id:String(a.id),text:text('answer',String(a.id),'text'),hint:text('answer',String(a.id),'hint')}));
      const answers=allAnswers.filter(a=>a.text!==null||a.hint!==null||a.id===q.correct_answer_id);
      const sourceImages=snapshot.images.filter(i=>i.question_id===qid);
      const positions=snapshot.placements.filter(p=>p.question_id===qid);
      const inScope=version===undefined||positions.some(p=>p.version===version);
      if(!stem&&!hint&&!comment&&!sourceImages.length&&!answers.some(a=>a.text!==null||a.hint!==null)){
        if(inScope)excludedEmpty++;
        continue;
      }
      positions.forEach(p=>populatedVersions.add(p.version as Version));
      if(!inScope)continue;
      const images:MaterializedExam['questions'][number]['images']=[];
      for(const image of sourceImages){
        if(!media)throw new ExportError('Der Bildspeicher ist nicht verfügbar.');
        const {bytes,mimeType}=await encodeOmcImage(await media.read(String(image.storage_key)));
        embeddedBytes+=bytes.length;
        if(embeddedBytes>64*1024*1024)throw new ExportError('Die Bilder überschreiten zusammen 64 MB. Bitte eine einzelne Version exportieren.');
        images.push({id:String(image.id),base64:`data:${mimeType};base64,${bytes.toString('base64')}`});
      }
      const label=positions.map(p=>p.version==='unversioned'?`Frage ${p.question_number}`:`${p.version}/${p.question_number}`).join(', ');
      if(!isQuestionComplete(Boolean(stem),allAnswers.map(a=>Boolean(a.text)),allAnswers.findIndex(a=>a.id===q.correct_answer_id))||answers.some(a=>!a.text))warnings.push(`${label}: Frage oder Antworten sind noch unvollständig.`);
      questions.push({id:qid,type:'mc',text:stem,hint,comment,case_id:q.case_id as string|null,correct_answer_id:q.correct_answer_id as string|null,needs_review:Boolean(q.needs_review),is_invalid:Boolean(q.is_invalid),answers,images});
    }
    if(!questions.length)throw new ExportError('Es sind noch keine Fragen mit Inhalt vorhanden. Leere Fragen werden nicht exportiert.');
    const keptIds=new Set(questions.map(q=>q.id));
    const placements=snapshot.placements.filter(p=>keptIds.has(String(p.question_id))).map(p=>{
      const keptAnswers=new Set(questions.find(q=>q.id===p.question_id)!.answers.map(a=>a.id));
      const order=snapshot.orders.filter(o=>o.placement_id===p.id).map(o=>String(o.answer_id));
      return {version:p.version as Version,number:Number(p.question_number),questionId:String(p.question_id),...(order.length?{answerOrder:order.filter(a=>keptAnswers.has(a))}:{})};
    });
    // Stable workbook order for the combined archive, never UUID order.
    const rank=(qid:string)=>Math.min(...placements.filter(p=>p.questionId===qid).map(p=>snapshot.exam.versions.indexOf(p.version)*(snapshot.exam.questionCount+1)+p.number));
    questions.sort((a,b)=>rank(a.id)-rank(b.id));
    const caseIds=new Set(questions.map(q=>q.case_id).filter(Boolean));
    const represented = snapshot.exam.versions.filter(v=>v!=='unversioned' && populatedVersions.has(v));
    const originalDescription = text('exam',id,'description');
    const description = represented.length
      ? [originalDescription, `<p>Klausurversionen mit erfassten Fragen: ${represented.length} (${represented.join(', ')}).</p>`,
        version && `<p>Exportierte Klausurversion: ${version}.</p>`].filter(Boolean).join('')
      : originalDescription;
    const model:MaterializedExam={id,name:snapshot.exam.name,exam_at:snapshot.exam.examAt,description,questions,placements,cases:snapshot.cases.filter(c=>caseIds.has(String(c.id))).map(c=>({id:String(c.id),text:text('case',String(c.id),'text')}))};
    return {archive:exportArchive(model,version),filename:archiveFilename(model.name),warnings,excludedEmpty};
  } finally {doc.destroy();}
}
