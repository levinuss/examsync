import { expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { generateJSON } from '@tiptap/html/server';
import { authoringExtensions } from '../src/editor/extensions.js';
import { findUnboldedSignalWords } from '../src/editor/signal-words.js';

function docFromHtml(html: string) {
  const extensions = authoringExtensions();
  const schema = getSchema(extensions);
  return schema.nodeFromJSON(generateJSON(html, extensions));
}

it('finds unbolded German signal words and phrases while respecting word boundaries', () => {
  const doc = docFromHtml('<p>Welche Aussage trifft nicht zu? Vernichten und Unterricht sind falsch, am wenigsten passt dies.</p>');
  const matches = findUnboldedSignalWords(doc);
  expect(matches.map(m => m.text)).toEqual(['trifft nicht zu', 'falsch', 'am wenigsten']);
});

it('ignores signal words that are already formatted bold', () => {
  const doc = docFromHtml('<p>Welche Aussage ist <strong>nicht</strong> richtig und welche ist falsch?</p>');
  const matches = findUnboldedSignalWords(doc);
  expect(matches.map(m => m.text)).toEqual(['falsch']);
});
