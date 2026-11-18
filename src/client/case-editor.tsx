import { useState } from 'react';
import { Alert, Button, Group, Select, TextInput } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { TextField } from './editor.js';
import type { Session } from './use-collaboration.js';
import type { CaseRecord, PlacementRecord, QuestionRecord } from '../storage/workbook.js';
export function CaseEditor({session,examId,token,question,questions,cases,placements,disabled,refresh,onPendingChange}:{session:Session;examId:string;token:string;question:QuestionRecord;questions:QuestionRecord[];cases:CaseRecord[];placements:PlacementRecord[];disabled:boolean;refresh:()=>void;onPendingChange:(delta:number)=>void}) {
  const [expanded,setExpanded]=useState(Boolean(question.caseId)),[name,setName]=useState('Fallbeschreibung');
  const assigned=cases.find(c=>c.id===question.caseId);
  const positions=(caseId:string)=>{const ids=new Set(questions.filter(q=>q.caseId===caseId).map(q=>q.id));return placements.filter(p=>ids.has(p.questionId)).map(p=>p.version==='unversioned'?String(p.number):`${p.version}/${p.number}`).join(', ');};
  const change=useMutation({mutationFn:async(operation:{kind:'new';name:string}|{kind:'attach';caseId:string}|{kind:'detach'})=>{
    const response=await fetch(`/api/exams/${examId}/questions/${question.id}/case`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({revision:question.revision,operation})});if(!response.ok)throw new Error((await response.json()).message);return response.json();
  },onMutate:()=>onPendingChange(1),onSettled:()=>onPendingChange(-1),onSuccess:()=>{setExpanded(true);refresh();},onError:refresh});
  return <section className="case-editor"><details open={expanded||Boolean(assigned)} onToggle={event=>setExpanded(event.currentTarget.open)}><summary>Fallbeschreibung<span className="muted">Optional</span></summary><div className="case-content">
    {assigned?<><p className="case-scope"><strong>{assigned.name}</strong> · Fragen {positions(assigned.id)}. Änderungen gelten für alle zugeordneten Fragen.</p><TextField session={session} entity="case" id={assigned.id} field="text" label="Fallbeschreibung" placeholder="Gemeinsame Fallbeschreibung …" limit={4000}/><Button size="sm" variant="subtle" color="gray" disabled={disabled||change.isPending} onClick={()=>change.mutate({kind:'detach'})}>Von dieser Frage lösen</Button></>:<><p className="field-description">Eine Fallbeschreibung kann von mehreren Fragen verwendet werden.</p>{cases.length>0&&<Select label="Vorhandene Fallbeschreibung verwenden" placeholder="Fall auswählen" disabled={disabled||change.isPending} value={null} data={cases.map(c=>({value:c.id,label:`${c.name}${positions(c.id)?` · ${positions(c.id)}`:''}`}))} onChange={value=>{if(value)change.mutate({kind:'attach',caseId:value});}}/>}<Group mt="sm" align="flex-end"><TextInput label="Neue Fallbeschreibung" value={name} maxLength={120} onChange={event=>setName(event.currentTarget.value)}/><Button variant="outline" disabled={disabled||!name.trim()} loading={change.isPending} onClick={()=>change.mutate({kind:'new',name})}>Anlegen</Button></Group></>}
    {change.error&&<Alert mt="sm" color="red" role="alert">{change.error.message}</Alert>}</div></details></section>;
}
