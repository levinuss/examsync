import { describe, expect, it } from 'vitest';
import {
  InvalidOmcReference,
  normalizeOmcNote,
  normalizeOmcQuestionReference,
  parseOmcBaseUrl,
} from '../src/domain/omc-reference.js';

describe('parseOmcBaseUrl', () => {
  it('returns undefined when unset or blank', () => {
    expect(parseOmcBaseUrl(undefined)).toBeUndefined();
    expect(parseOmcBaseUrl(null)).toBeUndefined();
    expect(parseOmcBaseUrl('')).toBeUndefined();
    expect(parseOmcBaseUrl('   ')).toBeUndefined();
  });

  it('normalizes valid HTTPS and loopback HTTP origins', () => {
    expect(parseOmcBaseUrl('https://OMC.Example.org/')).toBe('https://omc.example.org');
    expect(parseOmcBaseUrl('http://localhost:8000/')).toBe('http://localhost:8000');
    expect(parseOmcBaseUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    expect(parseOmcBaseUrl('http://[::1]:3000')).toBe('http://[::1]:3000');
  });

  it('rejects non-loopback HTTP, paths, queries, hashes, and credentials', () => {
    for (const invalid of [
      'http://omc.example.org',
      'https://omc.example.org/subpath',
      'https://omc.example.org?x=1',
      'https://omc.example.org#frag',
      'https://user:pass@omc.example.org',
      'not-a-url',
    ]) {
      expect(() => parseOmcBaseUrl(invalid)).toThrow(InvalidOmcReference);
    }
  });
});

describe('normalizeOmcQuestionReference', () => {
  it('accepts direct question URLs and strips /edit, trailing slashes, query, and hash', () => {
    expect(normalizeOmcQuestionReference('https://omc.example.org/questions/1234')).toEqual({
      url: 'https://omc.example.org/questions/1234',
      questionId: 1234,
    });
    expect(normalizeOmcQuestionReference('  https://OMC.example.org/questions/1234/edit/?mode=review#top  ')).toEqual({
      url: 'https://omc.example.org/questions/1234',
      questionId: 1234,
    });
  });

  it('sanitizes deck-scoped question URLs to pure /questions/<id> URLs', () => {
    expect(normalizeOmcQuestionReference('https://omc.example.org/decks/56/questions/1234')).toEqual({
      url: 'https://omc.example.org/questions/1234',
      questionId: 1234,
    });
    expect(normalizeOmcQuestionReference('https://omc.example.org/decks/56/questions/1234/edit?next=2#q')).toEqual({
      url: 'https://omc.example.org/questions/1234',
      questionId: 1234,
    });
  });

  it('supports bare numeric IDs only when configuredBaseUrl is set', () => {
    expect(() => normalizeOmcQuestionReference('4711')).toThrow(InvalidOmcReference);
    expect(() => normalizeOmcQuestionReference('#4711')).toThrow(InvalidOmcReference);
    expect(normalizeOmcQuestionReference('4711', 'https://omc.example.org')).toEqual({
      url: 'https://omc.example.org/questions/4711',
      questionId: 4711,
    });
    expect(normalizeOmcQuestionReference('#4711', 'https://omc.example.org/')).toEqual({
      url: 'https://omc.example.org/questions/4711',
      questionId: 4711,
    });
  });

  it('enforces configuredBaseUrl origin and rejects deck-only or invalid URLs', () => {
    expect(() => normalizeOmcQuestionReference('https://other.example.org/questions/1234', 'https://omc.example.org'))
      .toThrow(InvalidOmcReference);
    expect(() => normalizeOmcQuestionReference('https://omc.example.org/decks/56'))
      .toThrow(/keinen reinen Deck-Link/);
    expect(() => normalizeOmcQuestionReference('https://omc.example.org/decks/56/edit'))
      .toThrow(/keinen reinen Deck-Link/);
    for (const invalid of [
      '',
      '   ',
      'http://omc.example.org/questions/12',
      'javascript:alert(1)',
      'https://user@omc.example.org/questions/12',
      'https://omc.example.org/questions/0',
      'https://omc.example.org/decks/0/questions/12',
      'https://omc.example.org/other/12',
      '9007199254740992',
    ]) {
      expect(() => normalizeOmcQuestionReference(invalid, invalid === '9007199254740992' ? 'https://omc.example.org' : undefined))
        .toThrow(InvalidOmcReference);
    }
  });
});

describe('normalizeOmcNote', () => {
  it('trims notes, returns null when empty, and enforces the 200-character limit', () => {
    expect(normalizeOmcNote(undefined)).toBeNull();
    expect(normalizeOmcNote(null)).toBeNull();
    expect(normalizeOmcNote('   ')).toBeNull();
    expect(normalizeOmcNote('  Beta-Blocker  ')).toBe('Beta-Blocker');
    expect(normalizeOmcNote('a'.repeat(200))).toHaveLength(200);
    expect(() => normalizeOmcNote('a'.repeat(201))).toThrow(InvalidOmcReference);
  });
});
