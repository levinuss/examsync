import { expect, it } from 'vitest';
import { PEER_PALETTE, PeerColorPool } from '../src/domain/peer-colors.js';

it('assigns distinct German color names, reuses released slots, and appends numbers when exhausted', () => {
  const pool = new PeerColorPool();
  const handles = Array.from({ length: PEER_PALETTE.length + 2 }, (_, i) => `sock-${i}`);
  const assigned = handles.map(h => pool.acquire('room-1', h));

  expect(assigned.slice(0, PEER_PALETTE.length).map(p => p.name)).toEqual(PEER_PALETTE.map(p => p.name));
  expect(assigned[PEER_PALETTE.length]!.name).toBe(`${PEER_PALETTE[0]!.name} 2`);
  expect(assigned[PEER_PALETTE.length + 1]!.name).toBe(`${PEER_PALETTE[1]!.name} 2`);

  pool.release('room-1', handles[1]!);
  expect(pool.acquire('room-1', 'newcomer')).toEqual(PEER_PALETTE[1]);
});
