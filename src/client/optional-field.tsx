import { useEffect, useState } from 'react';
import type * as Y from 'yjs';
import { hasFieldContent } from './field-content.js';
export function OptionalField({doc,name,label,description,children}:{doc:Y.Doc;name:string;label:string;description:string;children:React.ReactNode}) {
  const [filled,setFilled]=useState(()=>hasFieldContent(doc,name));
  const [open,setOpen]=useState(()=>hasFieldContent(doc,name));
  useEffect(()=>{const update=()=>setFilled(hasFieldContent(doc,name));update();doc.on('update',update);return()=>{doc.off('update',update);};},[doc,name]);
  useEffect(()=>{if(filled)setOpen(true);},[filled]);
  return <details className="optional-field" open={open} onToggle={event=>setOpen(event.currentTarget.open)}><summary>{label}<span>Optional</span></summary>{open&&<div className="optional-content"><p className="field-description">{description}</p>{children}</div>}</details>;
}
