import { describe, it, expect } from 'vitest';
import { createExamSchema, validatePosition, fragmentName, documentName } from '../src/domain/exam.js';
const id = '550e8400-e29b-41d4-a716-446655440000';
describe('exam structure and text ownership', () => {
  it('requires an explicit valid version choice and bounded question count', () => {
    expect(createExamSchema.parse({name:' Klausur ',questionCount:40,versions:['unversioned']}).name).toBe('Klausur');
    for (const versions of [[], ['A','A'], ['A','unversioned']]) {
      expect(createExamSchema.safeParse({name:'Klausur',questionCount:40,versions}).success).toBe(false);
    }
    expect(() => validatePosition({questionCount:40,versions:['A']}, 'B', 1)).toThrow();
    for (const n of [0,41,1.5]) expect(() => validatePosition({questionCount:40,versions:['A']}, 'A', n)).toThrow();
  });
  it('addresses each field stably and separates document generations', () => {
    expect(fragmentName('question',id,'text')).toBe(`question/${id}/text`);
    expect(() => fragmentName('answer',id,'comment')).toThrow();
    expect(() => fragmentName('question','../other','text')).toThrow();
    expect(documentName(id,id)).not.toBe(documentName(id,'650e8400-e29b-41d4-a716-446655440000'));
  });
});
