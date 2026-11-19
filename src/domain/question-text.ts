import { XmlText, XmlFragment, type Doc } from 'yjs';

function plainText(node: unknown): string {
  if (node instanceof XmlText) {
    return node.toDelta().map(({ insert }: { insert: unknown }) => typeof insert === 'string' ? insert : '').join('');
  }
  return node instanceof XmlFragment ? node.toArray().map(plainText).join(' ') : '';
}

export function fieldText(doc: Doc, name: string): string {
  return doc.share.has(name) ? plainText(doc.getXmlFragment(name)).replace(/\s+/gu, ' ').trim() : '';
}

export const normalizeStem = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('de');
