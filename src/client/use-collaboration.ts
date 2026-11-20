import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import { documentName, documentSizeCloseReason } from '../domain/exam.js';
import { requestId as createRequestId } from './request-id.js';
import { SaveState } from './save-state.js';

export interface Session {
  doc:Y.Doc; provider:HocuspocusProvider; ready:boolean; online:boolean; revoked:boolean;
  status:string; warning:string; people:number; positionPeers:Record<string,number>; clearLocal:()=>Promise<void>;
}
export function useCollaboration(examId:string, generation:string, token:string, refetch:()=>void) {
  const [session,setSession]=useState<Session|null>(null);
  useEffect(()=>{
    let disposed=false, provider:HocuspocusProvider|undefined, socket:HocuspocusProviderWebsocket|undefined;
    let local:IndexeddbPersistence|undefined, timer:ReturnType<typeof setTimeout>|undefined;
    const doc=new Y.Doc(), saves=new SaveState();
    let ready=false, online=false, revoked=false, failed=false, warning='', people=1;
    let positionPeers:Record<string,number>={}, peersKey='';
    const name=documentName(examId,generation);
    const publish=()=>{
      if(disposed || !provider) return;
      setSession({doc,provider,ready,online,revoked,warning,people,positionPeers,clearLocal:async()=>{
        if(saves.pending) throw new Error('Bitte zuerst alle Änderungen speichern.');
        await local?.clearData(); local=undefined;warning='Lokale Entwürfe gelöscht. Neue Änderungen bleiben bis zum Neuladen nur auf dem Server gespeichert.';publish();
      },status:revoked?'Zugriff nicht mehr gültig':!online?(ready?'Verbindung unterbrochen · lokale Änderungen bleiben erhalten':'Verbinde …'):failed?'Speichern fehlgeschlagen':saves.pending?'Änderungen ausstehend':'Gespeichert'});
    };
    function requestSave() {
      if(disposed || !provider?.isSynced || provider.hasUnsyncedChanges || !provider.isAuthenticated || !online || revoked) return;
      const requestId=createRequestId();
      saves.request(requestId);
      provider.flushPendingUpdates();
      provider.sendStateless(JSON.stringify({type:'persist',requestId}));
    }
    const changed=(_update:Uint8Array,origin:unknown)=>{
      if(origin===provider) return;
      saves.change();failed=false;publish();
      clearTimeout(timer);timer=setTimeout(requestSave,650);
    };
    doc.on('update',changed);
    async function start() {
      try { local=new IndexeddbPersistence(`examsync:${name}`,doc);await Promise.all([local.whenSynced,local._db]); }
      catch {
        void local?.destroy().catch(()=>{});
        local=undefined;
        warning='Lokale Entwürfe können auf diesem Gerät nicht gespeichert werden. Bitte die Seite bei Verbindungsproblemen geöffnet lassen, bis alle Änderungen gespeichert sind.';
      }
      if(disposed) {await local?.destroy();doc.destroy();return;}
      const url=new URL('/collaboration',window.location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';
      socket=new HocuspocusProviderWebsocket({url:url.toString(),autoConnect:false});
      provider=new HocuspocusProvider({websocketProvider:socket,name,document:doc,token,flushDelay:false,
        onStatus({status}) {online=status==='connected';if(!online)saves.disconnected();publish();},
        onClose({event}) {
          if(event.reason!==documentSizeCloseReason)return;
          online=false;saves.disconnected();
          warning='Das Größenlimit der Klausur ist erreicht. Deine letzte Änderung wurde nicht gespeichert. Kopiere wichtige Entwürfe, kürze die Eingabe und lade die Seite neu.';
          publish();
        },
        onAuthenticationFailed(){revoked=true;online=false;publish();},
        onSynced({state}) {if(!state)return;ready=true;online=true;refetch();publish();if(saves.pending)requestSave();},
        onUnsyncedChanges({number}) {if(number===0 && saves.pending){clearTimeout(timer);timer=setTimeout(requestSave,650);}},
        onStateless({payload}) {
          try {const message=JSON.parse(payload);
            if(message.type==='persisted' && typeof message.requestId==='string') {saves.acknowledge(message.requestId);failed=false;publish();}
            if(message.type==='save-failed') {failed=true;publish();}
            if(message.type==='metadata-changed') refetch();
          } catch {/* Ignore malformed/unknown server messages. */}
        },
        onAwarenessUpdate({states}) {
          const nextPeople=Math.max(1,states.length);
          const nextPeers:Record<string,number>={};
          for(const state of states) {
            if(state.clientId===doc.clientID) continue;
            const pos=(state as Record<string,unknown>).position;
            if(typeof pos==='string' && pos) nextPeers[pos]=(nextPeers[pos]??0)+1;
          }
          const nextPeersKey=JSON.stringify(Object.entries(nextPeers).sort());
          if(nextPeople!==people || nextPeersKey!==peersKey){
            people=nextPeople;positionPeers=nextPeers;peersKey=nextPeersKey;publish();
          }
        },
      });
      provider.attach();
      provider.setAwarenessField('anonymous',true);
      publish();void socket.connect();
    }
    void start();
    const retry=setInterval(()=>{if(saves.pending)requestSave();},5000);
    const beforeUnload=(event:BeforeUnloadEvent)=>{if(saves.pending){event.preventDefault();event.returnValue='';}};
    window.addEventListener('beforeunload',beforeUnload);
    return ()=>{disposed=true;clearInterval(retry);clearTimeout(timer);window.removeEventListener('beforeunload',beforeUnload);doc.off('update',changed);provider?.destroy();socket?.destroy();void local?.destroy();if(provider)doc.destroy();};
    // The caller memoizes refetch; rebuilding a session would remount active editors.
  },[examId,generation,token,refetch]);
  return session;
}
