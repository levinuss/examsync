import { fieldText } from '../domain/question-text.js';
import { parseMcOcrText } from './ocr-parser.js';
import { ExportDialog } from './export-dialog.js';
import { useQuestionIndex } from './question-index.js';
import { VersionOverview } from './version-overview.js';
import { useEffect, useState, useCallback, useRef, type KeyboardEvent, type ReactNode } from 'react';
import * as Y from 'yjs';
import { Alert, Button, Group, Modal, Textarea, Stack } from '@mantine/core';
import { Plus, Trash2, X, BookmarkCheck } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { api } from './api.js';
import { useCollaboration, type PeerInfo } from './use-collaboration.js';
import { TextField, SaveStatus } from './editor.js';
import { VersionLinks } from './version-links.js';
import { CaseEditor } from './case-editor.js';
import { QuestionImages } from './question-images.js';
import { OptionalField } from './optional-field.js';
import { ExistingOmcCard, OmcReferenceModal } from './omc-reference.js';
import { hasFieldContent } from './field-content.js';

import type { OcrInsertResult } from './reference-panel.js';
import { fragmentName } from '../domain/exam.js';
import { hasQuestionContent, type QuestionProgress } from './progress.js';
import type { Version } from '../omc/archive.js';

import type { CaseRecord, PlacementRecord, Position, QuestionRecord } from '../storage/workbook.js';
interface Props {
  heading: ReactNode;
  referenceToggle: ReactNode;
  children: ReactNode;
  count: number;
  go: (p: Position) => void;
  frozen: boolean;
  externalPending: boolean;
  position: Position;
  hasCases: boolean;
  cases: CaseRecord[];
  placements: PlacementRecord[];
  versions: Version[];
  examId: string;
  generation: string;
  token: string;
  omcBaseUrl: string | null;
  question: QuestionRecord | undefined;
  questions: QuestionRecord[];
  refresh: () => void;
  onProgress: (states: Record<string, QuestionProgress>) => void;
  onConnection: (online: boolean) => void;
  onExportReady?: (ready: boolean) => void;
  onPeers?: (peers: Record<string, PeerInfo[]>) => void;
  onRegisterOcrInserter?: (
    inserter: ((payload: { stem?: string; answers?: string[] }) => OcrInsertResult) | null,
  ) => void;
  exportRequest: number;
}
export function QuestionEditor({
  heading,
  referenceToggle,
  children,
  go,
  count,
  frozen,
  externalPending,
  examId,
  generation,
  token,
  omcBaseUrl,
  question,
  questions,
  refresh,
  versions,
  onProgress,
  onConnection,
  onExportReady,
  onPeers,
  onRegisterOcrInserter,
  exportRequest,
  position,
  hasCases,
  cases,
  placements,
}: Props) {
  const [pendingWrites, setPendingWrites] = useState(0);
  const onPendingChange = useCallback((delta: number) => setPendingWrites((n) => Math.max(0, n + delta)), []);
  const session = useCollaboration(examId, generation, token, refresh, frozen);
  const index = useQuestionIndex(session?.ready ? session.doc : undefined, questions);
  const [undo, setUndo] = useState<{ key: string } | null>(null);
  function offerUndo(key: string) {
    restore.reset();
    setUndo({ key });
  }
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 90000);
    return () => clearTimeout(t);
  }, [undo]);
  const restore = useMutation({
    mutationFn: () => api('/api/exams/' + examId + '/undo-removal', token, undo!),
    onMutate: () => onPendingChange(1),
    onSettled: () => onPendingChange(-1),
    onSuccess: () => {
      setUndo(null);
      refresh();
    },
  });
  const busy = pendingWrites > 0 || externalPending;
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  const previous = useRef({ key: '', id: '', existing: false });
  const [changed, setChanged] = useState('');
  useEffect(() => {
    const key = position.version + '/' + position.number;
    const prior = previous.current;
    if (prior.key !== key) setChanged('');
    else if (prior.id && (prior.id !== question?.id || (!prior.existing && question?.existingOmc)))
      setChanged(
        'Zuordnung geändert. Frühere Eingaben bleiben in der vorherigen Fassung oder hinter der Altfrage erhalten.',
      );
    previous.current = { key, id: question?.id ?? '', existing: Boolean(question?.existingOmc) };
  }, [question, position.version, position.number]);
  const activePositionKey = `${position.version}/${position.number}`;
  const exportReady = Boolean(
    session?.online && session.ready && !session.revoked && session.status === 'Gespeichert' && !busy,
  );
  useEffect(() => {
    onConnection(Boolean(session?.online && session.ready && !session.revoked));
  }, [session?.online, session?.ready, session?.revoked, onConnection]);
  useEffect(() => {
    onExportReady?.(exportReady);
  }, [exportReady, onExportReady]);
  useEffect(() => {
    if (session?.online) session.provider.setAwarenessField('position', activePositionKey);
  }, [session?.provider, session?.online, activePositionKey]);
  useEffect(() => {
    if (session?.positionPeers) onPeers?.(session.positionPeers);
  }, [session?.positionPeers, onPeers]);
  useEffect(
    () => onProgress(Object.fromEntries([...index].map(([id, q]) => [id, q.progress]))),
    [index, onProgress],
  );
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [omcModalOpen, setOmcModalOpen] = useState(false);
  const mutation = useMutation({
    mutationFn: async (
      operation:
        { kind: 'correct'; answerId: string | null } | { kind: 'add' } | { kind: 'remove'; answerId: string },
    ) => {
      if (!question) throw new Error('Frage fehlt.');
      return api<{ undoKey?: string }>(
        `/api/exams/${examId}/questions/${question.id}/answers`,
        token,
        { revision: question.revision, operation },
        'Die Änderung konnte nicht gespeichert werden.',
      );
    },
    onMutate: () => onPendingChange(1),
    onSettled: () => onPendingChange(-1),
    onSuccess: (data) => {
      if (data.undoKey) offerUndo(data.undoKey);
    },
    onError: refresh,
  });
  const omcMutation = useMutation({
    mutationFn: async (payload: { url: string | null; note?: string | null }) => {
      if (!question) throw new Error('Frage fehlt.');
      return api(
        `/api/exams/${examId}/questions/${question.id}/omc-reference`,
        token,
        {
          revision: question.revision,
          url: payload.url,
          ...(payload.note !== undefined ? { note: payload.note } : {}),
        },
        'Die OMC-Verknüpfung konnte nicht gespeichert werden.',
      );
    },
    onMutate: () => onPendingChange(1),
    onSettled: () => onPendingChange(-1),
    onSuccess: () => {
      setOmcModalOpen(false);
      refresh();
    },
    onError: refresh,
  });
  useEffect(() => {
    setRemoveId(null);
    setOmcModalOpen(false);
    mutation.reset();
    omcMutation.reset();
  }, [question?.id]);
  const useTextTabOrder = useRef(true);
  function navigateTextFields(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLElement) || !event.target.matches('[data-primary-field]')) return;
    if (event.key === 'Escape') {
      useTextTabOrder.current = false;
      return;
    }
    if (
      event.key !== 'Tab' ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing ||
      !useTextTabOrder.current
    )
      return;
    const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-primary-field]'));
    const index = fields.indexOf(event.target);
    const next = fields[index + (event.shiftKey ? -1 : 1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  const [paste, setPaste] = useState('');
  const parsed = parseMcOcrText(paste);
  const insert = useRef<((payload: { stem?: string; answers?: string[] }) => OcrInsertResult) | null>(null);
  useEffect(() => setPaste(''), [question?.id, activePositionKey]);
  const structuralDisabled =
    frozen || externalPending || !session?.online || !session.ready || session.revoked || pendingWrites > 0;
  const placement = placements.find(
    (item) => item.version === position.version && item.number === position.number,
  );
  const answerOrder = placement?.answerOrder;
  const orderedAnswers =
    answerOrder && question
      ? answerOrder.flatMap((id) => question.answers.filter((answer) => answer.id === id))
      : (question?.answers ?? []);
  useEffect(() => {
    if (!onRegisterOcrInserter) return;
    if (frozen || !question || question.existingOmc || !session?.ready || session.revoked) {
      onRegisterOcrInserter(null);
      return;
    }
    const doc = session.doc;
    const appendPlainText = (fragName: string, value: string) => {
      const fragment = doc.getXmlFragment(fragName);
      const paragraph = new Y.XmlElement('paragraph');
      const text = new Y.XmlText();
      text.insert(0, value);
      paragraph.insert(0, [text]);
      if (!hasFieldContent(doc, fragName) && fragment.length > 0) {
        fragment.delete(0, fragment.length);
      }
      fragment.insert(fragment.length, [paragraph]);
    };
    insert.current = (payload) => {
      if ((payload.answers?.length ?? 0) > orderedAnswers.length)
        return { insertedStem: false, insertedAnswers: 0, skippedAnswers: 0, tooMany: true };
      let insertedStem = false,
        insertedAnswers = 0,
        skippedAnswers = 0;
      doc.transact(() => {
        if (payload.stem?.trim()) {
          appendPlainText(fragmentName('question', question.id, 'text'), payload.stem.trim());
          insertedStem = true;
        }
        if (payload.answers?.length) {
          payload.answers.forEach((answerText, index) => {
            const target = orderedAnswers[index];
            if (!target || !answerText.trim()) return;
            const frag = fragmentName('answer', target.id, 'text');
            if (hasFieldContent(doc, frag)) {
              skippedAnswers++;
            } else {
              appendPlainText(frag, answerText.trim());
              insertedAnswers++;
            }
          });
        }
      });
      return { insertedStem, insertedAnswers, skippedAnswers };
    };
    onRegisterOcrInserter(insert.current);
    return () => {
      insert.current = null;
      onRegisterOcrInserter(null);
    };
  }, [onRegisterOcrInserter, question, session?.doc, session?.ready, session?.revoked, orderedAnswers]);
  useEffect(() => {
    function shortcut(e: globalThis.KeyboardEvent) {
      if (
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.repeat ||
        e.isComposing ||
        document.querySelector('[role="dialog"]')
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('input,textarea,select,[contenteditable="true"]')
      )
        return;
      const direction = e.key === 'PageUp' ? -1 : e.key === 'PageDown' ? 1 : 0;
      const number = position.number + direction;
      if (direction && number >= 1 && number <= count) {
        e.preventDefault();
        go({ ...position, number });
      }
      const i = Number(e.key) - 1;
      if (!structuralDisabled && question && !question.existingOmc && i >= 0 && i < 5 && orderedAnswers[i]) {
        e.preventDefault();
        mutation.mutate({ kind: 'correct', answerId: orderedAnswers[i]!.id });
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  const hasLocalContent = Boolean(
    question && session?.ready && (Boolean(question.caseId) || hasQuestionContent(session.doc, question)),
  );
  function renderTools(link?: ReactNode) {
    return (
      <div className="question-tools" role="group" aria-label="Fragewerkzeuge">
        {versions.length > 1 && (
          <VersionOverview
            count={count}
            placements={placements}
            questions={questions}
            index={index}
            go={go}
          />
        )}
        {link}
        {referenceToggle}
      </div>
    );
  }
  return (
    <>
      <div className="question-summary">
        {heading}
        <SaveStatus
          session={session && busy ? { ...session, status: 'Änderungen ausstehend' } : session}
          positionKey={activePositionKey}
        />
      </div>
      {versions.length > 1 && session?.ready ? (
        <VersionLinks
          renderTools={renderTools}
          index={index}
          key={`${position.version}/${position.number}`}
          examId={examId}
          token={token}
          position={position}
          placements={placements}
          questions={questions}
          session={session}
          disabled={structuralDisabled}
          refresh={refresh}
          onPendingChange={onPendingChange}
        />
      ) : (
        renderTools()
      )}
      {changed && (
        <Alert withCloseButton onClose={() => setChanged('')}>
          {changed}
        </Alert>
      )}
      {undo && (
        <Alert withCloseButton onClose={() => setUndo(null)}>
          Eintrag entfernt.{' '}
          <Button variant="subtle" disabled={busy} onClick={() => restore.mutate()}>
            Rückgängig
          </Button>
          {restore.error?.message}
        </Alert>
      )}
      {mutation.error && (
        <Alert color="red" role="alert">
          {mutation.error.message}
        </Alert>
      )}
      {children}
      {question &&
        session?.ready &&
        (question.existingOmc ? (
          <>
            <ExistingOmcCard
              existingOmc={question.existingOmc}
              hasPreservedContent={hasLocalContent}
              disabled={structuralDisabled}
              clearing={omcMutation.isPending}
              error={omcMutation.error}
              onEdit={() => {
                omcMutation.reset();
                setOmcModalOpen(true);
              }}
              onClear={() => {
                omcMutation.reset();
                omcMutation.mutate({ url: null });
              }}
            />
            {hasLocalContent && (
              <details className="optional-field">
                <summary>Gespeicherten Entwurf ansehen</summary>
                {[
                  ...['text', 'hint', 'comment'].map((f) => 'question/' + question.id + '/' + f),
                  ...orderedAnswers.flatMap((a) => ['answer/' + a.id + '/text', 'answer/' + a.id + '/hint']),
                ].map((name) => (
                  <p key={name}>{fieldText(session.doc, name)}</p>
                ))}
              </details>
            )}
          </>
        ) : (
          <div
            className="question-fields"
            onKeyDown={navigateTextFields}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) useTextTabOrder.current = true;
            }}
          >
            <div className="omc-flag-bar">
              <Button
                variant="subtle"
                color="grape"
                size="compact-sm"
                leftSection={<BookmarkCheck size={15} aria-hidden="true" />}
                disabled={structuralDisabled}
                onClick={() => {
                  omcMutation.reset();
                  setOmcModalOpen(true);
                }}
              >
                Als 1:1-Altfrage markieren
              </Button>
            </div>
            {hasCases && (
              <CaseEditor
                onPendingChange={onPendingChange}
                key={question.id}
                session={session}
                examId={examId}
                token={token}
                question={question}
                questions={questions}
                cases={cases}
                placements={placements}
                disabled={structuralDisabled}
                refresh={refresh}
              />
            )}
            <div
              onPasteCapture={(e) => {
                if (
                  frozen ||
                  session.revoked ||
                  e.clipboardData.files.length ||
                  !(e.target instanceof HTMLElement) ||
                  !e.target.matches('[data-primary-field]')
                )
                  return;
                const text = e.clipboardData.getData('text/plain'),
                  candidate = parseMcOcrText(text);
                if (candidate.stem && (candidate.answers.length >= 2 || candidate.warning)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setPaste(text);
                }
              }}
            >
              <QuestionImages
                onUndo={offerUndo}
                onPendingChange={onPendingChange}
                key={`${question.id}/images`}
                examId={examId}
                questionId={question.id}
                token={token}
                images={question.images ?? []}
                expectsImage={Boolean(question.expectsImage)}
                disabled={structuralDisabled}
                refresh={refresh}
              >
                <TextField
                  session={session}
                  entity="question"
                  id={question.id}
                  field="text"
                  label="Fragentext"
                  placeholder="Frage eingeben oder mit Antworten einfügen …"
                  limit={6000}
                />
              </QuestionImages>
            </div>
            <Modal opened={!!paste} onClose={() => setPaste('')} title="Frage aufteilen">
              <Stack>
                <Textarea
                  label="Eingefügter Text"
                  value={paste}
                  rows={7}
                  onChange={(e) => setPaste(e.currentTarget.value)}
                />
                {parsed.warning && <Alert color="yellow">{parsed.warning}</Alert>}
                {parsed.answers.map((a, i) => (
                  <div key={a.letter}>
                    {a.letter} · {a.text}{' '}
                    {orderedAnswers[i] &&
                    hasFieldContent(session.doc, 'answer/' + orderedAnswers[i]!.id + '/text')
                      ? '(bereits belegt, wird übersprungen)'
                      : ''}
                  </div>
                ))}
                <p>Fragentext wird angehängt. Bereits ausgefüllte Antworten bleiben erhalten.</p>
                {parsed.answers.length > orderedAnswers.length && (
                  <Alert color="yellow">Bitte zuerst weitere Antwortfelder hinzufügen.</Alert>
                )}
                <Group>
                  <Button
                    variant="default"
                    onClick={() => {
                      insert.current?.({ stem: paste });
                      setPaste('');
                    }}
                  >
                    Nur Text anhängen
                  </Button>
                  <Button
                    disabled={parsed.answers.length < 2 || parsed.answers.length > orderedAnswers.length}
                    onClick={() => {
                      insert.current?.({ stem: parsed.stem, answers: parsed.answers.map((a) => a.text) });
                      setPaste('');
                    }}
                  >
                    Aufteilen
                  </Button>
                </Group>
              </Stack>
            </Modal>
            <section className="answers-section" aria-label="Antworten">
              <div className="answers-title">
                <h3>Antwortmöglichkeiten</h3>
              </div>
              <p className="field-description">
                Eine Antwort als richtig markieren. Wenn ihr unsicher seid, bleibt die Auswahl frei.
              </p>
              <p className="field-description desktop-only">
                Tab springt zum nächsten Textfeld. Esc wechselt zur normalen Tab-Reihenfolge.
              </p>
              {orderedAnswers.map((answer, index) => (
                <section
                  className={`answer-editor ${question.correctAnswerId === answer.id ? 'is-correct' : ''}`}
                  key={answer.id}
                >
                  <div className="answer-heading">
                    <label>
                      <input
                        type="radio"
                        aria-label={`Antwort ${String.fromCharCode(65 + index)} als richtig markieren`}
                        name={`correct-${question.id}`}
                        disabled={structuralDisabled}
                        checked={question.correctAnswerId === answer.id}
                        onChange={() => mutation.mutate({ kind: 'correct', answerId: answer.id })}
                      />
                      <span className="answer-letter">{String.fromCharCode(65 + index)}</span>
                      {question.correctAnswerId === answer.id && (
                        <span className="correct-pill">Richtig</span>
                      )}
                    </label>
                    <Group gap={4}>
                      {question.correctAnswerId === answer.id && (
                        <Button
                          variant="subtle"
                          color="gray"
                          size="compact-xs"
                          disabled={structuralDisabled}
                          onClick={() => mutation.mutate({ kind: 'correct', answerId: null })}
                          aria-label="Richtige Antwort abwählen"
                          title="Auswahl aufheben"
                        >
                          <X size={13} />
                        </Button>
                      )}
                      <Button
                        variant="subtle"
                        color="gray"
                        size="compact-md"
                        disabled={structuralDisabled || question.answers.length <= 1}
                        onClick={() => setRemoveId(answer.id)}
                        aria-label={`Antwort ${String.fromCharCode(65 + index)} entfernen`}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </Group>
                  </div>
                  <TextField
                    session={session}
                    entity="answer"
                    id={answer.id}
                    field="text"
                    label={`Antwort ${String.fromCharCode(65 + index)} – Text`}
                    placeholder="Antwort ergänzen …"
                    compact
                  />
                  <OptionalField
                    key={answer.id}
                    doc={session.doc}
                    name={fragmentName('answer', answer.id, 'hint')}
                    label="Antworthinweis"
                    description="Warum ist genau diese Antwort richtig oder falsch? Das Feedback bleibt mit dieser Antwort verknüpft."
                  >
                    <TextField
                      session={session}
                      entity="answer"
                      id={answer.id}
                      field="hint"
                      label={`Antworthinweis zu Antwort ${String.fromCharCode(65 + index)}`}
                      placeholder="Begründung zu dieser Antwort …"
                      compact
                    />
                  </OptionalField>
                </section>
              ))}
              <Group mt="md" justify="space-between">
                <Button
                  variant="subtle"
                  leftSection={<Plus size={16} />}
                  disabled={structuralDisabled || question.answers.length >= 20}
                  onClick={() => mutation.mutate({ kind: 'add' })}
                >
                  Antwort hinzufügen
                </Button>
                <Button
                  variant="subtle"
                  color="gray"
                  disabled={structuralDisabled || question.correctAnswerId === null}
                  onClick={() => mutation.mutate({ kind: 'correct', answerId: null })}
                >
                  Auswahl aufheben
                </Button>
              </Group>
            </section>
            <section className="question-details">
              <h3>Mehr Kontext</h3>
              <OptionalField
                key={`${question.id}/hint`}
                doc={session.doc}
                name={fragmentName('question', question.id, 'hint')}
                label="Fragenhinweis"
                description="Ein kleiner Denkanstoß, der beim Lösen der Frage hilft, ohne die Lösung direkt zu verraten."
              >
                <TextField
                  session={session}
                  entity="question"
                  id={question.id}
                  field="hint"
                  label="Fragenhinweis"
                  placeholder="Ein hilfreicher Hinweis …"
                  compact
                />
              </OptionalField>
              <OptionalField
                key={`${question.id}/comment`}
                doc={session.doc}
                name={fragmentName('question', question.id, 'comment')}
                label="Erklärung zur Lösung"
                description="Erklärt hier den Lösungsweg oder die fachliche Begründung. Anders als der Hinweis darf die Erklärung die Lösung enthalten."
              >
                <TextField
                  session={session}
                  entity="question"
                  id={question.id}
                  field="comment"
                  label="Erklärung"
                  placeholder="Warum ist diese Lösung richtig?"
                  compact
                />
              </OptionalField>
            </section>
          </div>
        ))}
      <ExportDialog {...{ examId, token, position, go, versions, exportRequest, exportReady }} />
      {question && (
        <OmcReferenceModal
          opened={omcModalOpen}
          onClose={() => {
            if (!omcMutation.isPending) {
              setOmcModalOpen(false);
              omcMutation.reset();
            }
          }}
          omcBaseUrl={omcBaseUrl}
          initialUrl={question.existingOmc?.url}
          initialNote={question.existingOmc?.note ?? ''}
          hasExistingContent={hasLocalContent}
          isEditing={Boolean(question.existingOmc)}
          pending={omcMutation.isPending}
          error={omcMutation.error}
          onSubmit={(payload) => omcMutation.mutate(payload)}
        />
      )}
      <Modal opened={removeId !== null} onClose={() => setRemoveId(null)} title="Antwort entfernen?">
        <p>
          Die Antwort wird aus der Frage entfernt. Eine Markierung als richtige Antwort wird aufgehoben. Die
          übrigen Antworten bleiben erhalten.
        </p>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setRemoveId(null)}>
            Behalten
          </Button>
          <Button
            color="red"
            disabled={structuralDisabled}
            onClick={() => {
              if (removeId) mutation.mutate({ kind: 'remove', answerId: removeId });
              setRemoveId(null);
            }}
          >
            Antwort entfernen
          </Button>
        </Group>
      </Modal>
    </>
  );
}
