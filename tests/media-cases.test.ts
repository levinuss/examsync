import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { randomBytes } from 'node:crypto';
import * as Y from 'yjs';
import { openSqlite, migrate } from '../src/storage/database.js';
import { WorkbookStore } from '../src/storage/workbook.js';
import { createApp } from '../src/server/app.js';
import { MAX_IMAGE_BYTES, MAX_STORED_IMAGE_BYTES } from '../src/server/media.js';
import { fragmentName } from '../src/domain/exam.js';
let db:ReturnType<typeof openSqlite>,store:WorkbookStore,app:Awaited<ReturnType<typeof createApp>>,root:string;
beforeEach(async()=>{root=mkdtempSync(join(tmpdir(),'examsync-media-'));db=openSqlite(':memory:');await migrate(db);store=new WorkbookStore(db);app=await createApp(store,{mediaRoot:root});});
afterEach(async()=>{await app.close();await db.close();rmSync(root,{recursive:true,force:true});});
async function exam(){const response=(await app.inject({method:'POST',url:'/api/exams',payload:{name:'Klausur',questionCount:3,versions:['A','B']}}));const created=response.json();const headers={cookie:response.headers['set-cookie']!.toString().split(';')[0]!,authorization:`Bearer ${created.editPath.split('#')[1]}`};const questionId=(await app.inject({method:'POST',url:`/api/exams/${created.exam.id}/positions`,headers,payload:{version:'A',number:1}})).json().questionId;return {id:created.exam.id as string,headers,questionId:questionId as string};}
async function metadata(e:Awaited<ReturnType<typeof exam>>){return (await app.inject({url:`/api/exams/${e.id}`,headers:e.headers})).json();}
function multipart(bytes:Buffer,mime='image/png'){const boundary='examsync-file-boundary';return {headers:{'content-type':`multipart/form-data; boundary=${boundary}`},payload:Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="image.png"\r\nContent-Type: ${mime}\r\n\r\n`),bytes,Buffer.from(`\r\n--${boundary}--\r\n`)])};}
async function upload(e:Awaited<ReturnType<typeof exam>>,bytes:Buffer,mime?:string){const form=multipart(bytes,mime);return app.inject({method:'POST',url:`/api/exams/${e.id}/questions/${e.questionId}/images`,headers:{...e.headers,...form.headers},payload:form.payload});}
it('validates raster content, protects image access, embeds bytes, and excludes blank questions',async()=>{
 const e=await exam(),other=await exam();
 const png=await sharp({create:{width:4,height:3,channels:3,background:'#345678'}}).png().toBuffer();
 const uploaded=await upload(e,png,'application/octet-stream');expect(uploaded.statusCode).toBe(201);
 const imageId=uploaded.json().id,url=`/api/exams/${e.id}/images/${imageId}`;
 expect((await app.inject({url})).statusCode).toBe(404);
 expect((await app.inject({url,headers:other.headers})).statusCode).toBe(404);
 expect((await app.inject({url:`/api/exams/${other.id}/images/${imageId}`,headers:other.headers})).statusCode).toBe(404);
 const served=await app.inject({url,headers:e.headers});expect(served.statusCode).toBe(200);expect(served.headers['content-type']).toContain('image/png');expect(served.headers['cache-control']).toBe('no-store');expect((await sharp(served.rawPayload).metadata()).width).toBe(4);
 const meta=await metadata(e);expect(meta.questions[0].images[0]).not.toHaveProperty('storageKey');
 await app.inject({method:'POST',url:`/api/exams/${e.id}/positions`,headers:e.headers,payload:{version:'A',number:2}});
 const exported=await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{version:'A',includeIncomplete:true}});
 expect(exported.statusCode).toBe(200);expect(exported.json().excludedEmpty).toBe(2);expect(exported.json().missing).toEqual([2,3]);expect(exported.json().archive.questions).toHaveLength(1);
 expect(Buffer.from(exported.json().archive.questions[0].images[0].base64.split(',')[1],'base64')).toEqual(served.rawPayload);
 expect((await app.inject({url:`/data/media/${readdirSync(root)[0]}`})).statusCode).toBe(404);
 const removed=await app.inject({method:'DELETE',url,headers:e.headers});expect(removed.statusCode).toBe(204);
 expect((await app.inject({url,headers:e.headers})).statusCode).toBe(404);
 const empty=await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{}});expect(empty.statusCode).toBe(422);expect(empty.json().message).toContain('keine Fragen mit Inhalt');
 const undo=await app.inject({method:'POST',url:`/api/exams/${e.id}/undo-removal`,headers:e.headers,payload:{key:removed.headers['x-undo-key']}});
 expect(undo.statusCode).toBe(200);
 expect((await app.inject({url,headers:e.headers})).rawPayload).toEqual(served.rawPayload);
});
it('exports a large stored PNG as an upload-sized JPEG while keeping the original',async()=>{
 const e=await exam();
 const width=1024,height=1024;
 const png=await sharp(randomBytes(width*height*3),{raw:{width,height,channels:3}}).png().toBuffer();
 const response=await upload(e,png);
 expect(response.statusCode).toBe(201);
 expect(response.json().sizeBytes).toBeGreaterThan(2*1024*1024);
 const exported=await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{includeIncomplete:true}});
 expect(exported.statusCode).toBe(200);
 const [mime,base64]=exported.json().archive.questions[0].images[0].base64.split(',');
 const bytes=Buffer.from(base64,'base64');
 expect(mime).toBe('data:image/jpeg;base64');
 expect(bytes.length).toBeLessThanOrEqual(2_000_000);
 expect(await sharp(bytes).metadata()).toMatchObject({format:'jpeg',width,height});
 const original=await app.inject({url:`/api/exams/${e.id}/images/${response.json().id}`,headers:e.headers});
 expect(original.rawPayload).toEqual(png);
});
it('rejects disguised SVG, corrupted files and oversized uploads without storing them',async()=>{
 const e=await exam();
 for(const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),Buffer.from('not an image'),Buffer.from([137,80,78,71,13,10,26,10])])expect((await upload(e,bytes)).statusCode).toBe(400);
 const oversized=await upload(e,Buffer.alloc(MAX_IMAGE_BYTES+1));
 expect(oversized.statusCode).toBe(413);
 expect(oversized.json().message).toContain('20 MB');
 expect(readdirSync(root)).toEqual([]);
});
it('keeps high-detail JPEGs compact as JPEG without PNG size inflation',async()=>{
 const e=await exam();
 const width=2400,height=1800;
 const jpeg=await sharp(randomBytes(width*height*3),{raw:{width,height,channels:3}}).blur(1.5).jpeg({quality:85}).toBuffer();
 const response=await upload(e,jpeg,'image/jpeg');
 expect(response.statusCode).toBe(201);
 expect(response.json().mimeType).toBe('image/jpeg');
 expect(response.json().sizeBytes).toBeLessThan(2_000_000);
 const served=await app.inject({url:`/api/exams/${e.id}/images/${response.json().id}`,headers:e.headers});
 expect(served.statusCode).toBe(200);
 expect(served.headers['content-type']).toContain('image/jpeg');
 const exported=await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{includeIncomplete:true}});
 expect(exported.statusCode).toBe(200);
 const [mime]=exported.json().archive.questions[0].images[0].base64.split(',');
 expect(mime).toBe('data:image/jpeg;base64');
});
it('falls back to JPEG when a large PNG exceeds the stored PNG size limit',async()=>{
 const e=await exam();
 const width=2400,height=1800;
 const png=await sharp(randomBytes(width*height*3),{raw:{width,height,channels:3}}).blur(1.5).png().toBuffer();
 expect(png.length).toBeGreaterThan(MAX_STORED_IMAGE_BYTES);
 expect(png.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
 const response=await upload(e,png,'image/png');
 expect(response.statusCode).toBe(201);
 expect(response.json().mimeType).toBe('image/jpeg');
 expect(response.json().sizeBytes).toBeLessThanOrEqual(MAX_STORED_IMAGE_BYTES);
 const exported=await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{includeIncomplete:true}});
 expect(exported.statusCode).toBe(200);
 const [mime]=exported.json().archive.questions[0].images[0].base64.split(',');
 expect(mime).toBe('data:image/jpeg;base64');
});
it('caps concurrent image uploads and removes files whose metadata insertion fails',async()=>{
 const e=await exam(),png=await sharp({create:{width:1,height:1,channels:3,background:'#112233'}}).png().toBuffer();
 const responses=await Promise.all(Array.from({length:9},()=>upload(e,png)));
 expect(responses.filter(r=>r.statusCode===201)).toHaveLength(8);expect(responses.filter(r=>r.statusCode===400)).toHaveLength(1);
 expect(readdirSync(root)).toHaveLength(8);expect((await metadata(e)).questions[0].images).toHaveLength(8);
});
it('shares a case across questions, rejects stale and cross-exam associations, and exports valid references',async()=>{
 const e=await exam(),other=await exam();
 const second=(await app.inject({method:'POST',url:`/api/exams/${e.id}/positions`,headers:e.headers,payload:{version:'A',number:2}})).json().questionId;
 const change=(questionId:string,revision:number,operation:unknown)=>app.inject({method:'POST',url:`/api/exams/${e.id}/questions/${questionId}/case`,headers:e.headers,payload:{revision,operation}});
 const created=await change(e.questionId,0,{kind:'new',name:'Fall 1'});expect(created.statusCode).toBe(200);const caseId=created.json().caseId;
 expect((await change(second,0,{kind:'attach',caseId})).statusCode).toBe(200);
 expect((await change(e.questionId,0,{kind:'detach'})).statusCode).toBe(409);
 expect((await app.inject({method:'POST',url:`/api/exams/${other.id}/questions/${other.questionId}/case`,headers:other.headers,payload:{revision:0,operation:{kind:'attach',caseId}}})).statusCode).toBe(404);
 const meta=await metadata(e),doc=new Y.Doc();Y.applyUpdate(doc,await store.loadDocument(e.id,meta.generation));
 for(const [entity,id,value] of [['case',caseId,'Gemeinsame Fallbeschreibung'],['question',e.questionId,'Erste Frage'],['question',second,'Zweite Frage']] as const){const p=new Y.XmlElement('paragraph'),t=new Y.XmlText();t.insert(0,value);p.insert(0,[t]);doc.getXmlFragment(fragmentName(entity,id,'text')).insert(0,[p]);}
 await store.saveDocument(e.id,meta.generation,Y.encodeStateAsUpdate(doc));doc.destroy();
 const exported=(await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{version:'A',includeIncomplete:true}})).json();
 expect(exported.archive.cases).toHaveLength(1);expect(exported.archive.cases[0].text).toContain('Gemeinsame Fallbeschreibung');expect(exported.archive.questions.every((q:{case_id:number})=>q.case_id===exported.archive.cases[0].id)).toBe(true);
 expect((await change(second,1,{kind:'detach'})).statusCode).toBe(200);
 const after=await metadata(e);expect(after.cases).toHaveLength(1);expect(after.questions.find((q:{id:string})=>q.id===second).caseId).toBeNull();
});
it('tracks expectsImage flag and warns or excludes missing expected images on export',async()=>{
 const e=await exam();
 const meta=await metadata(e);
 const q=meta.questions[0],doc=new Y.Doc();
 for(const [entity,id,value] of [['question',q.id,'Was zeigt das Bild?'],['answer',q.answers[0].id,'A'],['answer',q.answers[1].id,'B'],['answer',q.answers[2].id,'C'],['answer',q.answers[3].id,'D'],['answer',q.answers[4].id,'E']] as const){
   const p=new Y.XmlElement('paragraph'),t=new Y.XmlText();t.insert(0,value);p.insert(0,[t]);doc.getXmlFragment(fragmentName(entity,id,'text')).insert(0,[p]);
 }
 await store.saveDocument(e.id,meta.generation,Y.encodeStateAsUpdate(doc));doc.destroy();
 await app.inject({method:'POST',url:`/api/exams/${e.id}/questions/${q.id}/answers`,headers:e.headers,payload:{revision:0,operation:{kind:'correct',answerId:q.answers[0].id}}});
 const toggled=await app.inject({method:'POST',url:`/api/exams/${e.id}/questions/${q.id}/expects-image`,headers:e.headers,payload:{expectsImage:true}});
 expect(toggled.statusCode).toBe(200);
 expect((await metadata(e)).questions[0].expectsImage).toBe(true);
 const exported=(await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{}})).json();
 expect(exported.archive.questions).toHaveLength(1);
 expect(exported.includedIncomplete).toHaveLength(1);
 expect(exported.includedIncomplete[0].reasons).toContain('Bild fehlt noch');
 const png=await sharp({create:{width:2,height:2,channels:3,background:'#345678'}}).png().toBuffer();
 expect((await upload(e,png)).statusCode).toBe(201);
 const afterUpload=(await app.inject({method:'POST',url:`/api/exams/${e.id}/export`,headers:e.headers,payload:{}})).json();
 expect(afterUpload.includedIncomplete).toHaveLength(0);
});
