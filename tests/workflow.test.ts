import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openSqlite, openPostgres, migrate, type DatabaseHandle } from '../src/storage/database.js';
import { WorkbookStore } from '../src/storage/workbook.js';
import { fragmentName } from '../src/domain/exam.js';
import { createApp, hashCapability } from '../src/server/app.js';

for (const dialect of ['sqlite','postgres'] as const) {
  describe.skipIf(dialect === 'postgres' && !process.env.TEST_DATABASE_URL)(`${dialect} accountless workflow`, () => {
    let folder: string, path: string, db: DatabaseHandle, app: Awaited<ReturnType<typeof createApp>>;
    let pgAdmin: Pool | undefined, pgSchema: string, pgUrl: string;
    beforeEach(async () => {
      if (dialect === 'sqlite') {
        folder = mkdtempSync(join(tmpdir(),'examsync-test-')); path = join(folder,'test.sqlite'); db = openSqlite(path);
      } else {
        pgAdmin = new Pool({connectionString:process.env.TEST_DATABASE_URL});
        pgSchema = `examsync_test_${randomUUID().replaceAll('-','')}`;
        await pgAdmin.query(`CREATE SCHEMA ${pgSchema}`);
        const url = new URL(process.env.TEST_DATABASE_URL!);
        url.searchParams.set('options', `-c search_path=${pgSchema}`); pgUrl = url.toString(); db = openPostgres(pgUrl);
      }
      await migrate(db); await migrate(db);
      app = await createApp(new WorkbookStore(db), {origin:'http://localhost:3000',staticRoot:join(process.cwd(),'dist/client')});
    });
    afterEach(async () => {
      await app?.close(); await db?.close();
      if (folder) rmSync(folder,{recursive:true,force:true});
      if(pgAdmin) { await pgAdmin.query(`DROP SCHEMA ${pgSchema} CASCADE`); await pgAdmin.end(); }
    });
    async function create(versions: string[] = ['A','B']) {
      const response = await app.inject({method:'POST',url:'/api/exams',payload:{name:'Pharmakologie',questionCount:40,versions}});
      expect(response.statusCode).toBe(201);
      return response.json() as {exam:{id:string};editPath:string};
    }
    const auth = (path:string) => ({authorization:`Bearer ${path.split('#')[1]}`});
    it('serves the built app and deep links while keeping unknown API routes private', async () => {
      const home=await app.inject({url:'/'});
      expect(home.statusCode).toBe(200);
      expect(home.headers['content-type']).toContain('text/html');
      const deep=await app.inject({url:`/exam/${randomUUID()}?ref=shared-link`});
      expect(deep.statusCode).toBe(200);
      expect(deep.body).toContain('lang="de"');
      const unknown=await app.inject({url:'/api/not-a-route'});
      expect(unknown.statusCode).toBe(404);
    });
    it('renders Open Graph link preview metadata with the exam name for existing exam links', async () => {
      const created = await app.inject({
        method: 'POST',
        url: '/api/exams',
        payload: { name: 'Innere "A&B" <script>alert(1)</script> $$ $&', questionCount: 10, versions: ['unversioned'] },
      });
      expect(created.statusCode).toBe(201);
      const { exam, editPath } = created.json() as { exam: { id: string }; editPath: string };
      const escapedTitle = 'Innere &quot;A&amp;B&quot; &lt;script&gt;alert(1)&lt;/script&gt; $$ $&amp; · ExamSync';

      const valid = await app.inject({ url: `/exam/${exam.id}` });
      expect(valid.statusCode).toBe(200);
      expect(valid.headers['content-type']).toContain('text/html');
      expect(valid.headers['content-type']).toContain('utf-8');
      expect(valid.body).toContain(`<title>${escapedTitle}</title>`);
      expect(valid.body).toContain(`<meta property="og:title" content="${escapedTitle}">`);
      expect(valid.body).toContain('<meta property="og:description" content="Klausur gemeinsam auf ExamSync rekonstruieren.">');
      expect(valid.body).toContain('<meta property="og:site_name" content="ExamSync">');
      expect(valid.body).not.toContain('<script>alert(1)</script>');
      expect(valid.body).not.toContain(editPath.split('#')[1]!);

      const upper = await app.inject({ url: `/exam/${exam.id.toUpperCase()}` });
      expect(upper.statusCode).toBe(200);
      expect(upper.body).toContain(`<meta property="og:title" content="${escapedTitle}">`);

      const head = await app.inject({ method: 'HEAD', url: `/exam/${exam.id}` });
      expect(head.statusCode).toBe(200);
      expect(head.headers['content-type']).toContain('text/html');

      const missing = await app.inject({ url: `/exam/${randomUUID()}` });
      expect(missing.statusCode).toBe(200);
      expect(missing.body).toContain('<title>ExamSync · Gemeinsam rekonstruieren</title>');
      expect(missing.body).toContain('<meta property="og:title" content="ExamSync · Gemeinsam rekonstruieren">');
      expect(missing.body).not.toContain('Innere');

      const malformed = await app.inject({ url: '/exam/not-a-uuid' });
      expect(malformed.statusCode).toBe(404);

      await db.transaction(async c => {
        await c.query('UPDATE exams SET deleted_at = ? WHERE id = ?', [new Date().toISOString(), exam.id]);
      });
      const deleted = await app.inject({ url: `/exam/${exam.id}` });
      expect(deleted.statusCode).toBe(200);
      expect(deleted.body).toContain('<meta property="og:title" content="ExamSync · Gemeinsam rekonstruieren">');
      expect(deleted.body).not.toContain('Innere');
    });
    it('creates hashed capabilities, rejects public IDs and isolates exam access with a single editing capability', async () => {
      const a = await create(), b = await create();
      expect(Object.keys(a).sort()).toEqual(['editPath','exam']);
      const url = `/api/exams/${a.exam.id}`;
      for(const headers of [{},auth(b.editPath)]) {
        expect((await app.inject({url,headers})).statusCode).toBe(404);
      }
      const read = await app.inject({url,headers:auth(a.editPath)});
      expect(read.statusCode).toBe(200); expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).not.toContain('token'); expect(read.body).not.toContain(a.editPath.split('#')[1]);
      expect((await app.inject({method:'DELETE',url,headers:auth(a.editPath)})).statusCode).toBe(404);
      expect((await app.inject({url,headers:auth(a.editPath)})).statusCode).toBe(200);
      await db.transaction(async c => {
        const row=(await c.query('SELECT edit_token_hash FROM exams WHERE id = ?', [a.exam.id]))[0]!;
        expect(row.edit_token_hash).toBe(hashCapability(a.editPath.split('#')[1]!));
        const state=(await c.query('SELECT state FROM documents WHERE exam_id = ?', [a.exam.id]))[0]!.state as Uint8Array;
        const doc = new Y.Doc(); expect(()=>Y.applyUpdate(doc,state)).not.toThrow();doc.destroy();
      });
    });
    it('converges concurrent allocation to one question with five answers and survives reopening', async () => {
      const exam=await create();
      const results=await Promise.all(Array.from({length:12},()=>app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/positions`,headers:auth(exam.editPath),payload:{version:'A',number:12}})));
      expect(results.filter(r=>r.statusCode===201)).toHaveLength(1);
      expect(results.every(r=>[200,201].includes(r.statusCode))).toBe(true);
      expect(new Set(results.map(r=>r.json().questionId)).size).toBe(1);
      await db.transaction(async c=>{
        expect(Number((await c.query('SELECT count(*) AS n FROM questions'))[0]!.n)).toBe(1);
        expect(Number((await c.query('SELECT count(*) AS n FROM answers'))[0]!.n)).toBe(5);
      });
      await app.close();await db.close();
      db=dialect==='sqlite'?openSqlite(path):openPostgres(pgUrl);await migrate(db);
      app=await createApp(new WorkbookStore(db));
      const reopened=await app.inject({url:`/api/exams/${exam.exam.id}`,headers:auth(exam.editPath)});
      expect(reopened.json().placements).toEqual([{version:'A',number:12,questionId:results[0]!.json().questionId}]);
    });
    it('rejects invalid versions and bounds without partial writes, including unversioned exams', async () => {
      const exam=await create(['unversioned']);
      for(const payload of [{version:'A',number:1},{version:'unversioned',number:41},{version:'unversioned',number:0}]) {
        const response=await app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/positions`,headers:auth(exam.editPath),payload});
        expect(response.statusCode).toBe(400);
      }
      const read=await app.inject({url:`/api/exams/${exam.exam.id}`,headers:auth(exam.editPath)});
      expect(read.json().placements).toEqual([]);
    });
    it('rejects stale or foreign answer choices and clears a deleted correct answer', async () => {
      const a=await create(),b=await create();
      for(const exam of [a,b]) await app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/positions`,headers:auth(exam.editPath),payload:{version:'A',number:1}});
      const meta=async(exam:typeof a)=>(await app.inject({url:`/api/exams/${exam.exam.id}`,headers:auth(exam.editPath)})).json();
      const question=(await meta(a)).questions[0],foreign=(await meta(b)).questions[0].answers[0].id;
      const change=(revision:number,operation:unknown)=>app.inject({method:'POST',url:`/api/exams/${a.exam.id}/questions/${question.id}/answers`,headers:auth(a.editPath),payload:{revision,operation}});
      expect((await change(0,{kind:'correct',answerId:foreign})).statusCode).toBe(400);
      expect((await change(0,{kind:'correct',answerId:question.answers[0].id})).statusCode).toBe(200);
      const stale=await change(0,{kind:'correct',answerId:question.answers[1].id});
      expect(stale.statusCode).toBe(409);expect(stale.json().current.correctAnswerId).toBe(question.answers[0].id);
      const removed=await change(1,{kind:'remove',answerId:question.answers[0].id});
      expect(removed.statusCode).toBe(200);expect(removed.json().correctAnswerId).toBeNull();expect(removed.json().answers).toHaveLength(4);
      expect((await change(2,{kind:'add'})).json().answers).toHaveLength(5);
    });
    it('exports persisted formatted text, stable answer identity and warnings without empty placeholders',async()=>{
      const exam=await create();const headers=auth(exam.editPath);
      await app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/positions`,headers,payload:{version:'A',number:1}});
      const meta=(await app.inject({url:`/api/exams/${exam.exam.id}`,headers})).json();
      const q=meta.questions[0],doc=new Y.Doc();
      for(const [entity,id,value] of [['question',q.id,'Welche Aussage trifft nicht zu?'],['answer',q.answers[0].id,'Erste Antwort'],['answer',q.answers[1].id,'Zweite Antwort']] as const) {
        const p=new Y.XmlElement('paragraph'),t=new Y.XmlText();t.insert(0,value,{bold:{}});p.insert(0,[t]);doc.getXmlFragment(fragmentName(entity,id,'text')).insert(0,[p]);
      }
      await new WorkbookStore(db).saveDocument(exam.exam.id,meta.generation,Y.encodeStateAsUpdate(doc));doc.destroy();
      await app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/questions/${q.id}/answers`,headers,payload:{revision:0,operation:{kind:'correct',answerId:q.answers[1].id}}});
      const exported=await app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/export`,headers,payload:{version:'A'}});
      expect(exported.statusCode).toBe(200);
      const result=exported.json(),question=result.archive.questions[0];
      expect(result.filename).toMatch(/\.omcarchive\.json$/);expect(result.warnings).toHaveLength(1);
      expect(question.text).toContain('<strong>');expect(question.answers).toHaveLength(2);
      expect(question.correct_answer_id).toBe(question.answers[1].id);
      expect(question.needs_review).toBe(false);expect(question.is_invalid).toBe(false);
      expect((await app.inject({method:'POST',url:`/api/exams/${exam.exam.id}/export`,payload:{}})).statusCode).toBe(404);
    });
    it('never exports blank questions and keeps meaningful partial questions in workbook order',async()=>{
      const e=await create();const headers=auth(e.editPath);
      for(const number of [3,1,2])await app.inject({method:'POST',url:`/api/exams/${e.exam.id}/positions`,headers,payload:{version:'A',number}});
      const empty=await app.inject({method:'POST',url:`/api/exams/${e.exam.id}/export`,headers,payload:{version:'A'}});
      expect(empty.statusCode).toBe(422);expect(empty.json().message).toContain('keine Fragen mit Inhalt');
      const meta=(await app.inject({url:`/api/exams/${e.exam.id}`,headers})).json(),doc=new Y.Doc();
      for(const number of [2,3]){
        const id=meta.placements.find((p:{number:number})=>p.number===number).questionId;
        const paragraph=new Y.XmlElement('paragraph'),text=new Y.XmlText();text.insert(0,`Frage ${number}`);paragraph.insert(0,[text]);doc.getXmlFragment(fragmentName('question',id,'text')).insert(0,[paragraph]);
      }
      const q1Id=meta.placements.find((p:{number:number})=>p.number===1).questionId;
      const q1AnswerId=meta.questions.find((q:{id:string})=>q.id===q1Id).answers[0].id;
      const ap=new Y.XmlElement('paragraph'),at=new Y.XmlText();at.insert(0,'Nur eine Antwort');ap.insert(0,[at]);
      doc.getXmlFragment(fragmentName('answer',q1AnswerId,'text')).insert(0,[ap]);
      await new WorkbookStore(db).saveDocument(e.exam.id,meta.generation,Y.encodeStateAsUpdate(doc));doc.destroy();
      const result=(await app.inject({method:'POST',url:`/api/exams/${e.exam.id}/export`,headers,payload:{}})).json();
      expect(result.excludedEmpty).toBe(0);
      expect(result.archive.questions.map((q:{text:string})=>q.text)).toEqual(['<p>Frage 2</p>','<p>Frage 3</p>']);
      expect(result.includedIncomplete).toHaveLength(2);
      expect(result.includedIncomplete[0].reasons).toContain('keine richtige Antwort ausgewählt');
      expect(result.excludedIncomplete).toHaveLength(1);
      expect(result.excludedIncomplete[0].reasons).toContain('Fragentext fehlt');
      expect(result.warnings).toHaveLength(2);
      const withNoStem=(await app.inject({method:'POST',url:`/api/exams/${e.exam.id}/export`,headers,payload:{includeIncomplete:true}})).json();
      expect(withNoStem.archive.questions).toHaveLength(3);
      expect(withNoStem.excludedIncomplete).toHaveLength(0);
    });
    it('links shuffled answer positions, rejects stale comparisons, and restores replaced content',async()=>{
      const e=await create(['A','B','C','D']);
      const url=`/api/exams/${e.exam.id}`,headers=auth(e.editPath);
      const a={version:'A',number:12},b={version:'B',number:34};
      const post=async(path:string,payload:object)=>app.inject({method:'POST',url:url+path,headers,payload});
      const metadata=async()=>(await app.inject({url,headers})).json();
      await post('/positions',a);
      const initial=await metadata(),question=initial.questions[0];
      await post('/positions',{version:'C',number:1});
      const store=new WorkbookStore(db),doc=new Y.Doc();
      function write(entity:'question'|'answer',id:string,value:string){
        const p=new Y.XmlElement('paragraph'),t=new Y.XmlText();
        t.insert(0,value);p.insert(0,[t]);doc.getXmlFragment(fragmentName(entity,id,'text')).insert(0,[p]);
      }
      write('question',question.id,'Gemeinsame Frage');
      const answers=question.answers.map((answer:{id:string})=>answer.id) as string[];
      answers.forEach((id,index)=>write('answer',id,`Option ${index+1}`));
      await store.saveDocument(e.exam.id,initial.generation,Y.encodeStateAsUpdate(doc));
      await post(`/questions/${question.id}/answers`,{revision:0,operation:{kind:'correct',answerId:answers[1]}});

      const shuffled=[answers[0],answers[2],answers[3],answers[1],answers[4]];
      const preview=async()=>(await post('/links/preview',{position:b,source:a})).json();
      const link=(fingerprint:string)=>post('/links',{kind:'link',position:b,source:a,answerOrder:shuffled,fingerprint});
      let comparison=await preview();
      expect(comparison.current).toBeNull();
      expect(comparison.candidate.answers[1]).toMatchObject({text:'Option 2',correct:true});
      expect((await link(comparison.fingerprint)).statusCode).toBe(200);
      expect((await metadata()).placements[1]).toMatchObject({questionId:question.id,answerOrder:shuffled,canUndoLink:true});
      const individual=(await post('/export',{version:'B'})).json().archive;
      expect(individual.description).toContain('Klausurversionen mit erfassten Fragen: 2 (A, B).');
      expect(individual.description).toContain('Exportierte Klausurversion: B.');
      const exportB=individual.questions[0];
      expect(exportB.answers[3].id).toBe(exportB.correct_answer_id);
      const combined=(await post('/export',{})).json().archive;
      expect(combined.questions).toHaveLength(1);
      expect(combined.description).toContain('Klausurversionen mit erfassten Fragen: 2 (A, B).');

      const undo=()=>post('/links',{kind:'undo',position:b,questionId:question.id});
      expect((await undo()).statusCode).toBe(200);
      expect((await metadata()).placements).toHaveLength(2);
      const existing=(await post('/positions',b)).json().questionId;
      write('question',existing,'Eigenständiger Entwurf');
      await store.saveDocument(e.exam.id,initial.generation,Y.encodeStateAsUpdate(doc));
      comparison=await preview();
      expect(comparison.current.stem).toBe('Eigenständiger Entwurf');
      write('question',existing,'Nach dem Vergleich geändert');
      await store.saveDocument(e.exam.id,initial.generation,Y.encodeStateAsUpdate(doc));
      expect((await link(comparison.fingerprint)).statusCode).toBe(409);
      comparison=await preview();
      const unrelated=(await post('/positions',{version:'A',number:1})).json().questionId;
      write('question',unrelated,'Unabhängige Änderung');
      await store.saveDocument(e.exam.id,initial.generation,Y.encodeStateAsUpdate(doc));
      expect((await link(comparison.fingerprint)).statusCode).toBe(200);
      expect((await post('/export',{includeIncomplete:true})).json().archive.questions).toHaveLength(2);
      expect((await undo()).statusCode).toBe(200);
      const restored=(await post('/export',{version:'B',includeIncomplete:true})).json().archive.questions[0];
      expect(restored.text).toContain('Eigenständiger Entwurf');
      expect(restored.text).toContain('Nach dem Vergleich geändert');
      doc.destroy();
    });
    it('persists the case setting and rejects new cases when disabled',async()=>{
      const created=await app.inject({method:'POST',url:'/api/exams',payload:{name:'Ohne Fälle',questionCount:1,versions:['A'],hasCases:false}});
      expect(created.statusCode).toBe(201);
      const {exam,editPath}=created.json(),headers=auth(editPath);
      const url=`/api/exams/${exam.id}`;
      const opened=await app.inject({method:'POST',url:`${url}/positions`,headers,payload:{version:'A',number:1}});
      const {questionId}=opened.json();
      const assigned=await app.inject({method:'POST',url:`${url}/questions/${questionId}/case`,headers,payload:{revision:0,operation:{kind:'new',name:'Fall'}}});
      expect(assigned.statusCode).toBe(400);
      const metadata=(await app.inject({url,headers})).json();
      expect(metadata.exam.hasCases).toBe(false);
      expect(metadata.cases).toEqual([]);
    });
    it('updates exam metadata while protecting occupied question numbers and existing cases', async () => {
      const created = await app.inject({ method: 'POST', url: '/api/exams', payload: { name: 'Alt', questionCount: 10, versions: ['A'], hasCases: true } });
      const { exam, editPath } = created.json(), headers = auth(editPath), url = `/api/exams/${exam.id}`;
      const opened = await app.inject({ method: 'POST', url: `${url}/positions`, headers, payload: { version: 'A', number: 6 } });
      expect(opened.statusCode).toBe(201);
      const shrinkFail = await app.inject({ method: 'PATCH', url, headers, payload: { revision: 1, name: 'Neu', questionCount: 5, hasCases: true, examAt: '2026-07-15' } });
      expect(shrinkFail.statusCode).toBe(400);
      const stale = await app.inject({ method: 'PATCH', url, headers, payload: { revision: 0, name: 'Neu', questionCount: 12, hasCases: true, examAt: null } });
      expect(stale.statusCode).toBe(409);
      const updated = await app.inject({ method: 'PATCH', url, headers, payload: { revision: 1, name: 'Neu', questionCount: 12, hasCases: false, examAt: '2026-07-15' } });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ name: 'Neu', questionCount: 12, hasCases: false, examAt: '2026-07-15', revision: 2 });
    });
    it('validates inputs, blocks foreign origins, and rate-limits anonymous creation', async () => {
      expect((await app.inject({method:'POST',url:'/api/exams',payload:{name:'',questionCount:0,versions:[]}})).statusCode).toBe(400);
      expect((await app.inject({method:'POST',url:'/api/exams',headers:{origin:'https://foreign.example'},payload:{}})).statusCode).toBe(403);
      for(let i=0;i<9;i++) await create();
      expect((await app.inject({method:'POST',url:'/api/exams',payload:{name:'Too many',questionCount:1,versions:['A']}})).statusCode).toBe(429);
    });
  });
}
