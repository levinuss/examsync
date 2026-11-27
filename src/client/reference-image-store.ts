export interface ReferenceImageRecord {
  key: string;
  blob: Blob;
  name: string;
  updatedAt: number;
}

const DB_NAME = 'examsync:reference-images';
const STORE_NAME = 'images';
const memoryFallback = new Map<string, ReferenceImageRecord>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function referenceImageKey(examId: string, version: string, number: number): string {
  return `${examId}/${version}/${number}`;
}

export async function getReferenceImage(key: string): Promise<ReferenceImageRecord | null> {
  const db = await openDb();
  if (!db) return memoryFallback.get(key) ?? null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as ReferenceImageRecord | undefined) ?? null);
      req.onerror = () => resolve(memoryFallback.get(key) ?? null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(memoryFallback.get(key) ?? null);
    }
  });
}

export async function putReferenceImage(key: string, blob: Blob, name: string): Promise<ReferenceImageRecord> {
  const record: ReferenceImageRecord = { key, blob, name, updatedAt: Date.now() };
  memoryFallback.set(key, record);
  const db = await openDb();
  if (!db) return record;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => { db.close(); resolve(record); };
      tx.onerror = () => { db.close(); resolve(record); };
    } catch {
      db.close();
      resolve(record);
    }
  });
}

export async function deleteReferenceImage(key: string): Promise<void> {
  memoryFallback.delete(key);
  const db = await openDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function listExamReferenceKeys(examId: string): Promise<Set<string>> {
  const prefix = `${examId}/`;
  const result = new Set<string>();
  for (const key of memoryFallback.keys()) {
    if (key.startsWith(prefix)) result.add(key);
  }
  const db = await openDb();
  if (!db) return result;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => {
        for (const rawKey of req.result) {
          if (typeof rawKey === 'string' && rawKey.startsWith(prefix)) result.add(rawKey);
        }
        resolve(result);
      };
      req.onerror = () => resolve(result);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(result);
    }
  });
}
