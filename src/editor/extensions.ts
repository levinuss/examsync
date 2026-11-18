import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import type * as Y from 'yjs';
export function authoringExtensions() {
  return [StarterKit.configure({undoRedo:false,heading:false,blockquote:false,code:false,codeBlock:false,horizontalRule:false,strike:false,underline:false,link:{openOnClick:false,protocols:['http','https','mailto']}}),Subscript,Superscript];
}

export function collaborativeExtensions(doc:Y.Doc,field:string) {
  return [...authoringExtensions(),Collaboration.configure({document:doc,field})];
}
