import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { IndexeddbPersistence, storeState } from 'y-indexeddb';
it('recovers unsent local text in a fresh document after closing local persistence',async()=>{
  const name=`examsync-test-${randomUUID()}`,first=new Y.Doc();
  const local=new IndexeddbPersistence(name,first);await local.whenSynced;
  first.getText('pending').insert(0,'Noch nicht gesendet: ä, ß, μg');
  await storeState(local,true);await local.destroy();first.destroy();
  const reopened=new Y.Doc(),recovery=new IndexeddbPersistence(name,reopened);await recovery.whenSynced;
  expect(reopened.getText('pending').toString()).toBe('Noch nicht gesendet: ä, ß, μg');
  await recovery.clearData();reopened.destroy();
});
