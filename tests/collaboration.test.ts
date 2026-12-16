import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { randomUUID } from 'node:crypto';
import { openSqlite, migrate } from '../src/storage/database.js';
import { WorkbookStore } from '../src/storage/workbook.js';
import { createApp } from '../src/server/app.js';
import { documentName } from '../src/domain/exam.js';
import { SaveState } from '../src/client/save-state.js';

function until<T>(register:(done:(value:T)=>void)=>void,timeout=3000):Promise<T> {
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Event timeout')),timeout);register(value=>{clearTimeout(timer);resolve(value);});});
}
class LocalSocket extends WebSocket {
  constructor(url:string,protocols?:string|string[]) {super(url,protocols,{origin:'http://localhost:3000'});}
}
describe('authenticated live collaboration',()=>{
  let db:ReturnType<typeof openSqlite>,store:WorkbookStore,app:Awaited<ReturnType<typeof createApp>>,url:string;
  const clients:{provider:HocuspocusProvider;socket:HocuspocusProviderWebsocket;doc:Y.Doc}[]=[];
  beforeEach(async()=>{
    db=openSqlite(':memory:');await migrate(db);store=new WorkbookStore(db);app=await createApp(store,{origin:'http://localhost:3000'});
    const address=await app.listen({host:'127.0.0.1',port:0});url=address.replace('http:','ws:')+'/collaboration';
  });
  afterEach(async()=>{
    for(const {provider,socket,doc} of clients.splice(0)) {provider.destroy();socket.destroy();doc.destroy();}
    await app?.close();await db?.close();
  });
  async function exam() {
    const response=await app.inject({method:'POST',url:'/api/exams',payload:{name:'Klausur',questionCount:10,versions:['A']}});
    const created=response.json();
    const token=created.editPath.split('#')[1] as string;
    const meta=await app.inject({url:`/api/exams/${created.exam.id}`,headers:{authorization:`Bearer ${token}`}});
    return {cookie:response.headers['set-cookie']!.toString().split(';')[0]!,id:created.exam.id as string,token,generation:meta.json().generation as string};
  }
  function client(name:string,token:string,doc=new Y.Doc()) {
    const socket=new HocuspocusProviderWebsocket({url,autoConnect:false,WebSocketPolyfill:LocalSocket});
    const provider=new HocuspocusProvider({name,token,document:doc,websocketProvider:socket,flushDelay:false});
    provider.attach();
    const result={provider,socket,doc};clients.push(result);return result;
  }
  async function connect(c:ReturnType<typeof client>) {
    const synced=until<void>(done=>c.provider.on('synced',({state}:{state:boolean})=>{if(state)done();}));
    void c.socket.connect();await synced;
  }
  async function persist(c:ReturnType<typeof client>) {
    const requestId=randomUUID();
    const saved=until<number>(done=>c.provider.on('stateless',({payload}:{payload:string})=>{const msg=JSON.parse(payload);if(msg.type==='persisted' && msg.requestId===requestId)done(msg.revision);}));
    c.provider.sendStateless(JSON.stringify({type:'persist',requestId}));return saved;
  }
  it('disconnects existing editors when the organizer rotates the link',async()=>{
    const e=await exam(),c=client(documentName(e.id,e.generation),e.token);
    await connect(c);
    c.doc.getText('test').insert(0,'retained');await persist(c);
    const closed=until<void>(done=>c.provider.on('disconnect',()=>done()));
    const response=await app.inject({method:'POST',url:'/api/exams/'+e.id+'/manage',headers:{authorization:'Bearer '+e.token,cookie:e.cookie},payload:{action:'rotate',revision:0}});
    expect(response.statusCode).toBe(200);
    await closed;c.socket.disconnect();
    const token=response.json().editPath.split('#')[1];
    const meta=await app.inject({url:'/api/exams/'+e.id,headers:{authorization:'Bearer '+token}});
    const fresh=client(documentName(e.id,meta.json().generation),token);
    await connect(fresh);expect(fresh.doc.getText('test').toString()).toBe('retained');
  });
  it('merges concurrent text, acknowledges committed inserts and deletes, and reloads binary state',async()=>{
    const e=await exam(),name=documentName(e.id,e.generation);
    const a=client(name,e.token),b=client(name,e.token);await Promise.all([connect(a),connect(b)]);
    a.doc.getText('test').insert(0,'α');b.doc.getText('test').insert(0,'β');
    await Promise.all([persist(a),persist(b)]);
    const bytes=await store.loadDocument(e.id,e.generation),stored=new Y.Doc();Y.applyUpdate(stored,bytes);
    expect([...stored.getText('test').toString()].sort()).toEqual(['α','β']);stored.destroy();
    // Sync barriers ensure the deletion reaches SQL before acknowledging it.
    a.doc.getText('test').delete(0,a.doc.getText('test').length);await persist(a);
    const reload=new Y.Doc();Y.applyUpdate(reload,await store.loadDocument(e.id,e.generation));
    expect(reload.getText('test').toString()).toBe('');reload.destroy();
    const c=client(name,e.token);await connect(c);expect(c.doc.getText('test').toString()).toBe('');
  });
  it('rejects a size-crossing update and still saves another collaborator’s edit',async()=>{
    const e=await exam(),name=documentName(e.id,e.generation);
    const seed=new Y.Doc();
    seed.getText('existing').insert(0,'x'.repeat(8*1024*1024-4096));
    await store.saveDocument(e.id,e.generation,Y.encodeStateAsUpdate(seed));seed.destroy();
    const a=client(name,e.token),b=client(name,e.token);
    await Promise.all([connect(a),connect(b)]);
    const denied=until<void>(done=>a.provider.on('close',({event}:{event:{reason:string}})=>{if(event.reason==='Dokument zu groß.')done();}));
    a.doc.getText('oversize').insert(0,'y'.repeat(8192));
    await denied;a.socket.disconnect();
    b.doc.getText('small').insert(0,'saved');
    await persist(b);
    const stored=new Y.Doc();
    Y.applyUpdate(stored,await store.loadDocument(e.id,e.generation));
    expect(stored.getText('oversize').length).toBe(0);
    expect(b.doc.getText('oversize').length).toBe(0);
    expect(stored.getText('small').toString()).toBe('saved');
    expect(stored.getText('existing').length).toBe(8*1024*1024-4096);
    stored.destroy();
  });
  it('rejects wrong secrets and stale document generations',async()=>{
    const e=await exam();
    for(const [name,token] of [[documentName(e.id,e.generation),'x'.repeat(43)],[documentName(e.id,randomUUID()),e.token]]) {
      const c=client(name!,token!);
      const denied=until<void>(done=>c.provider.on('authenticationFailed',()=>done()));
      void c.socket.connect();await denied;expect(c.provider.isSynced).toBe(false);
    }
  });
  it('reports persistence failure without acknowledging and can retry successfully',async()=>{
    const e=await exam(),a=client(documentName(e.id,e.generation),e.token);await connect(a);
    const original=store.saveDocument.bind(store);
    const save=vi.spyOn(store,'saveDocument').mockRejectedValue(new Error('disk unavailable'));
    const failed=until<void>(done=>a.provider.on('stateless',({payload}:{payload:string})=>{if(JSON.parse(payload).type==='save-failed')done();}));
    a.provider.sendStateless(JSON.stringify({type:'persist',requestId:randomUUID()}));await failed;
    save.mockImplementation(original);expect(await persist(a)).toBeGreaterThan(0);save.mockRestore();
  });
  it('resumes offline edits without replay duplication',async()=>{
    const e=await exam(),name=documentName(e.id,e.generation),a=client(name,e.token);await connect(a);
    a.doc.getText('test').insert(0,'eins');await persist(a);
    const disconnected=until<void>(done=>a.provider.on('disconnect',()=>done()));
    a.socket.disconnect();await disconnected;a.doc.getText('test').insert(a.doc.getText('test').length,' zwei');
    await connect(a);await persist(a);
    const reload=new Y.Doc();Y.applyUpdate(reload,await store.loadDocument(e.id,e.generation));
    expect(reload.getText('test').toString()).toBe('eins zwei');reload.destroy();
  });
  it('assigns distinct peer color identities to concurrent connections and reuses released slots',async()=>{
    const e=await exam(),name=documentName(e.id,e.generation);
    const waitIdentity=(c:ReturnType<typeof client>)=>until<{name:string;color:string}>(done=>
      c.provider.on('stateless',({payload}:{payload:string})=>{const msg=JSON.parse(payload);if(msg.type==='peer-identity')done({name:msg.name,color:msg.color});}),
    );
    const a=client(name,e.token),b=client(name,e.token);
    const [idA,idB]=await Promise.all([
      (async()=>{const p=waitIdentity(a);await connect(a);return p;})(),
      (async()=>{const p=waitIdentity(b);await connect(b);return p;})(),
    ]);
    expect(idA.name).not.toBe(idB.name);
    expect(idA.color).not.toBe(idB.color);
    a.socket.disconnect();
    await new Promise(r=>setTimeout(r,100));
    const c=client(name,e.token);
    const idCPromise=waitIdentity(c);
    await connect(c);
    expect((await idCPromise).name).toBe(idA.name);
  });
});
it('keeps newer changes pending after an older save acknowledgement',()=>{
  const state=new SaveState();state.change();state.request('old');state.change();
  expect(state.acknowledge('old')).toBe(true);expect(state.pending).toBe(true);
  state.request('new');state.acknowledge('new');expect(state.pending).toBe(false);
  state.change();state.request('disconnected');state.disconnected();expect(state.acknowledge('disconnected')).toBe(false);expect(state.pending).toBe(true);
});
