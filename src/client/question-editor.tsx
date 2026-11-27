import { useEffect, useState, useCallback, useRef, type KeyboardEvent } from 'react';
import * as Y from 'yjs';
import { Alert, Button, Group, Modal, Select, Radio, Stack } from '@mantine/core';
import { Plus, Trash2, Download, FileCheck2, X } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { api } from './api.js';
import { useCollaboration, type PeerInfo } from './use-collaboration.js';
import { TextField, SaveStatus } from './editor.js';
import { VersionLinks } from './version-links.js';
import { CaseEditor } from './case-editor.js';
import { QuestionImages } from './question-images.js';
import { OptionalField } from './optional-field.js';
import { hasFieldContent } from './field-content.js';
import type { OcrInsertResult } from './reference-panel.js';
import { fragmentName } from '../domain/exam.js';
import { questionProgress, type QuestionProgress } from './progress.js';
import type { Archive, Version } from '../omc/archive.js';
import type { CaseRecord, PlacementRecord, Position, QuestionRecord } from '../storage/workbook.js';
interface Props {position:Position;hasCases:boolean;cases:CaseRecord[];placements:PlacementRecord[];versions:Version[];examId:string;generation:string;token:string;question:QuestionRecord|undefined;questions:QuestionRecord[];refresh:()=>void;onProgress:(states:Record<string,QuestionProgress>)=>void;onConnection:(online:boolean)=>void;onExportReady?:(ready:boolean)=>void;onPeers?:(peers:Record<string,PeerInfo[]>)=>void;onRegisterOcrInserter?:(inserter:((payload:{stem?:string;answers?:string[]})=>OcrInsertResult)|null)=>void;exportRequest:number}
export function QuestionEditor({examId,generation,token,question,questions,refresh,versions,onProgress,onConnection,onExportReady,onPeers,onRegisterOcrInserter,exportRequest,position,hasCases,cases,placements}:Props) {
  const [pendingWrites,setPendingWrites]=useState(0);
  const onPendingChange=useCallback((delta:number)=>setPendingWrites(n=>Math.max(0,n+delta)),[]);
  const session=useCollaboration(examId,generation,token,refresh);
  const [exportOpen,setExportOpen]=useState(false),[scope,setScope]=useState(versions.length>1?'unique':versions[0]!),[exportVersion,setExportVersion]=useState(versions[0]!);
  type ExportResult={archive:Archive|null;filename:string;warnings:string[];includedIncomplete:{label:string;reasons:string[]}[];excludedIncomplete:{label:string;reasons:string[]}[];excludedEmpty:number};
  const [exported,setExported]=useState<ExportResult|null>(null);
  const exporter=useMutation({mutationFn:()=>api<ExportResult>(
    `/api/exams/${examId}/export`,token,scope==='unique'?{}:{version:versions.length>1?exportVersion:versions[0]},'Der Export konnte nicht vorbereitet werden.'),onSuccess:setExported});
  useEffect(()=>{if(exportRequest>0){setExportOpen(true);setExported(null);exporter.reset();}},[exportRequest]);
  const activePositionKey=`${position.version}/${position.number}`;
  const exportReady = Boolean(session?.online && session.ready && !session.revoked && session.status === 'Gespeichert' && pendingWrites === 0);
  useEffect(()=>{onConnection(Boolean(session?.online&&session.ready&&!session.revoked));},[session?.online,session?.ready,session?.revoked,onConnection]);
  useEffect(()=>{onExportReady?.(exportReady);},[exportReady,onExportReady]);
  useEffect(()=>{if(session?.online)session.provider.setAwarenessField('position',activePositionKey);},[session?.provider,session?.online,activePositionKey]);
  useEffect(()=>{if(session?.positionPeers)onPeers?.(session.positionPeers);},[session?.positionPeers,onPeers]);
  useEffect(()=>{
    if(!session?.ready)return;
    const doc=session.doc;
    const calculate=()=>onProgress(Object.fromEntries(questions.map(q=>[q.id,questionProgress(doc,q)])));
    let timer:ReturnType<typeof setTimeout>;
    const changed=()=>{clearTimeout(timer);timer=setTimeout(calculate,120);};
    calculate();doc.on('update',changed);return()=>{clearTimeout(timer);doc.off('update',changed);};
  },[session?.doc,session?.ready,questions,onProgress]);
  function download(){if(!exported?.archive)return;const url=URL.createObjectURL(new Blob([JSON.stringify(exported.archive,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=exported.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),10_000);}
  const [removeId,setRemoveId]=useState<string|null>(null);
  const mutation=useMutation({mutationFn:async(operation:{kind:'correct';answerId:string|null}|{kind:'add'}|{kind:'remove';answerId:string})=>{
    if(!question)throw new Error('Frage fehlt.');
    return api(`/api/exams/${examId}/questions/${question.id}/answers`,token,{revision:question.revision,operation},'Die Änderung konnte nicht gespeichert werden.');
  },onMutate:()=>onPendingChange(1),onSettled:()=>onPendingChange(-1),onSuccess:refresh,onError:refresh});
  useEffect(()=>{setRemoveId(null);mutation.reset();},[question?.id]);
  const useTextTabOrder=useRef(true);
  function navigateTextFields(event:KeyboardEvent<HTMLDivElement>) {
    if(!(event.target instanceof HTMLElement) || !event.target.matches('[data-primary-field]'))return;
    if(event.key==='Escape') {
      useTextTabOrder.current=false;
      return;
    }
    if(event.key!=='Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      event.nativeEvent.isComposing || !useTextTabOrder.current)return;
    const fields=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-primary-field]'));
    const index=fields.indexOf(event.target);
    const next=fields[index+(event.shiftKey?-1:1)];
    if(!next)return;
    event.preventDefault();
    next.focus();
  }

  const structuralDisabled=!session?.online||!session.ready||session.revoked||pendingWrites>0;
  const placement=placements.find(item=>item.version===position.version && item.number===position.number);
  const answerOrder=placement?.answerOrder;
  const orderedAnswers=answerOrder && question
    ? answerOrder.flatMap(id=>question.answers.filter(answer=>answer.id===id))
    : question?.answers ?? [];
  useEffect(()=>{
    if(!onRegisterOcrInserter)return;
    if(!question || !session?.ready || session.revoked){
      onRegisterOcrInserter(null);
      return;
    }
    const doc=session.doc;
    const appendPlainText=(fragName:string,value:string)=>{
      const fragment=doc.getXmlFragment(fragName);
      const paragraph=new Y.XmlElement('paragraph');
      const text=new Y.XmlText();
      text.insert(0,value);
      paragraph.insert(0,[text]);
      if(!hasFieldContent(doc,fragName) && fragment.length>0){
        fragment.delete(0,fragment.length);
      }
      fragment.insert(fragment.length,[paragraph]);
    };
    onRegisterOcrInserter(payload=>{
      let insertedStem=false,insertedAnswers=0,skippedAnswers=0;
      doc.transact(()=>{
        if(payload.stem?.trim()){
          appendPlainText(fragmentName('question',question.id,'text'),payload.stem.trim());
          insertedStem=true;
        }
        if(payload.answers?.length){
          payload.answers.forEach((answerText,index)=>{
            const target=orderedAnswers[index];
            if(!target || !answerText.trim())return;
            const frag=fragmentName('answer',target.id,'text');
            if(hasFieldContent(doc,frag)){
              skippedAnswers++;
            } else {
              appendPlainText(frag,answerText.trim());
              insertedAnswers++;
            }
          });
        }
      });
      return {insertedStem,insertedAnswers,skippedAnswers};
    });
    return ()=>onRegisterOcrInserter(null);
  },[onRegisterOcrInserter,question,session?.doc,session?.ready,session?.revoked,orderedAnswers]);
  return <><SaveStatus session={session} positionKey={activePositionKey}/>{mutation.error&&<Alert color="red" role="alert">{mutation.error.message}</Alert>}
    {versions.length>1&&session?.ready&&<VersionLinks
      key={`${position.version}/${position.number}`}
      examId={examId} token={token} position={position} placements={placements} session={session}
      disabled={structuralDisabled} refresh={refresh} onPendingChange={onPendingChange}/>}
    {question&&session?.ready&&<div className="question-fields" onKeyDown={navigateTextFields}
      onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))useTextTabOrder.current=true;}}>
      {hasCases&&<CaseEditor onPendingChange={onPendingChange} key={question.id} session={session} examId={examId} token={token} question={question} questions={questions} cases={cases} placements={placements} disabled={structuralDisabled} refresh={refresh}/>}
      <QuestionImages onPendingChange={onPendingChange} key={`${question.id}/images`} examId={examId} questionId={question.id} token={token} images={question.images??[]} expectsImage={Boolean(question.expectsImage)} disabled={structuralDisabled} refresh={refresh}><TextField session={session} entity="question" id={question.id} field="text" label="Fragentext" placeholder="Wie lautete die Frage?" limit={6000}/></QuestionImages>
      <section className="answers-section" aria-label="Antworten"><div className="answers-title"><h3>Antwortmöglichkeiten</h3></div><p className="field-description">Eine Antwort als richtig markieren. Wenn ihr unsicher seid, bleibt die Auswahl frei.</p><p className="field-description desktop-only">Tab springt zum nächsten Textfeld. Esc wechselt zur normalen Tab-Reihenfolge.</p>
      {orderedAnswers.map((answer,index)=><section className={`answer-editor ${question.correctAnswerId===answer.id?'is-correct':''}`} key={answer.id}>
        <div className="answer-heading"><label><input type="radio" aria-label={`Antwort ${String.fromCharCode(65+index)} als richtig markieren`} name={`correct-${question.id}`} disabled={structuralDisabled} checked={question.correctAnswerId===answer.id} onChange={()=>mutation.mutate({kind:'correct',answerId:answer.id})}/><span className="answer-letter">{String.fromCharCode(65+index)}</span>{question.correctAnswerId===answer.id&&<span className="correct-pill">Richtig</span>}</label><Group gap={4}>{question.correctAnswerId===answer.id&&<Button variant="subtle" color="gray" size="compact-xs" disabled={structuralDisabled} onClick={()=>mutation.mutate({kind:'correct',answerId:null})} aria-label="Richtige Antwort abwählen" title="Auswahl aufheben"><X size={13}/></Button>}<Button variant="subtle" color="gray" size="compact-md" disabled={structuralDisabled||question.answers.length<=1} onClick={()=>setRemoveId(answer.id)} aria-label={`Antwort ${String.fromCharCode(65+index)} entfernen`}><Trash2 size={15}/></Button></Group></div>
        <TextField session={session} entity="answer" id={answer.id} field="text" label={`Antwort ${String.fromCharCode(65+index)} – Text`} placeholder="Antwort ergänzen …" compact/>
        <OptionalField key={answer.id} doc={session.doc} name={fragmentName('answer',answer.id,'hint')} label="Antworthinweis" description="Warum ist genau diese Antwort richtig oder falsch? Das Feedback bleibt mit dieser Antwort verknüpft."><TextField session={session} entity="answer" id={answer.id} field="hint" label={`Antworthinweis zu Antwort ${String.fromCharCode(65+index)}`} placeholder="Begründung zu dieser Antwort …" compact/></OptionalField>
      </section>)}
      <Group mt="md" justify="space-between"><Button variant="subtle" leftSection={<Plus size={16}/>} disabled={structuralDisabled||question.answers.length>=20} onClick={()=>mutation.mutate({kind:'add'})}>Antwort hinzufügen</Button><Button variant="subtle" color="gray" disabled={structuralDisabled||question.correctAnswerId===null} onClick={()=>mutation.mutate({kind:'correct',answerId:null})}>Auswahl aufheben</Button></Group></section>
      <section className="question-details"><h3>Mehr Kontext</h3><OptionalField key={`${question.id}/hint`} doc={session.doc} name={fragmentName('question',question.id,'hint')} label="Fragenhinweis" description="Ein kleiner Denkanstoß, der beim Lösen der Frage hilft, ohne die Lösung direkt zu verraten."><TextField session={session} entity="question" id={question.id} field="hint" label="Fragenhinweis" placeholder="Ein hilfreicher Hinweis …" compact/></OptionalField><OptionalField key={`${question.id}/comment`} doc={session.doc} name={fragmentName('question',question.id,'comment')} label="Erklärung zur Lösung" description="Erklärt hier den Lösungsweg oder die fachliche Begründung. Anders als der Hinweis darf die Erklärung die Lösung enthalten."><TextField session={session} entity="question" id={question.id} field="comment" label="Erklärung" placeholder="Warum ist diese Lösung richtig?" compact/></OptionalField></section>
    </div>}
    <Modal opened={exportOpen} onClose={()=>setExportOpen(false)} title="Für OpenMultipleChoice exportieren" size="lg"><p className="help-copy">Die Datei kann in OpenMultipleChoice (OMC) importiert werden.</p>{versions.length>1&&<Radio.Group label="Umfang" value={scope==='unique'?'unique':'version'} onChange={value=>{setScope(value);setExported(null);}}><Stack><Radio value="unique" label="Alle Versionen zusammen" description="Fragen aus allen vorhandenen Versionen, nach Version und Fragennummer sortiert." disabled={exporter.isPending}/><Radio value="version" label="Nur eine Klausurversion" description="Nur die Fragen dieser Version, in der Reihenfolge auf dem Klausurbogen." disabled={exporter.isPending}/></Stack>{scope!=='unique'&&<Select label="Klausurversion" mt="sm" data={versions.map(v=>({value:v,label:`Version ${v}`}))} value={exportVersion} disabled={exporter.isPending} onChange={v=>{setExportVersion(v as Version);setExported(null);}}/>}</Radio.Group>}
<div className="export-note"><p>Versionen, Fragennummern und Arbeitsstände werden nicht von OMC übernommen. Fragen mit Fragentext werden aufgenommen (ggf. mit Warnhinweis); leere Fragen und Fragen ohne Fragentext werden ausgelassen.</p></div><Button loading={exporter.isPending} disabled={!session?.online||session.status!=='Gespeichert'||pendingWrites>0} leftSection={<FileCheck2 size={17}/>} onClick={()=>exporter.mutate()}>Inhalte prüfen & Datei vorbereiten</Button>{exporter.error&&<Alert mt="md" color="red" role="alert">{exporter.error.message}</Alert>}{exported&&<section className="export-result">{exported.excludedEmpty>0&&<p>{exported.excludedEmpty} leere Fragen ausgelassen.</p>}<h3>{!exported.archive?'Keine exportierbaren Fragen':exported.archive.questions.length===1?'1 Frage vorbereitet':`${exported.archive.questions.length} Fragen vorbereitet`}</h3><Stack gap="sm" mt="sm">{exported.includedIncomplete.length>0&&<Alert color="yellow" title={`Unvollständig, aber aufgenommen (${exported.includedIncomplete.length})`}><ul>{exported.includedIncomplete.map((item,i)=><li key={i}><strong>{item.label}:</strong> {item.reasons.join(' · ')}</li>)}</ul></Alert>}{exported.excludedIncomplete.length>0&&<Alert color="red" title={`Unvollständig und nicht aufgenommen (${exported.excludedIncomplete.length})`}><ul>{exported.excludedIncomplete.map((item,i)=><li key={i}><strong>{item.label}:</strong> {item.reasons.join(' · ')}</li>)}</ul></Alert>}{exported.includedIncomplete.length===0&&exported.excludedIncomplete.length===0&&<p>Keine unvollständigen Angaben gefunden.</p>}</Stack>{exported.archive?<><Button mt="md" fullWidth leftSection={<Download size={17}/>} onClick={download}>OMC-Archiv herunterladen</Button><p className="muted">Die Datei enthält diesen Stand. Spätere Änderungen verändern sie nicht.</p></>:<p className="muted">Ergänze mindestens einen Fragentext, damit Fragen exportiert werden können.</p>}</section>}</Modal>
    <Modal opened={removeId!==null} onClose={()=>setRemoveId(null)} title="Antwort entfernen?"><p>Die Antwort wird aus der Frage entfernt. Eine Markierung als richtige Antwort wird aufgehoben. Die übrigen Antworten bleiben erhalten.</p><Group justify="flex-end"><Button variant="default" onClick={()=>setRemoveId(null)}>Behalten</Button><Button color="red" disabled={structuralDisabled} onClick={()=>{if(removeId)mutation.mutate({kind:'remove',answerId:removeId});setRemoveId(null);}}>Antwort entfernen</Button></Group></Modal>
  </>;
}
