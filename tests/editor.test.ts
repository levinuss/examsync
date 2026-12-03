// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import * as Y from 'yjs';
import { collaborativeExtensions } from '../src/editor/extensions.js';
import { initializeFields } from '../src/server/collaboration.js';
import { fragmentName } from '../src/domain/exam.js';
const questionId='550e8400-e29b-41d4-a716-446655440000';
const field=fragmentName('question',questionId,'text');
describe('collaborative rich text',()=>{
  it('initializes empty fields once and undoes only the local contributor',()=>{
    const a=new Y.Doc(),b=new Y.Doc();
    const question={id:questionId,type:'mc' as const,correctAnswerId:null,revision:0,answers:[]};
    initializeFields(a,[question]);const initial=Y.encodeStateAsUpdate(a);initializeFields(a,[question]);
    expect(Y.encodeStateAsUpdate(a)).toEqual(initial);
    Y.applyUpdate(b,Y.encodeStateAsUpdate(a));
    const editorA=new Editor({element:document.createElement('div'),extensions:collaborativeExtensions(a,field)});
    const editorB=new Editor({element:document.createElement('div'),extensions:collaborativeExtensions(b,field)});
    editorA.commands.insertContent('Lokal');
    Y.applyUpdate(b,Y.encodeStateAsUpdate(a),'remote');
    editorB.commands.insertContentAt(1,'Remote ');
    Y.applyUpdate(a,Y.encodeStateAsUpdate(b),'remote');
    expect(editorA.getText()).toContain('Remote');
    editorA.commands.undo();
    expect(editorA.getText()).toContain('Remote');expect(editorA.getText()).not.toContain('Lokal');
    editorA.destroy();editorB.destroy();a.destroy();b.destroy();
  });
  it('preserves supported formatted content across repeated mounts without duplicating paragraphs',()=>{
    const doc=new Y.Doc();initializeFields(doc,[{id:questionId,type:'mc',correctAnswerId:null,revision:0,answers:[]}]);
    const create=()=>new Editor({element:document.createElement('div'),extensions:collaborativeExtensions(doc,field)});
    const first=create();first.commands.insertContent('<p>H<sub>2</sub>O · Na<sup>+</sup> · <strong>nicht</strong> <em>richtig</em> · <u>wichtig</u></p>');const expected=first.getHTML();first.destroy();
    const second=create();expect(second.getHTML()).toBe(expected);expect(second.getHTML()).toContain('<sub>2</sub>');expect(second.getHTML()).toContain('<u>wichtig</u>');
    second.commands.selectAll();
    second.commands.insertContent('Markiert');
    second.commands.setTextSelection({from:1,to:9});
    second.commands.toggleUnderline();
    expect(second.getHTML()).toContain('<u>Markiert</u>');
    second.destroy();doc.destroy();
  });
});
