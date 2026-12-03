// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost:3000/"}
import 'fake-indexeddb/auto';
import { StrictMode } from 'react';
import { archiveSchema } from '../src/omc/archive.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WebSocket from 'ws';
import type { Editor } from '@tiptap/core';
import * as Y from 'yjs';
import { fragmentName } from '../src/domain/exam.js';
import { App } from '../src/client/app.js';
import { openSqlite, migrate } from '../src/storage/database.js';
import { WorkbookStore } from '../src/storage/workbook.js';
import { createApp } from '../src/server/app.js';
let db:ReturnType<typeof openSqlite>,server:Awaited<ReturnType<typeof createApp>>;
const realFetch=globalThis.fetch;
const sockets:WebSocket[]=[];
beforeEach(async()=>{
  sockets.length=0;
  localStorage.clear();window.history.replaceState(null,'','/');
  Object.defineProperty(window,'matchMedia',{configurable:true,value:vi.fn((query:string)=>({matches:query.includes('prefers-reduced-motion') || query==='(max-width: 650px)',media:query,onchange:null,addListener:vi.fn(),removeListener:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn(),dispatchEvent:vi.fn()}))});
  vi.stubGlobal('ResizeObserver',class{observe(){}unobserve(){}disconnect(){}});
  Element.prototype.scrollIntoView=vi.fn();
  Range.prototype.getClientRects=()=>[] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect=()=>new DOMRect();
  db=openSqlite(':memory:');await migrate(db);server=await createApp(new WorkbookStore(db),{origin:'http://localhost:3000'});
  const address=await server.listen({host:'127.0.0.1',port:0});
  vi.stubGlobal('WebSocket',class extends WebSocket{
    constructor(url:string){super(url.replace('ws://localhost:3000',address.replace('http:','ws:')),{origin:'http://localhost:3000'});sockets.push(this);}
  });
  vi.stubGlobal('fetch',async(input:string|URL|Request,init?:RequestInit)=>{
    const url=String(input);
    if(!url.startsWith('/api/'))return realFetch(input,init);
    const response=await server.inject({method:(init?.method??'GET') as 'GET'|'POST',url,headers:init?.headers as Record<string,string>,payload:init?.body as string|undefined});
    return new Response(response.body,{status:response.statusCode,headers:{'Content-Type':'application/json'}});
  });
});
afterEach(async()=>{cleanup();await server?.close();await db?.close();vi.unstubAllGlobals();localStorage.clear();});
function editor(label:string):Editor{return (screen.getByRole('textbox',{name:label}) as HTMLElement&{editor:Editor}).editor;}
it('creates, collaboratively edits, keeps focus during metadata refresh, saves, reopens and prepares an export',async()=>{
  const user=userEvent.setup();const view=render(<StrictMode><App/></StrictMode>);
  await user.type(await screen.findByRole('textbox',{name:'Klausurname'}),'Review-Klausur');
  await user.click(screen.getByRole('radio',{name:'Nein, nur eine'}));
  await user.click(screen.getByRole('checkbox',{name:'Die Klausur enthält Fallbeschreibungen'}));
  await user.click(screen.getByRole('button',{name:'Klausur anlegen'}));
  const dialog=await screen.findByRole('dialog',{name:'Eure Klausur ist angelegt'});
  const link=within(dialog).getByRole('textbox',{name:'Gemeinsamer Bearbeitungslink'}) as HTMLInputElement;
  expect(link.value).toMatch(/\/exam\/[a-f0-9-]{36}#[A-Za-z0-9_-]{43}$/);
  const editPath=new URL(link.value).pathname+new URL(link.value).hash;
  await user.click(within(dialog).getByRole('button',{name:'Schließen'}));
  const start=await screen.findByRole('button',{name:'Frage 1 bearbeiten'});
  await waitFor(()=>expect((start as HTMLButtonElement).disabled).toBe(false),{timeout:4000});await user.click(start);
  const stemField=await screen.findByRole('textbox',{name:'Fragentext'});
  expect(screen.getAllByRole('button',{name:'Unterstrichen'}).length).toBeGreaterThan(0);
  stemField.focus();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('textbox',{name:'Antwort A – Text'}));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('textbox',{name:'Antwort B – Text'}));
  await user.tab({shift:true});
  expect(document.activeElement).toBe(screen.getByRole('textbox',{name:'Antwort A – Text'}));
  await user.keyboard('{Escape}');
  await user.tab();
  expect(document.activeElement).toBe(screen.getAllByText('Antworthinweis',{selector:'summary'})[0]);
  await act(async()=>{
    editor('Fragentext').commands.insertContent('<p>Welche Aussage ist <strong>nicht</strong> <u>richtig</u>?</p>');
    editor('Antwort A – Text').commands.insertContent('Eine Antwort');
    editor('Antwort B – Text').commands.insertContent('Andere Antwort');
    editor('Antwort C – Text').commands.insertContent('Antwort drei');
    editor('Antwort D – Text').commands.insertContent('Antwort vier');
    editor('Antwort E – Text').commands.insertContent('Antwort fünf');
  });
  await user.click(screen.getByRole('radio',{name:'Antwort B als richtig markieren'}));
  await waitFor(()=>expect((screen.getByRole('radio',{name:'Antwort B als richtig markieren'}) as HTMLInputElement).checked).toBe(true));
  await screen.findByText('Gespeichert',{exact:true},{timeout:4000});
  await user.click(screen.getAllByText('Antworthinweis',{exact:true})[0]!);
  await screen.findByRole('textbox',{name:'Antworthinweis zu Antwort A'});
  await act(async()=>{editor('Antworthinweis zu Antwort A').commands.insertContent('Hinweis zu A');});
  await user.click(screen.getByText('Fallbeschreibung',{selector:'summary'}));
  await user.click(await screen.findByRole('button',{name:'Anlegen'}));
  await screen.findByRole('textbox',{name:'Fallbeschreibung'});
  await act(async()=>{editor('Fallbeschreibung').commands.insertContent('Ein gemeinsamer Fall.');});
  await screen.findByText('Gespeichert',{exact:true},{timeout:4000});
  const field=screen.getByRole('textbox',{name:'Fragentext'});field.focus();
  const [,examId]=new URL(`http://localhost:3000${editPath}`).pathname.split('/').slice(1);
  const token=editPath.split('#')[1]!;
  const read=(await server.inject({url:`/api/exams/${examId}`,headers:{authorization:`Bearer ${token}`}})).json();
  const question=read.questions[0];
  const fetchApi=globalThis.fetch;
  vi.stubGlobal('fetch',(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    if(String(input)===`/api/exams/${examId}` && init?.method==='GET')
      return Promise.resolve(Response.json({message:'Vorübergehend nicht erreichbar'},{status:503}));
    return fetchApi(input,init);
  });
  await act(async()=>{const response=await server.inject({method:'POST',url:`/api/exams/${examId}/questions/${question.id}/answers`,headers:{authorization:`Bearer ${token}`},payload:{revision:question.revision,operation:{kind:'add'}}});expect(response.statusCode).toBe(200);});
  const retry=await screen.findByRole('button',{name:'Übersicht erneut laden'});
  expect(screen.getByRole('textbox',{name:'Fragentext'})).toBe(field);
  expect(document.activeElement).toBe(field);
  vi.stubGlobal('fetch',fetchApi);
  await user.click(retry);
  await screen.findByRole('textbox',{name:'Antwort F – Text'});
  expect(screen.queryByRole('button',{name:'Übersicht erneut laden'})).toBeNull();
  expect(screen.getByRole('textbox',{name:'Fragentext'})).toBe(field);
  await screen.findByText('Gespeichert',{exact:true},{timeout:4000});
  view.unmount();render(<StrictMode><App/></StrictMode>);
  await screen.findByRole('textbox',{name:'Fragentext'});
  await user.click(screen.getByRole('button',{name:'Frage 2, Leer'}));
  expect(screen.queryByRole('textbox',{name:'Fragentext'})).toBeNull();
  expect(screen.getByRole('button',{name:'Frage 2 bearbeiten'})).toBeTruthy();
  const beforeOpening=(await server.inject({url:`/api/exams/${examId}`,headers:{authorization:`Bearer ${token}`}})).json();
  expect(beforeOpening.placements).toHaveLength(1);
  await user.click(screen.getByRole('button',{name:'Frage 1, Vollständig'}));
  await screen.findByRole('textbox',{name:'Fragentext'});
  expect(editor('Fragentext').getText()).toContain('Welche Aussage ist nicht richtig?');
  await screen.findByRole('textbox',{name:'Antworthinweis zu Antwort A'});
  expect(editor('Antworthinweis zu Antwort A').getText()).toContain('Hinweis zu A');
  expect(editor('Fallbeschreibung').getText()).toContain('Ein gemeinsamer Fall.');
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByText('Gespeichert',{exact:true},{timeout:4000});
  const open=screen.getAllByRole('button',{name:'Prüfen & exportieren'}).at(-1)!;await waitFor(()=>expect((open as HTMLButtonElement).disabled).toBe(false));await user.click(open);
  const exportDialog=await screen.findByRole('dialog',{name:'Für OpenMultipleChoice exportieren'});
  await user.click(within(exportDialog).getByRole('button',{name:'Inhalte prüfen & Datei vorbereiten'}));
  await screen.findByText('1 Frage vorbereitet');
  const download=screen.getByRole('button',{name:'OMC-Archiv herunterladen'}) as HTMLButtonElement;
  expect(download.disabled).toBe(false);
  let downloadedBlob:Blob|undefined,downloadedName='';
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn((blob:Blob)=>{downloadedBlob=blob;return 'blob:review-download';})});
  const revoked=vi.fn();Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:revoked});
  const anchor=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){downloadedName=this.download;});
  const scheduled: (() => void)[] = [];
  const realSetTimeout = globalThis.setTimeout;
  const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (typeof fn === 'function' && (delay ?? 0) >= 1000) {
      scheduled.push(() => fn(...args));
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }
    return realSetTimeout(fn, delay, ...args);
  }) as typeof setTimeout);
  await user.click(download);
  timeoutSpy.mockRestore();
  expect(downloadedName).toBe('Review-Klausur.omcarchive.json');expect(downloadedBlob).toBeTruthy();
  const json=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsText(downloadedBlob!);});
  const archive=archiveSchema.parse(JSON.parse(json));expect(archive.questions[0]!.text).toContain('<strong>nicht</strong>');expect(archive.questions[0]!.text).toContain('<u>richtig</u>');
  expect(archive.questions[0]!.answers).toHaveLength(5);
  expect(archive.questions[0]!.answers[0]!.hint).toContain('Hinweis zu A');
  expect(archive.cases[0]!.text).toContain('Ein gemeinsamer Fall.');
  expect(revoked).not.toHaveBeenCalled();
  for (const fn of scheduled) fn();
  expect(revoked).toHaveBeenCalledWith('blob:review-download');anchor.mockRestore();
},25000);

it('restores the last question separately for each version after reload',async()=>{
  const created=(await server.inject({
    method:'POST',url:'/api/exams',payload:{name:'Versionierte Klausur',questionCount:7,versions:['A','B'],hasCases:false},
  })).json();
  window.history.replaceState(null,'',created.editPath);
  const user=userEvent.setup();
  const view=render(<StrictMode><App/></StrictMode>);
  async function chooseVersion(name:string){
    const input=await screen.findByRole('combobox',{name:'Meine Klausurversion'});
    input.focus();
    await user.keyboard('{ArrowDown}');
    const listboxId=input.getAttribute('aria-controls')!;
    const dropdown=document.getElementById(listboxId)!;
    await user.click(within(dropdown).getByText(`Version ${name}`));
  }
  await chooseVersion('A');
  await user.click(screen.getByRole('button',{name:'Frage 3, Leer'}));
  await chooseVersion('B');
  const heading=screen.getByRole('heading',{name:'Frage 01'}).closest('.question-heading')!;
  const scroll=vi.spyOn(heading,'scrollIntoView');
  await user.click(screen.getByRole('button',{name:'Frage 7, Leer'}));
  expect(scroll).toHaveBeenCalledWith({block:'start',behavior:'instant'});
  scroll.mockClear();
  const start=screen.getByRole('button',{name:'Frage 7 bearbeiten'}) as HTMLButtonElement;
  await waitFor(()=>expect(start.disabled).toBe(false));
  await user.click(start);
  const field=await screen.findByRole('textbox',{name:'Fragentext'});
  expect(screen.queryByText('Fallbeschreibung',{selector:'summary'})).toBeNull();
  await act(async()=>{
    sockets.at(-1)!.terminate();
    editor('Fragentext').commands.insertContent('Offline ergänzt');
  });
  await screen.findByText(/Verbindung unterbrochen/);
  await screen.findByText('Gespeichert',{exact:true},{timeout:7000});
  expect(screen.getByRole('textbox',{name:'Fragentext'})).toBe(field);
  expect(screen.getByRole('heading',{name:'Frage 07'})).toBeTruthy();
  expect(scroll).not.toHaveBeenCalled();
  view.unmount();
  const reloaded=render(<StrictMode><App/></StrictMode>);
  await screen.findByRole('heading',{name:'Frage 07'});
  await screen.findByRole('textbox',{name:'Fragentext'});
  expect(editor('Fragentext').getText()).toBe('Offline ergänzt');
  await chooseVersion('A');
  await screen.findByRole('heading',{name:'Frage 03'});
  reloaded.unmount();
  localStorage.setItem(`examsync:questions:${created.exam.id}`,JSON.stringify({A:8,B:7}));
  render(<StrictMode><App/></StrictMode>);
  await screen.findByRole('heading',{name:'Frage 01'});
},20000);

it('offers all four versions after enabling variants during creation',async()=>{
  const user=userEvent.setup();
  render(<StrictMode><App/></StrictMode>);
  await user.type(await screen.findByRole('textbox',{name:'Klausurname'}),'Klausur mit Varianten');
  await user.click(screen.getByRole('radio',{name:'Ja, mehrere'}));
  expect(screen.queryByRole('checkbox',{name:'Version A'})).toBeNull();
  await user.click(screen.getByRole('button',{name:'Klausur anlegen'}));
  const dialog=await screen.findByRole('dialog',{name:'Eure Klausur ist angelegt'});
  await user.click(within(dialog).getByRole('button',{name:'Schließen'}));
  const versionPicker=await screen.findByRole('combobox',{name:'Meine Klausurversion'});
  versionPicker.focus();
  await user.keyboard('{ArrowDown}');
  const dropdown=document.getElementById(versionPicker.getAttribute('aria-controls')!)!;
  expect(within(dropdown).getAllByText(/^Version [A-D]$/).map(option=>option.textContent))
    .toEqual(['Version A','Version B','Version C','Version D']);
});

it('shows sign-in in place of the creation form when OIDC is required',async()=>{
  const fetchApi=globalThis.fetch;
  vi.stubGlobal('fetch',(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    if(String(input)==='/api/creation-auth')return Promise.resolve(Response.json({required:true,signedIn:false}));
    return fetchApi(input,init);
  });
  render(<StrictMode><App/></StrictMode>);
  expect((await screen.findByRole('link',{name:'Anmelden'})).getAttribute('href')).toBe('/api/creation-auth/login');
  expect(screen.queryByRole('textbox',{name:'Klausurname'})).toBeNull();
});

it('links duplicate questions in the shared answer order and keeps the replaced question available',async()=>{
  const created=(await server.inject({method:'POST',url:'/api/exams',payload:{name:'Doppelte Fragen',questionCount:3,versions:['A','B']}})).json();
  const url=`/api/exams/${created.exam.id}`;
  const headers={authorization:`Bearer ${created.editPath.split('#')[1]}`};
  const allocate=async(version:string,number:number)=>(await server.inject({
    method:'POST',url:`${url}/positions`,headers,payload:{version,number},
  })).json().questionId;
  const a=await allocate('A',1),b=await allocate('B',2),alreadyLinked=await allocate('A',3);
  const meta=(await server.inject({url,headers})).json();
  const doc=new Y.Doc();
  function write(entity:'question'|'answer', id:string, value:string){
    const paragraph=new Y.XmlElement('paragraph'),text=new Y.XmlText();
    text.insert(0,value);paragraph.insert(0,[text]);
    doc.getXmlFragment(fragmentName(entity,id,'text')).insert(0,[paragraph]);
  }
  write('question',a,'Welche Aussage ist richtig?');
  write('question',b,'Welche   Aussage ist richtig?');
  write('question',alreadyLinked,'Welche Aussage ist richtig?');
  const answerIds=(id:string)=>meta.questions.find((question:{id:string})=>question.id===id).answers.map((answer:{id:string})=>answer.id) as string[];
  answerIds(a).forEach((id,index)=>write('answer',id,`Option ${index+1}`));
  answerIds(b).forEach((id,index)=>write('answer',id,`Option ${[1,3,4,2,5][index]}`));
  await new WorkbookStore(db).saveDocument(created.exam.id,meta.generation,Y.encodeStateAsUpdate(doc));doc.destroy();
  await server.inject({method:'POST',url:`${url}/questions/${a}/answers`,headers,payload:{revision:0,operation:{kind:'correct',answerId:answerIds(a)[1]}}});
  const positions={source:{version:'A',number:3},position:{version:'B',number:3}};
  const preview=await server.inject({method:'POST',url:`${url}/links/preview`,headers,payload:positions});
  const linked=await server.inject({method:'POST',url:`${url}/links`,headers,payload:{
    ...positions,kind:'link',fingerprint:preview.json().fingerprint,answerOrder:answerIds(alreadyLinked),
  }});
  expect(linked.statusCode).toBe(200);
  localStorage.setItem(`examsync:version:${created.exam.id}`,JSON.stringify('B'));
  localStorage.setItem(`examsync:questions:${created.exam.id}`,JSON.stringify({B:2}));
  window.history.replaceState(null,'',created.editPath);
  const user=userEvent.setup();
  const initial=render(<StrictMode><App/></StrictMode>);
  await user.click(await screen.findByRole('button',{name:'Ausblenden'},{timeout:5000}));
  await screen.findByText('Gespeichert',{exact:true},{timeout:6000});
  initial.unmount();
  render(<StrictMode><App/></StrictMode>);
  await screen.findByText('Gespeichert',{exact:true},{timeout:6000});
  expect(screen.queryByText('Mögliches Duplikat in A/1')).toBeNull();
  await user.click(screen.getByRole('button',{name:'Mit anderer Version verknüpfen'}));
  const modal=within(await screen.findByRole('dialog',{name:'Fragen verknüpfen'}));
  expect(modal.queryByRole('option',{name:'Version A · Frage 3'})).toBeNull();
  await user.selectOptions(modal.getByLabelText('Frage aus anderer Version'),'A/1');
  await user.click(modal.getByRole('button',{name:'Fragen vergleichen'}));
  expect((await modal.findByRole('button',{name:'Fragen verknüpfen'}) as HTMLButtonElement).disabled).toBe(true);
  await user.click(modal.getByRole('radio',{name:'A/1 behalten'}));
  expect(modal.queryByLabelText('Antwort D auf Bogen B')).toBeNull();
  await user.click(modal.getByRole('button',{name:'Fragen verknüpfen'}));
  await screen.findByText(/Gemeinsame Frage mit A\/1/);
  expect((screen.getByRole('radio',{name:'Antwort B als richtig markieren'}) as HTMLInputElement).checked).toBe(true);
  expect(editor('Antwort B – Text').getText()).toBe('Option 2');
  const reference=within(await screen.findByRole('region',{name:'Frühere Fassung'}));
  await reference.findByText('Option 2');
  expect(reference.getAllByRole('listitem').map(item=>item.textContent))
    .toEqual(['Option 1','Option 3','Option 4','Option 2','Option 5']);
  await user.click(reference.getByRole('button',{name:'Vorlage schließen'}));
  expect(screen.queryByRole('region',{name:'Frühere Fassung'})).toBeNull();
  await user.click(screen.getByRole('button',{name:'Frühere Fassung B/2 ansehen'}));
  expect(await screen.findByRole('region',{name:'Frühere Fassung'})).toBeTruthy();
},20000);
