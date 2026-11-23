import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

const SIGNAL_PHRASES = [
  'am wenigsten',
  'am ehesten nicht',
  'trifft nicht zu',
  'treffen nicht zu',
  'unzutreffende',
  'unzutreffend',
  'ausgenommen',
  'niemals',
  'falsches',
  'falschen',
  'falsche',
  'falsch',
  'nicht',
  'außer',
  'keinen',
  'keiner',
  'keines',
  'keine',
  'kein',
  'nie',
];

const SIGNAL_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${SIGNAL_PHRASES.join('|')})(?![\\p{L}\\p{N}_])`,
  'giu',
);

export interface SignalWordMatch {
  from: number;
  to: number;
  text: string;
}

export function findUnboldedSignalWords(doc: ProseMirrorNode): SignalWordMatch[] {
  const matches: SignalWordMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    if (node.marks.some(mark => mark.type.name === 'bold')) return;
    SIGNAL_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SIGNAL_PATTERN.exec(node.text)) !== null) {
      matches.push({
        from: pos + match.index,
        to: pos + match.index + match[0].length,
        text: match[0],
      });
    }
  });
  return matches;
}
