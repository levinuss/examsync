import { expect, it } from 'vitest';
import { cleanOcrText, parseMcOcrText } from '../src/client/ocr-parser.js';

it('cleans OCR line breaks and German word hyphenation', () => {
  expect(cleanOcrText('Welche Aus-\nsage trifft nicht\r\nzu?   \n\n\nMehr Text')).toBe('Welche Aussage trifft nicht\nzu?\n\nMehr Text');
});

it('parses a German multiple-choice question with A-E options', () => {
  const raw = `12. Welche Aussage zur Pharmako-\nkinetik trifft am wenigsten zu?
A) Die Bioverfügbarkeit beträgt bei i.v.-Gabe 100 %.
B) Der First-Pass-Effekt tritt vor allem
nach oraler Gabe auf.
C) Die Halbwertszeit ist unabhängig von der Dosis.
D) Alle Arzneistoffe werden renal eliminiert.
E) Die Plasmaproteinbindung beeinflusst das Verteilungsvolumen.`;

  const parsed = parseMcOcrText(raw);
  expect(parsed.stem).toBe('12. Welche Aussage zur Pharmakokinetik trifft am wenigsten zu?');
  expect(parsed.answers).toEqual([
    { letter: 'A', text: 'Die Bioverfügbarkeit beträgt bei i.v.-Gabe 100 %.' },
    { letter: 'B', text: 'Der First-Pass-Effekt tritt vor allem nach oraler Gabe auf.' },
    { letter: 'C', text: 'Die Halbwertszeit ist unabhängig von der Dosis.' },
    { letter: 'D', text: 'Alle Arzneistoffe werden renal eliminiert.' },
    { letter: 'E', text: 'Die Plasmaproteinbindung beeinflusst das Verteilungsvolumen.' },
  ]);
});

it('falls back to stem-only when fewer than two sequential options are found', () => {
  const parsed = parseMcOcrText('Nur ein einfacher Fragentext ohne Optionen.');
  expect(parsed.stem).toBe('Nur ein einfacher Fragentext ohne Optionen.');
  expect(parsed.answers).toEqual([]);
});
