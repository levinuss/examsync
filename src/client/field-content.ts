import type * as Y from 'yjs';
import { fieldText } from '../domain/question-text.js';

export function hasFieldContent(doc: Y.Doc, name: string): boolean {
  return fieldText(doc, name).length > 0;
}
