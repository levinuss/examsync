import { useMemo, useState } from 'react';
import { Alert, Checkbox, Badge, Button, Group, Modal, NativeSelect, Radio, Stack } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { Link2, History, Check, RefreshCw } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { answerMapping, similarity } from '../domain/matching.js';
import type { Index } from './question-index.js';
import type { WorkbookStore, PlacementRecord, Position, QuestionRecord } from '../storage/workbook.js';
import { readLocal, saveLocal } from './local.js';
import { api } from './api.js';
import { PrivateImage } from './question-images.js';
import type { Session } from './use-collaboration.js';

type LinkPreview = Awaited<ReturnType<WorkbookStore['previewLink']>>;

const positionLabel = ({ version, number }: Position) => `${version}/${number}`;
type OriginalQuestion = Awaited<ReturnType<WorkbookStore['originalLinkedQuestion']>>;
type LinkOperation =
  | {
      kind: 'link';
      position: Position;
      source: Position;
      answerOrder?: string[];
      merge?: boolean;
      fingerprint: string;
    }
  | { kind: 'undo'; position: Position; questionId: string };

function QuestionComparison({
  question,
  position,
  examId,
  token,
  choice,
  selected,
}: {
  question: OriginalQuestion | null;
  position: Position;
  examId: string;
  token: string;
  choice?: React.ReactNode;
  selected?: boolean;
}) {
  return (
    <section className="link-question" data-selected={selected || undefined}>
      <header>
        <h3>
          Version {position.version} · Frage {position.number}
        </h3>
        {choice}
      </header>
      {question ? (
        <div className="link-question-content">
          {question.existingOmc && (
            <div className="link-question-existing">
              <Badge color="grape" variant="light" size="sm">
                1:1-Altfrage · OMC #{question.existingOmc.questionId}
              </Badge>
              <p>
                <a href={question.existingOmc.url} target="_blank" rel="noopener noreferrer">
                  {question.existingOmc.url}
                </a>
              </p>
              {question.existingOmc.note && <p className="muted">{question.existingOmc.note}</p>}
            </div>
          )}
          {(question.stem || !question.existingOmc) && (
            <p className="link-question-stem">{question.stem || 'Fragentext fehlt'}</p>
          )}
          {question.answers.some((answer) => answer.text || answer.hint || answer.correct) && (
            <ul className="link-answer-list">
              {question.answers
                .filter((answer) => answer.text || answer.hint || answer.correct)
                .map((answer) => (
                  <li key={answer.id}>
                    <span>{answer.text || 'Ohne Antworttext'}</span>
                    {answer.correct && (
                      <span className="link-correct">
                        <Check size={13} aria-hidden="true" /> Richtig
                      </span>
                    )}
                    {answer.hint && <p className="muted">{answer.hint}</p>}
                  </li>
                ))}
            </ul>
          )}
          {question.hint && (
            <p>
              <strong>Fragenhinweis</strong>
              <br />
              {question.hint}
            </p>
          )}
          {question.explanation && (
            <p>
              <strong>Erklärung</strong>
              <br />
              {question.explanation}
            </p>
          )}
          {question.caseName && (
            <p>
              <strong>{question.caseName}</strong>
              <br />
              {question.caseText}
            </p>
          )}
          {question.imageIds.map((id) => (
            <PrivateImage key={id} examId={examId} token={token} image={{ id }} />
          ))}
        </div>
      ) : (
        <p className="link-question-content muted">Für diese Nummer wurde noch keine Frage erfasst.</p>
      )}
    </section>
  );
}

export function VersionLinks({
  renderTools,
  index,
  examId,
  token,
  position,
  placements,
  questions,
  session,
  disabled,
  refresh,
  onPendingChange,
}: {
  renderTools: (link?: React.ReactNode) => React.ReactNode;
  index: Index;
  examId: string;
  token: string;
  position: Position;
  placements: PlacementRecord[];
  questions: QuestionRecord[];
  session: Session;
  disabled: boolean;
  refresh: () => void;
  onPendingChange: (delta: number) => void;
}) {
  const narrow = useMediaQuery('(max-width: 650px)');
  const current = placements.find((item) => positionLabel(item) === positionLabel(position));
  const placedInVersion = new Set(
    placements.filter((item) => item.version === position.version).map((item) => item.questionId),
  );
  const rawCandidates = placements.filter((item) => !placedInVersion.has(item.questionId));
  const seenCandidateQuestions = new Set<string>();
  const candidates = rawCandidates.filter((item) => {
    if (seenCandidateQuestions.has(item.questionId)) return false;
    seenCandidateQuestions.add(item.questionId);
    return true;
  });
  const labels = new Map<string, string[]>();
  for (const item of rawCandidates)
    labels.set(item.questionId, [...(labels.get(item.questionId) ?? []), positionLabel(item)]);
  const candidateLabel = (item: PlacementRecord) => {
    const others = labels.get(item.questionId)!.slice(1);
    return others.length
      ? `Version ${item.version} · Frage ${item.number} (auch ${others.join(', ')})`
      : `Version ${item.version} · Frage ${item.number}`;
  };
  const peers = placements.filter(
    (item) => item.questionId === current?.questionId && item.version !== position.version,
  );
  const dismissKey = `examsync:dismissed-duplicates:${examId}`;
  const [dismissed, setDismissed] = useState(() => readLocal<string[]>(dismissKey, []));
  const [merge, setMerge] = useState(true);
  const [order, setOrder] = useState<string[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [opened, setOpened] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [selection, setSelection] = useState('');
  const [keepCurrent, setKeepCurrent] = useState<boolean | null>(null);
  const [reference, setReference] = useState<Position | null>(null);
  const originals = [current, ...peers].filter((item) => item?.hasOriginalQuestion);
  const activeReference =
    reference && originals.some((item) => item && positionLabel(item) === positionLabel(reference))
      ? reference
      : null;

  function request<T>(path: string, data: object): Promise<T> {
    return api<T>(`/api/exams/${examId}/links${path}`, token, data);
  }

  const original = useQuery({
    queryKey: ['original-linked-question', examId, token, activeReference, current?.questionId],
    queryFn: () => request<OriginalQuestion>('/original', activeReference!),
    enabled: activeReference !== null,
    retry: false,
  });

  const preview = useMutation({
    mutationFn: ({ version, number }: Position) =>
      request<LinkPreview>('/preview', { position, source: { version, number } }),
    onSuccess: (result) => {
      setOrder(null);
      setConfirmed(false);
      setMerge(true);
      setKeepCurrent(result.current ? null : false);
    },
  });
  const save = useMutation({
    mutationFn: (operation: LinkOperation) => request('', operation),
    onMutate: () => onPendingChange(1),
    onSettled: () => onPendingChange(-1),
    onSuccess: (_result, operation) => {
      setReference(operation.kind === 'link' && preview.data?.current ? operation.position : null);
      setOpened(false);
      setUndoOpen(false);
      refresh();
    },
    onError: refresh,
  });
  const source = candidates.find((item) => positionLabel(item) === selection);
  const comparison = preview.data;
  const sourceIsShared =
    source &&
    placements.some((item) => item.questionId === source.questionId && item.version !== source.version);
  const pair = (candidate: PlacementRecord) => [current?.questionId, candidate.questionId].sort().join(':');
  const byId = new Map(questions.map((q) => [q.id, q]));
  const suggestions = useMemo(
    () =>
      current && !peers.length
        ? candidates
            .map((item) => {
              const a = byId.get(current.questionId)?.existingOmc,
                b = byId.get(item.questionId)?.existingOmc;
              const left = index.get(current.questionId),
                right = index.get(item.questionId);
              const score =
                a || b
                  ? a && b && a.url === b.url
                    ? 2
                    : 0
                  : left && right
                    ? similarity(left.signature, right.signature)
                    : 0;
              return { item, score };
            })
            .filter(({ item, score }) => score > 0 && !dismissed.includes(pair(item)))
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
            .map((x) => x.item)
        : [],
    [current, index, placements, questions, position.version, dismissed],
  );
  const kept = keepCurrent ? comparison?.current : comparison?.candidate;
  const old = keepCurrent ? comparison?.candidate : comparison?.current;
  const canMerge = Boolean(kept && old && !kept.existingOmc && !old.existingOmc);
  const mapping = canMerge ? answerMapping(kept!.answers, old!.answers) : null;
  const emptyTarget = kept && !kept.existingOmc && !old;
  const resolved = order ?? mapping?.order ?? (emptyTarget ? kept.answers.map((a) => a.id) : undefined);
  const conflict =
    canMerge &&
    old!.answers.some((a, i) => a.correct && kept!.answers.some((b) => b.correct && b.id !== resolved?.[i]));
  const needsCheck = mapping?.confirm || conflict;
  const invalid =
    resolved &&
    (resolved.includes('') ||
      new Set(resolved).size !== kept?.answers.length ||
      resolved.length !== kept?.answers.length);
  const target = keepCurrent ? source : position;

  function open(source?: PlacementRecord) {
    save.reset();
    preview.reset();
    setSelection(source ? positionLabel(source) : '');
    setOpened(true);
    if (source) preview.mutate(source);
  }
  function compareSelected() {
    if (!source) return;
    save.reset();
    preview.mutate(source);
  }

  function dismiss(candidate: PlacementRecord) {
    const next = [...dismissed, pair(candidate)];
    setDismissed(next);
    saveLocal(dismissKey, next);
  }
  const busy = preview.isPending || save.isPending;
  const ready = !disabled && session.status === 'Gespeichert';

  return (
    <>
      {renderTools(
        candidates.length > 0 && !peers.length && (
          <Button
            variant="subtle"
            size="compact-sm"
            leftSection={<Link2 size={16} />}
            aria-label="Mit anderer Version verknüpfen"
            title="Mit anderer Version verknüpfen"
            disabled={!ready}
            onClick={() => open()}
          >
            Verknüpfen
          </Button>
        ),
      )}
      <div className="version-links">
        {peers.length > 0 && (
          <p className="muted">
            Gemeinsame Frage mit {peers.map(positionLabel).join(', ')}. Änderungen gelten für alle verknüpften
            Positionen.
          </p>
        )}
        {(originals.length > 0 || current?.canUndoLink) && (
          <Group gap="xs">
            {originals.map(
              (item) =>
                item &&
                positionLabel(item) !== (activeReference && positionLabel(activeReference)) && (
                  <Button
                    key={positionLabel(item)}
                    variant="light"
                    leftSection={<History size={16} />}
                    onClick={() => setReference({ version: item.version, number: item.number })}
                  >
                    Frühere Fassung {positionLabel(item)} ansehen
                  </Button>
                ),
            )}
            {current?.canUndoLink && (
              <Button
                variant="subtle"
                disabled={!ready}
                onClick={() => {
                  save.reset();
                  setUndoOpen(true);
                }}
              >
                Verknüpfung lösen
              </Button>
            )}
          </Group>
        )}
        {suggestions.map((candidate) => (
          <Alert key={candidate.questionId} title={`Mögliches Duplikat in ${positionLabel(candidate)}`}>
            <p>
              {byId.get(candidate.questionId)?.existingOmc
                ? 'Gleiche OMC-Referenz'
                : index.get(candidate.questionId)?.title.slice(0, 140)}
            </p>
            <Group gap="xs">
              <Button size="xs" disabled={!ready} onClick={() => open(candidate)}>
                Vergleichen
              </Button>
              <Button size="xs" variant="subtle" onClick={() => dismiss(candidate)}>
                Ausblenden
              </Button>
            </Group>
          </Alert>
        ))}
        <Modal
          opened={opened}
          onClose={() => {
            if (!busy) setOpened(false);
          }}
          title="Fragen verknüpfen"
          closeButtonProps={{ 'aria-label': 'Vergleich schließen' }}
          size="lg"
          fullScreen={narrow}
          classNames={{ header: 'link-modal-header', close: 'link-modal-close' }}
        >
          <Stack gap="lg">
            <div className="link-picker">
              <NativeSelect
                label="Frage aus anderer Version"
                disabled={busy}
                value={selection}
                data={[
                  { value: '', label: 'Auswählen …' },
                  ...candidates.map((item) => ({
                    value: positionLabel(item),
                    label: candidateLabel(item),
                  })),
                ]}
                onChange={(event) => {
                  setSelection(event.currentTarget.value);
                  preview.reset();
                  save.reset();
                }}
              />
              <Button
                variant="default"
                disabled={!source || !ready || save.isPending}
                loading={preview.isPending}
                onClick={compareSelected}
              >
                Fragen vergleichen
              </Button>
            </div>
            {preview.error && (
              <Alert color="red" role="alert">
                {preview.error.message}
              </Alert>
            )}
            {save.error && (!comparison || !source) && (
              <Alert color="red" role="alert">
                {save.error.message}
              </Alert>
            )}
            {comparison && source && (
              <>
                {Object.values(session.positionPeers).length > 0 &&
                  [position, source].some((p) => session.positionPeers[positionLabel(p)]?.length) && (
                    <Alert color="yellow">
                      Eine der Fassungen wird gerade bearbeitet. Bitte stimmt euch vor dem Verknüpfen ab.
                    </Alert>
                  )}
                {comparison.current && (
                  <p className="link-keep-note muted">
                    Die andere Fassung bleibt zum Nachschlagen und Kopieren verfügbar.
                  </p>
                )}
                <Radio.Group
                  label={comparison.current ? 'Welche Fassung soll gemeinsam bearbeitet werden?' : undefined}
                  value={keepCurrent === null ? '' : keepCurrent ? 'current' : 'candidate'}
                  onChange={(value) => {
                    setKeepCurrent(value === 'current');
                    setOrder(null);
                    setConfirmed(false);
                  }}
                >
                  <div className="link-comparison">
                    <QuestionComparison
                      question={comparison.current}
                      position={position}
                      examId={examId}
                      token={token}
                      selected={keepCurrent === true}
                      choice={
                        comparison.current && (
                          <Radio
                            value="current"
                            label="Diese Fassung behalten"
                            description={
                              source.canUndoLink || sourceIsShared
                                ? 'Die ausgewählte Frage ist bereits verknüpft und bleibt erhalten.'
                                : undefined
                            }
                            aria-label={`${positionLabel(position)} behalten`}
                            disabled={busy || source.canUndoLink || sourceIsShared}
                          />
                        )
                      }
                    />
                    <QuestionComparison
                      question={comparison.candidate}
                      position={source}
                      examId={examId}
                      token={token}
                      selected={keepCurrent === false}
                      choice={
                        comparison.current && (
                          <Radio
                            value="candidate"
                            label="Diese Fassung behalten"
                            aria-label={`${positionLabel(source)} behalten`}
                            disabled={busy}
                          />
                        )
                      }
                    />
                  </div>
                </Radio.Group>
                {keepCurrent !== null && canMerge && target && resolved && (
                  <>
                    <Checkbox
                      checked={merge}
                      onChange={(e) => setMerge(e.currentTarget.checked)}
                      label="Fehlende Angaben ergänzen"
                      description="Leere Textfelder, Lösung, Fall und fehlende Bilder aus der anderen Fassung übernehmen. Bestehende Angaben bleiben erhalten."
                    />
                    {needsCheck ? (
                      <Alert color="yellow" title="Zuordnung prüfen">
                        {conflict && (
                          <p>
                            Abweichende Lösungen. Die markierte Lösung der gewählten Fassung gilt für alle.
                          </p>
                        )}
                        {old!.answers.length !== kept!.answers.length ? (
                          <p>Unterschiedliche Anzahl von Antworten. Bitte vor dem Verknüpfen angleichen.</p>
                        ) : (
                          old!.answers.map((a, i) => (
                            <NativeSelect
                              key={a.id}
                              label={
                                positionLabel(target) +
                                ' · ' +
                                String.fromCharCode(65 + i) +
                                ' · ' +
                                (a.text || 'leer')
                              }
                              value={resolved[i] ?? ''}
                              data={kept!.answers.map((b, j) => ({
                                value: b.id,
                                label:
                                  String.fromCharCode(65 + j) +
                                  ' · ' +
                                  (b.text || 'leer') +
                                  (b.correct ? ' ✓' : ''),
                              }))}
                              onChange={(e) => {
                                const next = [...resolved];
                                next[i] = e.currentTarget.value;
                                setOrder(next);
                                setConfirmed(false);
                              }}
                            />
                          ))
                        )}
                        <Checkbox
                          mt="sm"
                          label="Zuordnung und Lösung geprüft"
                          checked={confirmed}
                          onChange={(e) => setConfirmed(e.currentTarget.checked)}
                        />
                      </Alert>
                    ) : (
                      <p className="muted">Die Antwortreihenfolge je Bogen bleibt erhalten.</p>
                    )}
                  </>
                )}
                {emptyTarget && resolved && (
                  <details>
                    <summary>Antworten auf deinem Bogen anders sortiert?</summary>
                    {resolved.map((id, i) => (
                      <NativeSelect
                        key={i}
                        label={'Antwort ' + String.fromCharCode(65 + i) + ' auf Bogen ' + position.version}
                        value={id}
                        data={kept.answers.map((b, j) => ({
                          value: b.id,
                          label: b.text || 'Antwort ' + String.fromCharCode(65 + j),
                        }))}
                        onChange={(e) => {
                          const next = [...resolved];
                          next[resolved.indexOf(e.currentTarget.value)] = id;
                          next[i] = e.currentTarget.value;
                          setOrder(next);
                        }}
                      />
                    ))}
                  </details>
                )}
                {invalid && <Alert color="yellow">Jede Antwort muss genau einmal vorkommen.</Alert>}
                <div className="link-confirm">
                  {save.error ? (
                    <>
                      <Alert color="red" role="alert">
                        {save.error.message}
                      </Alert>
                      <Button
                        variant="light"
                        leftSection={<RefreshCw size={16} />}
                        disabled={!ready || busy}
                        onClick={compareSelected}
                      >
                        Vergleich aktualisieren
                      </Button>
                    </>
                  ) : (
                    <Button
                      disabled={
                        !ready ||
                        busy ||
                        keepCurrent === null ||
                        Boolean(invalid) ||
                        Boolean(needsCheck && !confirmed)
                      }
                      loading={save.isPending}
                      leftSection={<Link2 size={17} />}
                      onClick={() =>
                        save.mutate({
                          kind: 'link',
                          position: keepCurrent
                            ? { version: source.version, number: source.number }
                            : position,
                          source: keepCurrent ? position : { version: source.version, number: source.number },
                          answerOrder: resolved,
                          merge: canMerge && merge,
                          fingerprint: comparison.fingerprint,
                        })
                      }
                    >
                      Fragen verknüpfen
                    </Button>
                  )}
                </div>
              </>
            )}
          </Stack>
        </Modal>
        {activeReference && (
          <section className="link-reference" aria-label="Frühere Fassung">
            <Group justify="space-between" align="center">
              <p className="muted">
                Frühere Fassung als Vorlage. Markiere und kopiere die Details, die du unten ergänzen möchtest.
              </p>
              <Button variant="subtle" onClick={() => setReference(null)}>
                Vorlage schließen
              </Button>
            </Group>
            {original.isPending && <p role="status">Frühere Fassung wird geladen …</p>}
            {original.error && (
              <Alert color="red" role="alert">
                {original.error.message}
              </Alert>
            )}
            {original.data && (
              <QuestionComparison
                question={original.data}
                position={activeReference}
                examId={examId}
                token={token}
              />
            )}
          </section>
        )}
        <Modal
          opened={undoOpen}
          onClose={() => {
            if (!save.isPending) setUndoOpen(false);
          }}
          title="Verknüpfung lösen?"
          closeButtonProps={{ 'aria-label': 'Schließen' }}
        >
          <Stack>
            <p>
              Diese Position kehrt zu ihrem vorherigen Stand zurück. Änderungen an der gemeinsamen Frage
              bleiben an ihren anderen Positionen erhalten.
            </p>
            {save.error && (
              <Alert color="red" role="alert">
                {save.error.message}
              </Alert>
            )}
            <Button
              disabled={!ready}
              loading={save.isPending}
              onClick={() => {
                if (current) save.mutate({ kind: 'undo', position, questionId: current.questionId });
              }}
            >
              Verknüpfung lösen
            </Button>
          </Stack>
        </Modal>
      </div>
    </>
  );
}
