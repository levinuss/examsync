import { useQueryClient } from '@tanstack/react-query';
import type { Metadata } from './app.js';
import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import { documentName, documentSizeCloseReason } from '../domain/exam.js';
import { fallbackPeerIdentity, type PeerIdentity } from '../domain/peer-colors.js';
import { requestId as createRequestId } from './request-id.js';
import { SaveState } from './save-state.js';

export interface PeerInfo extends PeerIdentity {
  clientId: number;
}

export interface Session {
  frozen?: boolean;
  doc: Y.Doc;
  provider: HocuspocusProvider;
  ready: boolean;
  online: boolean;
  revoked: boolean;
  status: string;
  warning: string;
  people: number;
  selfPeer: PeerIdentity | null;
  positionPeers: Record<string, PeerInfo[]>;
  fieldPeers: Record<string, PeerInfo[]>;
  setActiveField: (fieldName: string | null) => void;
  clearLocal: () => Promise<void>;
}

function parsePeer(raw: unknown, clientId: number): PeerInfo {
  if (raw && typeof raw === 'object') {
    const candidate = raw as { name?: unknown; color?: unknown };
    if (
      typeof candidate.name === 'string' &&
      candidate.name &&
      typeof candidate.color === 'string' &&
      candidate.color
    ) {
      return { clientId, name: candidate.name, color: candidate.color };
    }
  }
  return { clientId, ...fallbackPeerIdentity(clientId) };
}

export function useCollaboration(
  examId: string,
  generation: string,
  token: string,
  refetch: () => void,
  frozen = false,
) {
  const client = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    let disposed = false,
      provider: HocuspocusProvider | undefined,
      socket: HocuspocusProviderWebsocket | undefined;
    let local: IndexeddbPersistence | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const doc = new Y.Doc(),
      saves = new SaveState();
    let ready = false,
      online = false,
      revoked = false,
      failed = false,
      warning = '',
      people = 1;
    let selfPeer: PeerIdentity | null = null;
    let positionPeers: Record<string, PeerInfo[]> = {},
      fieldPeers: Record<string, PeerInfo[]> = {},
      peersKey = '';
    const name = documentName(examId, generation);
    const setActiveField = (fieldName: string | null) => {
      if (provider && online) provider.setAwarenessField('activeField', fieldName);
    };
    const publish = () => {
      if (disposed || !provider) return;
      setSession({
        frozen,
        doc,
        provider,
        ready,
        online,
        revoked,
        warning,
        people,
        selfPeer,
        positionPeers,
        fieldPeers,
        setActiveField,
        clearLocal: async () => {
          if (saves.pending) throw new Error('Bitte zuerst alle Änderungen speichern.');
          await local?.clearData();
          local = undefined;
          warning =
            'Lokale Entwürfe gelöscht. Neue Änderungen bleiben bis zum Neuladen nur auf dem Server gespeichert.';
          publish();
        },
        status: revoked
          ? 'Zugriff nicht mehr gültig'
          : !online
            ? ready
              ? 'Verbindung unterbrochen · lokale Änderungen bleiben erhalten'
              : 'Verbinde …'
            : failed
              ? 'Speichern fehlgeschlagen'
              : saves.pending
                ? 'Änderungen ausstehend'
                : 'Gespeichert',
      });
    };
    function requestSave() {
      if (
        disposed ||
        !provider?.isSynced ||
        provider.hasUnsyncedChanges ||
        !provider.isAuthenticated ||
        !online ||
        revoked
      )
        return;
      const requestId = createRequestId();
      saves.request(requestId);
      provider.flushPendingUpdates();
      provider.sendStateless(JSON.stringify({ type: 'persist', requestId }));
    }
    const changed = (_update: Uint8Array, origin: unknown) => {
      if (frozen || origin === provider) return;
      saves.change();
      failed = false;
      publish();
      clearTimeout(timer);
      timer = setTimeout(requestSave, 650);
    };
    doc.on('update', changed);
    async function start() {
      try {
        if (!frozen) local = new IndexeddbPersistence(`examsync:${name}`, doc);
        if (local) await Promise.all([local.whenSynced, local._db]);
      } catch {
        void local?.destroy().catch(() => {});
        local = undefined;
        warning =
          'Lokale Entwürfe können auf diesem Gerät nicht gespeichert werden. Bitte die Seite bei Verbindungsproblemen geöffnet lassen, bis alle Änderungen gespeichert sind.';
      }
      if (disposed) {
        await local?.destroy();
        doc.destroy();
        return;
      }
      const url = new URL('/collaboration', window.location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new HocuspocusProviderWebsocket({ url: url.toString(), autoConnect: false });
      provider = new HocuspocusProvider({
        websocketProvider: socket,
        name,
        document: doc,
        token,
        flushDelay: false,
        onStatus({ status }) {
          online = status === 'connected';
          if (!online) saves.disconnected();
          publish();
        },
        onClose({ event }) {
          if (event.code === 4001) {
            revoked = true;
            online = false;
            warning =
              'Der Zugriff hat sich geändert. Sichere lokale Eingaben und öffne den aktuellen Link neu.';
            publish();
            socket?.disconnect();
            return;
          }
          if (event.reason !== documentSizeCloseReason) return;
          online = false;
          saves.disconnected();
          warning =
            'Das Größenlimit der Klausur ist erreicht. Deine letzte Änderung wurde nicht gespeichert. Kopiere wichtige Entwürfe, kürze die Eingabe und lade die Seite neu.';
          publish();
        },
        onAuthenticationFailed() {
          warning = 'Bitte öffne den aktuellen Link. Kopiere ungespeicherte Eingaben vor dem Verlassen.';
          revoked = true;
          online = false;
          publish();
        },
        onSynced({ state }) {
          if (!state) return;
          ready = true;
          online = true;
          refetch();
          publish();
          if (saves.pending) requestSave();
        },
        onUnsyncedChanges({ number }) {
          if (number === 0 && saves.pending) {
            clearTimeout(timer);
            timer = setTimeout(requestSave, 650);
          }
        },
        onStateless({ payload }) {
          try {
            const message = JSON.parse(payload);
            if (message.type === 'persisted' && typeof message.requestId === 'string') {
              saves.acknowledge(message.requestId);
              failed = false;
              publish();
            }
            if (message.type === 'save-failed') {
              failed = true;
              publish();
            }
            if (message.type === 'access-changed') {
              revoked = true;
              online = false;
              warning = 'Zugriff geändert. Kopiere ungespeicherte Eingaben und öffne den aktuellen Link neu.';
              publish();
              socket?.disconnect();
            }
            if (message.type === 'metadata-changed') refetch();
            if (message.type === 'question-changed') {
              const key = ['exam', examId, token];
              const data = client.getQueryData<Metadata>(key);
              if (
                !data ||
                data.exam.revision + 1 !== message.revision ||
                !data.questions.some((q) => q.id === message.question.id)
              ) {
                if (!data || data.exam.revision < message.revision) refetch();
              } else {
                if (client.isFetching({ queryKey: key })) refetch();
                const question = message.question as Metadata['questions'][number];
                const ids = new Set(question.answers.map((a) => a.id));
                client.setQueryData(key, {
                  ...data,
                  exam: { ...data.exam, revision: message.revision },
                  questions: data.questions.map((q) => (q.id === question.id ? question : q)),
                  placements: data.placements.map((p) => {
                    if (p.questionId !== question.id || !p.answerOrder) return p;
                    const order = p.answerOrder.filter((id) => ids.has(id));
                    return { ...p, answerOrder: [...order, ...[...ids].filter((id) => !order.includes(id))] };
                  }),
                });
              }
            }
            if (
              message.type === 'peer-identity' &&
              typeof message.name === 'string' &&
              typeof message.color === 'string'
            ) {
              selfPeer = { name: message.name, color: message.color };
              provider?.setAwarenessField('peer', selfPeer);
              publish();
            }
          } catch {
            /* Ignore malformed/unknown server messages. */
          }
        },
        onAwarenessUpdate({ states }) {
          const nextPeople = Math.max(1, states.length);
          const nextPosPeers: Record<string, PeerInfo[]> = {};
          const nextFieldPeers: Record<string, PeerInfo[]> = {};
          for (const state of states) {
            if (state.clientId === doc.clientID) continue;
            const record = state as Record<string, unknown>;
            const peer = parsePeer(record.peer, state.clientId);
            const pos = record.position;
            if (typeof pos === 'string' && /^(A|B|C|D|unversioned)\/\d{1,4}$/.test(pos)) {
              (nextPosPeers[pos] ??= []).push(peer);
            }
            const field = record.activeField;
            if (
              typeof field === 'string' &&
              /^(answer|question|case)\/[a-f0-9-]{36}\/(text|hint|comment)$/.test(field)
            ) {
              (nextFieldPeers[field] ??= []).push(peer);
            }
          }
          for (const list of Object.values(nextPosPeers))
            list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
          for (const list of Object.values(nextFieldPeers))
            list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
          const nextPeersKey = JSON.stringify([
            Object.entries(nextPosPeers).sort(),
            Object.entries(nextFieldPeers).sort(),
          ]);
          if (nextPeople !== people || nextPeersKey !== peersKey) {
            people = nextPeople;
            positionPeers = nextPosPeers;
            fieldPeers = nextFieldPeers;
            peersKey = nextPeersKey;
            publish();
          }
        },
      });
      provider.attach();
      provider.setAwarenessField('anonymous', true);
      publish();
      void socket.connect();
    }
    void start();
    const retry = setInterval(() => {
      if (saves.pending) requestSave();
    }, 5000);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (saves.pending) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      disposed = true;
      clearInterval(retry);
      clearTimeout(timer);
      window.removeEventListener('beforeunload', beforeUnload);
      doc.off('update', changed);
      provider?.destroy();
      socket?.destroy();
      void local?.destroy();
      if (provider) doc.destroy();
    };
    // The caller memoizes refetch; rebuilding a session would remount active editors.
  }, [examId, generation, token, refetch, client, frozen]);
  return session;
}
