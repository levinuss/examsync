import { Hocuspocus, type Document } from '@hocuspocus/server';
import { WebSocketServer } from 'ws';
import type { FastifyInstance } from 'fastify';
import * as Y from 'yjs';
import { z } from 'zod';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { createHash } from 'node:crypto';
import { documentSizeCloseReason, fragmentName } from '../domain/exam.js';
import { PeerColorPool } from '../domain/peer-colors.js';
import type { CaseRecord, QuestionRecord, WorkbookStore } from '../storage/workbook.js';

const identity = z.string().uuid();
function parseName(name: string) {
  const parts = name.split('/');
  if (parts.length !== 3 || parts[0] !== 'exam') throw new Error('Ungültiges Dokument.');
  return {examId:identity.parse(parts[1]),generation:identity.parse(parts[2])};
}
interface Context { hash: string }
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const SIZE_SAFETY_MARGIN = 64;
const docSizes = new WeakMap<Y.Doc, number>();

function applyWithinLimit(document:Y.Doc, update:Uint8Array, origin?:unknown):boolean {
  let current = docSizes.get(document);
  if (current === undefined) {
    current = Y.encodeStateAsUpdate(document).byteLength;
    docSizes.set(document, current);
  }
  if (current + update.byteLength + SIZE_SAFETY_MARGIN <= MAX_DOCUMENT_BYTES) {
    Y.applyUpdate(document, update, origin);
    docSizes.set(document, current + update.byteLength);
    return true;
  }
  const candidate=new Y.Doc({gc:document.gc});
  try {
    const existing = Y.encodeStateAsUpdate(document);
    Y.applyUpdate(candidate, existing);
    Y.applyUpdate(candidate, update);
    const nextSize = Y.encodeStateAsUpdate(candidate).byteLength;
    if(nextSize > MAX_DOCUMENT_BYTES) {
      docSizes.set(document, existing.byteLength);
      return false;
    }
    // Commit synchronously so two connections cannot both pass against stale state.
    Y.applyUpdate(document, update, origin);
    docSizes.set(document, nextSize);
    return true;
  } finally {candidate.destroy();}
}

export function initializeFields(document:Y.Doc,questions:QuestionRecord[],cases:CaseRecord[]=[]) {
  const fields=new Y.Doc();
  try {
    for(const entry of cases){const name=fragmentName('case',entry.id,'text');if(!document.share.has(name))fields.getXmlFragment(name).insert(0,[new Y.XmlElement('paragraph')]);}
    for(const question of questions) {
      const names=[...(['text','hint','comment'] as const).map(field=>fragmentName('question',question.id,field)),
        ...question.answers.flatMap(answer=>(['text','hint'] as const).map(field=>fragmentName('answer',answer.id,field)))];
      for(const name of names) if(!document.share.has(name)) {
        fields.getXmlFragment(name).insert(0,[new Y.XmlElement('paragraph')]);
      }
    }
    // Empty placeholders are optional when the workbook is already at capacity.
    if(fields.share.size)applyWithinLimit(document,Y.encodeStateAsUpdate(fields));
  } finally {fields.destroy();}
}
export function attachCollaboration(app: FastifyInstance, store: WorkbookStore, origin?: string) {
  let closing = false;
  const tails = new Map<string, Promise<unknown>>();
  const peerColors = new PeerColorPool();
  // All persistence paths serialize per document and capture state inside that
  // queue, so an older asynchronous store cannot overwrite a newer snapshot.
  function persist(document: Document): Promise<number> {
    const name=document.name;
    const result=(tails.get(name) ?? Promise.resolve()).catch(()=>{}).then(async()=>{
      const {examId,generation}=parseName(name);
      const state=Y.encodeStateAsUpdate(document);
      docSizes.set(document, state.byteLength);
      if (state.byteLength > MAX_DOCUMENT_BYTES) throw new Error('Dokument zu groß.');
      return store.saveDocument(examId,generation,state);
    });
    tails.set(name,result);
    void result.finally(()=>{if(tails.get(name)===result) tails.delete(name);}).catch(()=>{});
    return result;
  }
  const core = new Hocuspocus<Context>({
    debounce:600,maxDebounce:1500,unloadImmediately:true,quiet:true,
    maxUnauthenticatedQueueSize:128*1024,maxUnauthenticatedQueueMessages:30,maxPendingDocuments:1,
    async onAuthenticate({documentName,token}) {
      if(!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Ungültiger Bearbeitungslink.');
      const {examId,generation}=parseName(documentName);
      const hash=createHash('sha256').update(token).digest('hex');
      await store.authorizeDocument(examId,hash,generation);
      return {hash};
    },
    async beforeHandleMessage({update}) {
      if(closing) throw new Error('Server wird neu gestartet.');
      if(update.byteLength>1024*1024) throw new Error('Dokument zu groß.');
    },
    async beforeSync({type,payload,document,connection}) {
      // SyncStep2 and Update carry document changes. The receiver subsequently
      // replays the same idempotent Yjs update and sends its usual acknowledgement.
      if((type===1 || type===2) && !connection.readOnly &&
        !applyWithinLimit(document,payload,{source:'connection',connection})) {
        throw Object.assign(new Error(documentSizeCloseReason),{reason:documentSizeCloseReason});
      }
    },
    async onLoadDocument({documentName,document,context}) {
      const {examId,generation}=parseName(documentName);
      const loaded = await store.loadDocument(examId,generation);
      Y.applyUpdate(document,loaded);
      docSizes.set(document, loaded.byteLength);
      const metadata=await store.get(examId,context.hash);initializeFields(document,metadata.questions,metadata.cases);
    },
    async connected({documentName,socketId,connection}) {
      const peer = peerColors.acquire(documentName, socketId);
      connection.sendStateless(JSON.stringify({ type: 'peer-identity', ...peer }));
    },
    async onDisconnect({documentName,socketId}) {
      peerColors.release(documentName, socketId);
    },
    async onStoreDocument({document}) {
      if(closing) return;
      try { await persist(document); }
      catch(error) {document.broadcastStateless(JSON.stringify({type:'save-failed'}));throw error;}
    },
    async onStateless({connection,document,payload}) {
      // Hocuspocus processes each connection's sync frames in order. The barrier
      // follows all its prior updates (including deletes) and acknowledges only
      // after a SQL commit. Newer client edits keep a newer local sequence.
      try {
        const message=z.object({type:z.literal('persist'),requestId:z.string().uuid()}).strict().parse(JSON.parse(payload));
        const revision=await persist(document);
        connection.sendStateless(JSON.stringify({type:'persisted',requestId:message.requestId,revision}));
      } catch (error) {
        app.log.error({ err: error, document: document.name }, 'Failed to persist document on barrier');
        connection.sendStateless(JSON.stringify({type:'save-failed'}));
      }
    },
  });
  const ws=new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
  const upgrade = (request:IncomingMessage,socket:Duplex,head:Buffer) => {
    const expected=origin ?? `http://${request.headers.host}`;
    if(closing || request.url!=='/collaboration' || request.headers.origin!==expected) {
      app.log.warn({ origin: request.headers.origin, expected, url: request.url, closing }, 'Rejected WebSocket upgrade');
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');socket.destroy();return;
    }
    ws.handleUpgrade(request,socket,head,websocket=>{
      const headers=new Headers();
      for(const [key,value] of Object.entries(request.headers)) if(value!==undefined) headers.set(key,Array.isArray(value)?value.join(','):value);
      const client=core.handleConnection(websocket,new Request(new URL('/collaboration',expected),{headers}));
      websocket.on('message',data=>client.handleMessage(new Uint8Array(data as Buffer)));
      websocket.on('close',(code,reason)=>client.handleClose({code,reason:reason.toString()}));
      websocket.on('pong',()=>client.touch());
      websocket.on('error',()=>websocket.close());
    });
  };
  app.server.on('upgrade',upgrade);
  app.addHook('preClose',async()=>{
    closing=true; app.server.off('upgrade',upgrade);
    // Drain accepted message queues before flushing and tearing down documents.
    await Promise.all([...core.documents.values()].flatMap(d=>d.getConnections().map(c=>c.waitForPendingMessages())));
    for(const doc of core.documents.values()) {
      try {
        await core.debouncer.executeNow(`onStoreDocument-${doc.name}`);
        await persist(doc);
      } catch (error) {
        app.log.error({ err: error, document: doc.name }, 'Failed to persist document during shutdown');
      }
    }
    core.closeConnections();
    for(const client of ws.clients) client.terminate();
    await new Promise<void>(resolve=>ws.close(()=>resolve()));
    await Promise.all([...tails.values()]);
  });
  return { core, async persistExam(examId:string) {
    for(const doc of core.documents.values()) if(parseName(doc.name).examId===examId) await persist(doc);
  }, currentDocument(examId:string) {
    for(const doc of core.documents.values()) if(parseName(doc.name).examId===examId) return doc;
  }, async initialize(examId:string,hash:string) {
    const meta=await store.get(examId,hash);
    for(const doc of core.documents.values()) if(parseName(doc.name).examId===examId) initializeFields(doc,meta.questions,meta.cases);
  }, notify(examId:string) {
    for(const doc of core.documents.values()) if(parseName(doc.name).examId===examId) doc.broadcastStateless(JSON.stringify({type:'metadata-changed'}));
  } };
}
