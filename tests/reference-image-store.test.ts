import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import {
  deleteReferenceImage,
  getReferenceImage,
  listExamReferenceKeys,
  putReferenceImage,
  referenceImageKey,
} from '../src/client/reference-image-store.js';

it('stores, lists, reads, and deletes local reference images per exam position', async () => {
  const keyA = referenceImageKey('exam-1', 'A', 3);
  const keyB = referenceImageKey('exam-1', 'A', 7);
  const otherExamKey = referenceImageKey('exam-2', 'A', 1);

  const blob = new Blob(['fake-image-bytes'], { type: 'image/png' });
  await putReferenceImage(keyA, blob, 'bogen-a-3.png');
  await putReferenceImage(keyB, blob, 'bogen-a-7.png');
  await putReferenceImage(otherExamKey, blob, 'other.png');

  const loaded = await getReferenceImage(keyA);
  expect(loaded?.name).toBe('bogen-a-3.png');
  expect(loaded?.key).toBe(keyA);

  const keys = await listExamReferenceKeys('exam-1');
  expect([...keys].sort()).toEqual([keyA, keyB]);

  await deleteReferenceImage(keyA);
  expect(await getReferenceImage(keyA)).toBeNull();
  expect([...(await listExamReferenceKeys('exam-1'))]).toEqual([keyB]);

  await deleteReferenceImage(keyB);
  await deleteReferenceImage(otherExamKey);
});
