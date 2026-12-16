export interface ParsedMcOcr {
  warning?:string;
  stem: string;
  answers: { letter: string; text: string }[];
}

export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/([\p{L}])-\n([\p{Ll}])/gu, '$1$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const OPTION_LINE = /^\s*\(?([A-T])\)?[.):\-]\s+(.+)$/;

export function parseMcOcrText(raw: string): ParsedMcOcr {
  const cleaned = cleanOcrText(raw);
  if (!cleaned) return { stem: '', answers: [] };
  const lines = cleaned.split('\n');
  const stemLines: string[] = [];
  const answers: { letter: string; text: string }[] = [];
  let inAnswers = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (!inAnswers && stemLines.length > 0) stemLines.push('');
      continue;
    }
    const match = OPTION_LINE.exec(trimmed);
    if (match) {
      const letter = match[1]!;
      const text = match[2]!.trim();
      const expectedNext = String.fromCharCode(65 + answers.length);
      if (letter === expectedNext) {
        inAnswers = true;
        answers.push({ letter, text });
        continue;
      }
      return {stem:cleaned,answers:[],warning:'Antwort '+expectedNext+' erwartet, '+letter+' erkannt. Bitte die Buchstaben prüfen.'};
    }
    if (inAnswers && answers.length > 0) {
      const last = answers[answers.length - 1]!;
      last.text = `${last.text} ${trimmed}`.replace(/\s+/g, ' ').trim();
    } else {
      stemLines.push(trimmed);
    }
  }

  if (answers.length < 2) {
    return { stem: cleaned.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim(), answers: [] };
  }

  const stem = stemLines
    .join('\n')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { stem, answers };
}
