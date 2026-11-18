import { expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { requestId } from '../src/client/request-id.js';
it('creates valid distinct save request IDs on an HTTP origin without randomUUID',()=>{
  vi.stubGlobal('crypto',{getRandomValues:webcrypto.getRandomValues.bind(webcrypto)});
  try {
    const first=requestId(),second=requestId();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first).not.toBe(second);
  } finally {vi.unstubAllGlobals();}
});
