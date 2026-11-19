import { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, NativeSelect, Radio, Stack } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { fragmentName } from '../domain/exam.js';
import { fieldText, normalizeStem } from '../domain/question-text.js';
import type { WorkbookStore } from '../storage/workbook.js';
import type { PlacementRecord, Position } from '../storage/workbook.js';
import { readLocal, saveLocal } from './local.js';
import { PrivateImage } from './question-images.js';
import type { Session } from './use-collaboration.js';

type LinkPreview = Awaited<ReturnType<WorkbookStore['previewLink']>>;

const positionLabel = ({version, number}: Position) => `${version}/${number}`;
const letter = (index: number) => String.fromCharCode(65 + index);

function QuestionComparison({question, position, examId, token}: {
  question: LinkPreview['current']; position: Position; examId: string; token: string;
}) {
  return <section>
    <h3>{positionLabel(position)}</h3>
    {question ? <>
      <p>{question.stem || 'Fragentext fehlt'}</p>
      <ol type="A">{question.answers.map(answer => <li key={answer.id}>
        {answer.text || 'Leer'} {answer.correct && <strong>(Richtig)</strong>}
        {answer.hint && <div className="muted">Antworthinweis: {answer.hint}</div>}
      </li>)}</ol>
      {question.hint && <p>Fragenhinweis: {question.hint}</p>}
      {question.explanation && <p>Erklärung: {question.explanation}</p>}
      {question.caseName && <p><strong>{question.caseName}</strong> {question.caseText}</p>}
      {question.imageIds.map(id => <PrivateImage key={id} examId={examId} token={token} image={{id}}/>)}
    </> : <p>Diese Position ist noch leer.</p>}
  </section>;
}

export function VersionLinks({examId, token, position, placements, session, disabled, refresh, onPendingChange}: {
  examId: string; token: string; position: Position; placements: PlacementRecord[];
  session: Session; disabled: boolean; refresh: () => void; onPendingChange: (delta: number) => void;
}) {
  const current = placements.find(item => positionLabel(item) === positionLabel(position));
  const placedInVersion = new Set(placements.filter(item => item.version === position.version).map(item => item.questionId));
  const candidates = placements.filter(item => !placedInVersion.has(item.questionId));
  const peers = placements.filter(item => item.questionId === current?.questionId && item.version !== position.version);
  const dismissKey = `examsync:dismissed-duplicates:${examId}`;
  const [dismissed, setDismissed] = useState(() => readLocal<string[]>(dismissKey, []));
  const [matches, setMatches] = useState<string[]>([]);
  const [opened, setOpened] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [selection, setSelection] = useState('');
  const [keepCurrent, setKeepCurrent] = useState<boolean | null>(null);
  const [answerOrder, setAnswerOrder] = useState<string[]>([]);

  useEffect(() => {
    if (!current) return;
    const doc = session.doc;
    const stem = (id: string) => normalizeStem(fieldText(doc, fragmentName('question', id, 'text')));
    const calculate = () => {
      const text = stem(current.questionId);
      setMatches(text ? [...new Set(placements
        .filter(item => item.version !== position.version && item.questionId !== current.questionId && stem(item.questionId) === text)
        .map(item => item.questionId))] : []);
    };
    let timer: ReturnType<typeof setTimeout>;
    const onUpdate = () => { clearTimeout(timer); timer = setTimeout(calculate, 250); };
    calculate();
    doc.on('update', onUpdate);
    return () => { clearTimeout(timer); doc.off('update', onUpdate); };
  }, [current, placements, position.version, session.doc]);

  async function request<T>(path: string, data: object): Promise<T> {
    const response = await fetch(`/api/exams/${examId}/links${path}`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    return result;
  }

  function chooseOrder(preview: LinkPreview, keep: boolean) {
    const canonical = keep ? preview.current! : preview.candidate;
    const replaced = keep ? preview.candidate : preview.current;
    const guessed = replaced?.answers.map(answer => {
      const text = normalizeStem(answer.text);
      const matches = text ? canonical.answers.filter(option => normalizeStem(option.text) === text) : [];
      return matches.length === 1 ? matches[0]!.id : undefined;
    });
    setAnswerOrder(guessed && guessed.length === canonical.answers.length &&
      guessed.every((id): id is string => id !== undefined) && new Set(guessed).size === guessed.length
      ? guessed : canonical.answers.map(answer => answer.id));
  }

  const preview = useMutation({
    mutationFn: ({version, number}: Position) => request<LinkPreview>('/preview', {position, source: {version, number}}),
    onSuccess: result => {
      setKeepCurrent(result.current ? null : false);
      if (!result.current) chooseOrder(result, false);
    },
  });
  const save = useMutation({
    mutationFn: (operation: object) => request('', operation),
    onMutate: () => onPendingChange(1),
    onSettled: () => onPendingChange(-1),
    onSuccess: () => { setOpened(false); setUndoOpen(false); refresh(); },
    onError: refresh,
  });
  const source = candidates.find(item => positionLabel(item) === selection);
  const comparison = preview.data;
  const canonical = keepCurrent === null ? null : keepCurrent ? comparison?.current : comparison?.candidate;
  const pair = (candidate: PlacementRecord) => [current?.questionId, candidate.questionId].sort().join(':');
  const suggestions = current && !peers.length ? candidates.filter((candidate, index) =>
    matches.includes(candidate.questionId) && !dismissed.includes(pair(candidate)) &&
    candidates.findIndex(item => item.questionId === candidate.questionId) === index) : [];

  function open(source?: PlacementRecord) {
    save.reset();
    preview.reset();
    setSelection(source ? positionLabel(source) : '');
    setOpened(true);
    if (source) preview.mutate(source);
  }
  function dismiss(candidate: PlacementRecord) {
    const next = [...dismissed, pair(candidate)];
    setDismissed(next);
    saveLocal(dismissKey, next);
  }
  const busy = preview.isPending || save.isPending;
  const ready = !disabled && session.status === 'Gespeichert';

  return <div className="version-links">
    {peers.length > 0 && <p className="muted">Gemeinsame Frage mit {peers.map(positionLabel).join(', ')}. Änderungen gelten für alle verknüpften Positionen.</p>}
    {candidates.length > 0 && !peers.length &&
      <Button variant="subtle" disabled={!ready} onClick={() => open()}>Mit anderer Version verknüpfen</Button>}
    {current?.canUndoLink && <Button variant="subtle" disabled={!ready} onClick={() => { save.reset(); setUndoOpen(true); }}>Verknüpfung lösen</Button>}
    {suggestions.map(candidate => <Alert key={candidate.questionId} title={`Mögliches Duplikat in ${positionLabel(candidate)}`}>
      <Group gap="xs">
        <Button size="xs" disabled={!ready} onClick={() => open(candidate)}>Vergleichen</Button>
        <Button size="xs" variant="subtle" onClick={() => dismiss(candidate)}>Ausblenden</Button>
      </Group>
    </Alert>)}
    <Modal opened={opened} onClose={() => { if (!busy) setOpened(false); }} title="Fragen verknüpfen" size="lg">
      <Stack>
        <NativeSelect label="Frage aus anderer Version" disabled={busy} value={selection}
          data={[{value: '', label: 'Auswählen …'}, ...candidates.map(item => ({value: positionLabel(item), label: positionLabel(item)}))]}
          onChange={event => { setSelection(event.currentTarget.value); preview.reset(); save.reset(); }}/>
        <Button variant="light" disabled={!source || !ready || busy} onClick={() => { if (source) { save.reset(); preview.mutate(source); } }}>Fragen vergleichen</Button>
        {preview.error && <Alert color="red" role="alert">{preview.error.message}</Alert>}
        {comparison && source && <>
          <div className="link-comparison">
            <QuestionComparison question={comparison.current} position={position} examId={examId} token={token}/>
            <QuestionComparison question={comparison.candidate} position={source} examId={examId} token={token}/>
          </div>
          {comparison.current && <Radio.Group label="Welche Frage soll gemeinsam weiterbearbeitet werden?"
            value={keepCurrent === null ? '' : keepCurrent ? 'current' : 'candidate'} onChange={value => { setKeepCurrent(value === 'current'); chooseOrder(comparison, value === 'current'); }}>
            <Stack gap="xs" mt="xs">
              <Radio value="current" label={positionLabel(position)} disabled={busy || source.canUndoLink || placements.some(item => item.questionId === source.questionId && item.version !== source.version)}/>
              <Radio value="candidate" label={positionLabel(source)} disabled={busy}/>
            </Stack>
          </Radio.Group>}
          {comparison.current && keepCurrent !== null && <p className="muted">Die bisherige Frage an {positionLabel(keepCurrent ? source : position)} wird beim Lösen der Verknüpfung wiederhergestellt.</p>}
          {canonical && answerOrder.map((id, index) => <NativeSelect key={index}
            label={`Antwort ${letter(index)} auf Bogen ${(keepCurrent ? source : position).version}`}
            disabled={busy} value={id}
            data={canonical.answers.map((answer, slot) => ({value: answer.id, label: `${letter(slot)} · ${answer.text || 'Leer'}${answer.correct ? ' (Richtig)' : ''}`}))}
            onChange={event => {
              const nextId = event.currentTarget.value;
              setAnswerOrder(order => order.map((answer, slot) => slot === index ? nextId : answer === nextId ? id : answer));
            }}/>)}
          <Button disabled={!ready || busy || keepCurrent === null} loading={save.isPending} onClick={() => save.mutate({
            kind: 'link',
            position: keepCurrent ? {version: source.version, number: source.number} : position,
            source: keepCurrent ? position : {version: source.version, number: source.number},
            fingerprint: comparison.fingerprint, answerOrder,
          })}>Gemeinsame Frage verknüpfen</Button>
        </>}
        {save.error && <Alert color="red" role="alert">{save.error.message}</Alert>}
      </Stack>
    </Modal>
    <Modal opened={undoOpen} onClose={() => { if (!save.isPending) setUndoOpen(false); }} title="Verknüpfung lösen?">
      <Stack>
        <p>Diese Position kehrt zu ihrem vorherigen Stand zurück. Änderungen an der gemeinsamen Frage bleiben an ihren anderen Positionen erhalten.</p>
        {save.error && <Alert color="red" role="alert">{save.error.message}</Alert>}
        <Button disabled={!ready} loading={save.isPending} onClick={() => {
          if (current) save.mutate({kind: 'undo', position, questionId: current.questionId});
        }}>Verknüpfung lösen</Button>
      </Stack>
    </Modal>
  </div>;
}
