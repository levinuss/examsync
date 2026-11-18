// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import * as Y from 'yjs';
import { OptionalField } from '../src/client/optional-field.js';
const name='optional';
afterEach(cleanup);
function fill(doc:Y.Doc){const p=new Y.XmlElement('paragraph'),t=new Y.XmlText();t.insert(0,'Vorhandener Hinweis');p.insert(0,[t]);doc.getXmlFragment(name).insert(0,[p]);}
it('keeps empty fields collapsed and reveals content when added remotely',async()=>{
 const doc=new Y.Doc();render(<OptionalField doc={doc} name={name} label="Antworthinweis" description="Hilfe"><p>Editorinhalt</p></OptionalField>);
 expect(screen.queryByText('Editorinhalt')).toBeNull();await act(async()=>fill(doc));await screen.findByText('Editorinhalt');expect(document.querySelector('details')!.open).toBe(true);doc.destroy();
});
it('opens already populated optional fields without interaction',async()=>{
 const doc=new Y.Doc();fill(doc);render(<OptionalField doc={doc} name={name} label="Erklärung" description="Hilfe"><p>Editorinhalt</p></OptionalField>);
 await waitFor(()=>expect(document.querySelector('details')!.open).toBe(true));expect(screen.getByText('Editorinhalt')).toBeTruthy();doc.destroy();
});
