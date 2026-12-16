// Self-contained smoke test. Never connects to a deployed ExamSync instance.
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import sharp from 'sharp';

import { WorkbookStore } from '../src/storage/workbook.js';
import { openSqlite } from '../src/storage/database.js';
import { documentName } from '../src/domain/exam.js';
import { fieldText } from '../src/domain/question-text.js';

const root = await mkdtemp(join(tmpdir(), 'examsync-capacity-'));
const origin = 'http://localhost:3000';
const child = fork(new URL('./capacity-server.ts', import.meta.url), [root], {
  execArgv: ['--import', 'tsx'],
});
const [address] = (await once(child, 'message')) as [string];
async function api(url: string, headers: Record<string, string>, payload?: object) {
  const response = await fetch(address + url, {
    method: payload ? 'POST' : 'GET',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.ok(response.ok, response.statusText);
  return response.json();
}
class Socket extends WebSocket {
  constructor(url: string, protocols?: string | string[]) {
    super(url, protocols, { origin });
  }
}
const clients: { socket: HocuspocusProviderWebsocket; provider: HocuspocusProvider; doc: Y.Doc }[] = [];
const count = 150;

const times: number[] = [];
function wait(register: (done: () => void) => void) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Synchronization timed out')), 90000);
    register(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
try {
  const created = await api(
    '/api/exams',
    {},
    { name: 'Capacity', versions: ['A', 'B', 'C', 'D'], questionCount: 40 },
  );
  const token = created.editPath.split('#')[1],
    id = created.exam.id,
    base = '/api/exams/' + id;
  const headers = { authorization: 'Bearer ' + token };
  const { generation } = await api(base, headers);
  const name = documentName(id, generation);
  const url = address.replace('http:', 'ws:') + '/collaboration';
  function connect(c: (typeof clients)[number]) {
    return wait((done) => {
      c.provider.on('synced', ({ state }: { state: boolean }) => {
        if (state) done();
      });
      void c.socket.connect();
    });
  }
  await Promise.all(
    Array.from({ length: count }, () => {
      const doc = new Y.Doc(),
        socket = new HocuspocusProviderWebsocket({ url, autoConnect: false, WebSocketPolyfill: Socket });
      const provider = new HocuspocusProvider({
        name,
        document: doc,
        websocketProvider: socket,
        token,
        flushDelay: false,
      });
      provider.attach();
      const c = { doc, provider, socket };
      clients.push(c);
      return connect(c);
    }),
  );

  const ids = await Promise.all(
    clients.map(async (_, i) => {
      const response = await api(base + '/positions', headers, {
        version: 'ABCD'[i % 4],
        number: 1 + Math.floor(i / 4),
      });
      return response.questionId;
    }),
  );
  const fields = ids.map((q) => 'question/' + q + '/text');
  function barrier(c: (typeof clients)[number]) {
    const start = performance.now(),
      requestId = randomUUID();
    return wait((done) => {
      const listen = ({ payload }: { payload: string }) => {
        const message = JSON.parse(payload);
        if (message.type === 'persisted' && message.requestId === requestId) {
          times.push(performance.now() - start);
          c.provider.off('stateless', listen);
          done();
        }
      };
      c.provider.on('stateless', listen);
      c.provider.sendStateless(JSON.stringify({ type: 'persist', requestId }));
    });
  }
  await Promise.all(clients.map(barrier));
  const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#abc' } })
    .png()
    .toBuffer();
  const upload = async (q: string) => {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)]), 'smoke.png');
    const result = await fetch(address + base + '/questions/' + q + '/images', {
      method: 'POST',
      headers,
      body: form,
    });
    assert.equal(result.status, 201);
  };
  for (let round = 0; round < 3; round++) {
    console.log('Round', round);
    if (round === 1)
      await wait((done) => {
        clients[0]!.provider.on('disconnect', done);
        clients[0]!.socket.disconnect();
      });
    for (const [i, c] of clients.entries()) {
      const field = c.doc.getXmlFragment(fields[i]!);
      const t = new Y.XmlText(),
        p = new Y.XmlElement('paragraph');
      t.insert(0, 'Q' + i + '-' + round);
      p.insert(0, [t]);
      field.insert(field.length, [p]);
    }
    if (round === 1) await connect(clients[0]!);
    await Promise.all([
      ...clients.map(barrier),
      ...(round === 0 ? ids.slice(0, 3).map(upload) : []),
      ...(round === 2
        ? ['A', 'B', 'C'].map(async (version) => {
            const response = await api(base + '/export', headers, { version });
            assert.ok(response.archive.questions.length);
          })
        : []),
    ]);
  }
  const db = openSqlite(join(root, 'capacity.sqlite'));
  const saved = new Y.Doc();
  Y.applyUpdate(saved, await new WorkbookStore(db).loadDocument(id, generation));
  await db.close();
  for (const [i, field] of fields.entries())
    for (let j = 0; j < 3; j++) assert.ok(fieldText(saved, field).includes('Q' + i + '-' + j));
  saved.destroy();
  times.sort((a, b) => a - b);
  console.log({
    clients: count,
    barriers: times.length,
    p95ms: Math.round(times[Math.floor(times.length * 0.95)]!),
  });
} finally {
  for (const c of clients) {
    c.provider.destroy();
    c.socket.destroy();
    c.doc.destroy();
  }
  const exit = once(child, 'exit');
  child.send('stop');
  await exit;
  await rm(root, { recursive: true, force: true });
}
