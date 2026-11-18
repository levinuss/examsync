import type * as Y from 'yjs';
export function hasFieldContent(doc:Y.Doc,name:string):boolean {
  return doc.share.has(name) && doc.getXmlFragment(name).toString().replace(/<[^>]*>/g,'').replace(/&nbsp;|&#160;/g,' ').trim().length>0;
}
