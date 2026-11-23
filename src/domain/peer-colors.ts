export interface PeerIdentity {
  name: string;
  color: string;
}

export const PEER_PALETTE: readonly PeerIdentity[] = [
  { name: 'Rot', color: '#dc2626' },
  { name: 'Blau', color: '#2563eb' },
  { name: 'Grün', color: '#16a34a' },
  { name: 'Orange', color: '#ea580c' },
  { name: 'Violett', color: '#7c3aed' },
  { name: 'Türkis', color: '#0d9488' },
  { name: 'Rosa', color: '#db2777' },
  { name: 'Gelb', color: '#ca8a04' },
  { name: 'Indigo', color: '#4f46e5' },
  { name: 'Braun', color: '#92400e' },
] as const;

export function fallbackPeerIdentity(clientId: number): PeerIdentity {
  const base = PEER_PALETTE[Math.abs(clientId) % PEER_PALETTE.length]!;
  return { name: base.name, color: base.color };
}

export class PeerColorPool {
  private readonly rooms = new Map<string, Map<string, number>>();

  acquire(room: string, key: string): PeerIdentity {
    let occupants = this.rooms.get(room);
    if (!occupants) {
      occupants = new Map();
      this.rooms.set(room, occupants);
    }
    const existing = occupants.get(key);
    if (existing !== undefined) return this.identityForSlot(existing);
    const used = new Set(occupants.values());
    let slot = 0;
    while (used.has(slot)) slot++;
    occupants.set(key, slot);
    return this.identityForSlot(slot);
  }

  release(room: string, key: string): void {
    const occupants = this.rooms.get(room);
    if (!occupants) return;
    occupants.delete(key);
    if (occupants.size === 0) this.rooms.delete(room);
  }

  private identityForSlot(slot: number): PeerIdentity {
    const paletteIndex = slot % PEER_PALETTE.length;
    const round = Math.floor(slot / PEER_PALETTE.length) + 1;
    const base = PEER_PALETTE[paletteIndex]!;
    return {
      name: round === 1 ? base.name : `${base.name} ${round}`,
      color: base.color,
    };
  }
}
