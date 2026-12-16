import { Management } from './management.js';
import type { Position } from '../storage/workbook.js';
import React, { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Link, useNavigate, useParams, useLocation } from 'react-router';
import {
  MantineProvider,
  ActionIcon,
  Button,
  TextInput,
  NumberInput,
  Radio,
  Checkbox,
  Group,
  Stack,
  Alert,
  Modal,
  Select,
  Badge,
  Drawer,
  Progress,
  SegmentedControl,
  Accordion,
  Skeleton,
  createTheme,
} from '@mantine/core';
import {
  BookOpen,
  ArrowRight,
  ArrowLeft,
  Share2,
  HelpCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  List,
  Download,
  Link2,
  FileCheck2,
  Users,
  CircleDashed,
  X,
  Image as ImageIcon,
  Pencil,
  ScanText,
  BookmarkCheck,
} from 'lucide-react';
import { QueryClient, QueryClientProvider, useQuery, useMutation } from '@tanstack/react-query';
import '@mantine/core/styles.css';
import './styles.css';
import { readLocal, saveLocal, remember, recentExams, forgetRecent } from './local.js';
import { api } from './api.js';
import type { ExamRecord, CaseRecord, QuestionRecord, PlacementRecord } from '../storage/workbook.js';
import type { Version } from '../omc/archive.js';
import { isQuestionHandled, progressLabels, type QuestionProgress } from './progress.js';
import { OmcReferenceModal } from './omc-reference.js';
import type { PeerInfo } from './use-collaboration.js';
import { listExamReferenceKeys, referenceImageKey } from './reference-image-store.js';
import type { OcrInsertResult } from './reference-panel.js';
const QuestionEditor = React.lazy(() =>
  import('./question-editor.js').then((module) => ({ default: module.QuestionEditor })),
);
const ReferencePanel = React.lazy(() =>
  import('./reference-panel.js').then((module) => ({ default: module.ReferencePanel })),
);

function Brand({ showHomeHint = false }: { showHomeHint?: boolean }) {
  return (
    <Link
      className="brand"
      to="/"
      title="Zur Startseite (Übersicht & neue Klausur)"
      aria-label="ExamSync – Zur Startseite"
    >
      <span className="brand-mark">
        <BookOpen size={21} strokeWidth={1.7} />
      </span>
      <span>
        examsync<span className="brand-period">.</span>
      </span>
      {showHomeHint && (
        <span className="brand-home-hint">
          <ArrowLeft size={12} aria-hidden="true" />
          Startseite
        </span>
      )}
    </Link>
  );
}
function Help({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const topics = [
    [
      'Gemeinsam starten',
      'Eine Person legt die Klausur an und teilt den Bearbeitungslink. Alle öffnen denselben Link – ohne Konto und ohne Namenseingabe. Bewahre ihn auf: Ohne den Link lässt sich die Klausur nicht wiederfinden.',
    ],
    [
      'Versionen und Fragennummern',
      'Wähle die Version auf deinem Klausurbogen und dann die ursprüngliche Fragennummer. Alle, die dieselbe Position öffnen, schreiben an derselben Frage. Version B ist eine Klausurversion; Antwort B ist eine Antwortmöglichkeit.',
    ],
    [
      'Leer, begonnen oder vollständig?',
      'Leer bedeutet: Es wurde noch kein Inhalt eingetragen. Begonnen bedeutet: Es gibt bereits Inhalt. Vollständig bedeutet: Fragentext, fünf ausgefüllte Antwortmöglichkeiten und eine ausgewählte richtige Antwort sind vorhanden. Das ist eine Orientierung zum Arbeitsstand und keine Prüfung der fachlichen Richtigkeit.',
    ],
    [
      'Antworten, Hinweise und Erklärungen',
      'Markiere bei einer Multiple-Choice-Frage genau eine richtige Antwort. Wenn ihr noch unsicher seid, lasst die Auswahl frei. Der Fragenhinweis hilft beim Lösen. Die Erklärung beschreibt die Lösung; Ein Antworthinweis erläutert eine einzelne Antwort. Alle drei Angaben sind optional.',
    ],
    [
      'Schneller eingeben',
      'Füge eine Frage mit A) bis E) auf eigenen Zeilen in den Fragentext ein. Du kannst die Aufteilung vorab prüfen. Außerhalb von Textfeldern wechselt Alt + Bild auf/ab die Frage. Alt + 1 bis 5 markiert die richtige Antwort.',
    ],
    [
      'Speichern und zusammenarbeiten',
      'Texte werden automatisch gespeichert und mit anderen geteilt. „Gespeichert“ erscheint nach der Bestätigung durch den Server. Bei einer kurzen Unterbrechung kannst du weiter schreiben. Lokale Entwürfe helfen beim Wiederherstellen; beachte dazu die Hinweise im Speicherstatus. Rückgängig betrifft deine eigenen Textänderungen.',
    ],
    [
      'Den Link weitergeben',
      'Es gibt einen gemeinsamen Bearbeitungslink. Wer ihn hat, kann Inhalte ändern und exportieren. Die Organisation kann die Bearbeitung pausieren oder den Link ersetzen. Teile den Link nur mit Personen, die mitarbeiten sollen.',
    ],
    [
      'Für OpenMultipleChoice exportieren',
      'Der Export lädt eine .omcarchive.json-Datei herunter. Importiere diese in OpenMultipleChoice (OMC). Leere Fragen werden ausgelassen; bei unvollständigen Inhalten erscheint eine Warnung. OMC übernimmt die Inhalte, aber keine Klausurversionen, ursprünglichen Nummern oder Arbeitsstände.',
    ],
    [
      '1:1-Altfragen aus OMC',
      'Kommt eine Frage unverändert aus OpenMultipleChoice (OMC), kannst du sie über „Als 1:1-Altfrage markieren“ mit ihrem OMC-Link hinterlegen. Sie zählt als erledigt, wird aber nicht erneut ins Archiv exportiert – stattdessen erhältst du beim Export eine Checkliste zum direkten Hinzufügen in OMC.',
    ],
  ];
  return (
    <Modal opened={opened} onClose={onClose} title="So funktioniert ExamSync" size="lg">
      <p className="muted">Ein gemeinsames Heft für eure Klausurrekonstruktion.</p>
      <Accordion variant="separated" defaultValue={topics[0]![0]}>
        {topics.map(([title, text]) => (
          <Accordion.Item key={title} value={title!}>
            <Accordion.Control>{title}</Accordion.Control>
            <Accordion.Panel>
              <p className="help-copy">{text}</p>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </Modal>
  );
}
function Failure({ error }: { error: Error | null }) {
  return error ? (
    <Alert color="red" role="alert" title="Das hat noch nicht geklappt">
      {error.message}
    </Alert>
  ) : null;
}
function Home() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const loginFailed = new URLSearchParams(search).get('login') === 'failed';
  const creationAuth = useQuery({
    queryKey: ['creation-auth'],
    queryFn: () => api<{ required: boolean; signedIn: boolean }>('/api/creation-auth'),
    staleTime: 0,
  });
  const [name, setName] = useState(''),
    [count, setCount] = useState<string | number>(40),
    [hasVersions, setHasVersions] = useState(''),
    [date, setDate] = useState('');
  const [hasCases, setHasCases] = useState(false);
  const [validation, setValidation] = useState(''),
    [help, setHelp] = useState(false);
  const [recent, setRecent] = useState(() => recentExams());
  const create = useMutation({
    mutationFn: () =>
      api<{ exam: ExamRecord; editPath: string }>('/api/exams', undefined, {
        name,
        questionCount: count,
        versions: hasVersions === 'yes' ? ['A', 'B', 'C', 'D'] : ['unversioned'],
        examAt: date || null,
        hasCases,
      }),
    onError(error) {
      if ('status' in error && error.status === 401) void creationAuth.refetch();
    },
    onSuccess(data) {
      const saved = remember({ name: data.exam.name, editPath: data.editPath });
      navigate(data.editPath, { state: { created: true, localSaved: saved } });
    },
  });
  return (
    <>
      <nav className="site-nav">
        <Brand />
        <Button
          variant="subtle"
          color="gray"
          leftSection={<HelpCircle size={17} />}
          onClick={() => setHelp(true)}
        >
          So funktioniert’s
        </Button>
      </nav>
      <main className="home-layout">
        <section className="home-intro">
          <p className="eyebrow">GEMEINSAM REKONSTRUIEREN</p>
          <h1>Klausur rekonstruieren</h1>
          <p className="intro">Legt eine Klausur an und teilt den Link mit eurer Gruppe.</p>
          <ol className="steps">
            <li>
              <span className="step-number">01</span>
              <div>
                <h2>Klausur anlegen</h2>
                <p>Name, Fragenanzahl und gegebenenfalls Versionen festlegen.</p>
              </div>
            </li>
            <li>
              <span className="step-number">02</span>
              <div>
                <h2>Link mit anderen teilen</h2>
                <p>Alle finden ihre Fragennummer und ergänzen gemeinsam die Inhalte.</p>
              </div>
            </li>
            <li>
              <span className="step-number">03</span>
              <div>
                <h2>In OMC weiterlernen</h2>
                <p>Fragen prüfen und als Archiv für OpenMultipleChoice herunterladen.</p>
              </div>
            </li>
          </ol>
          <div className="home-footnote">
            <Users size={17} />
            <span>Gemeinsam bearbeiten ohne Konto.</span>
          </div>
        </section>
        <section className="create-panel" aria-labelledby="create-heading">
          <div className="panel-heading">
            <span className="section-icon">
              <FileCheck2 size={21} />
            </span>
            <div>
              <h2 id="create-heading">Neue Klausur</h2>
              <p>Fragenanzahl und Versionen festlegen.</p>
            </div>
          </div>
          {creationAuth.isPending ? (
            <Skeleton height={100} aria-label="Anmeldestatus wird geladen" />
          ) : creationAuth.error ? (
            <Stack>
              <Failure error={creationAuth.error} />
              <Button onClick={() => void creationAuth.refetch()}>Erneut versuchen</Button>
            </Stack>
          ) : creationAuth.data?.required && !creationAuth.data.signedIn ? (
            <Stack>
              {loginFailed && (
                <Alert color="red" role="alert">
                  Die Anmeldung war nicht erfolgreich. Bitte versuche es erneut.
                </Alert>
              )}
              <p>
                Melde dich an, um eine Klausur anzulegen. Wer einen Bearbeitungslink hat, kann ohne Anmeldung
                mitarbeiten.
              </p>
              <Button component="a" href="/api/creation-auth/login">
                Anmelden
              </Button>
            </Stack>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim() || typeof count !== 'number' || count < 1 || count > 1000) {
                  setValidation('Bitte Klausurname und eine Fragenanzahl zwischen 1 und 1.000 eingeben.');
                  return;
                }
                if (!hasVersions) {
                  setValidation('Bitte angeben, ob es verschiedene Klausurversionen gibt.');
                  return;
                }
                setValidation('');
                create.mutate();
              }}
            >
              <Stack gap="lg">
                <TextInput
                  label="Klausurname"
                  description="Ein Name, den eure Mitstudierenden sofort erkennen."
                  required
                  maxLength={200}
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  placeholder="z. B. Pharmakologie · Winter 2026"
                />
                <NumberInput
                  hideControls
                  inputMode="numeric"
                  label="Anzahl der Fragen"
                  description="Die Anzahl auf einem Klausurbogen – sie gilt für jede Version."
                  required
                  min={1}
                  max={1000}
                  allowDecimal={false}
                  value={count}
                  onChange={setCount}
                />
                <Radio.Group
                  label="Gibt es verschiedene Klausurversionen?"
                  description="Bei mehreren Versionen stehen die Bögen A bis D zur Auswahl."
                  value={hasVersions}
                  onChange={setHasVersions}
                  required
                >
                  <Group mt="sm">
                    <Radio value="no" label="Nein, nur eine" />
                    <Radio value="yes" label="Ja, mehrere" />
                  </Group>
                </Radio.Group>
                <Checkbox
                  label="Die Klausur enthält Fallbeschreibungen"
                  checked={hasCases}
                  onChange={(e) => setHasCases(e.currentTarget.checked)}
                />
                <details className="optional-settings">
                  <summary>Optional: Klausurdatum</summary>
                  <TextInput
                    mt="sm"
                    type="date"
                    label="Klausurdatum"
                    value={date}
                    onChange={(e) => setDate(e.currentTarget.value)}
                  />
                </details>
                {validation && (
                  <Alert color="red" role="alert">
                    {validation}
                  </Alert>
                )}
                <Failure error={create.error} />
                <Button
                  type="submit"
                  loading={create.isPending}
                  size="md"
                  fullWidth
                  rightSection={<ArrowRight size={18} />}
                >
                  Klausur anlegen
                </Button>
                <p className="form-footnote">
                  <Link2 size={14} />
                  Den Bearbeitungslink erhältst du im nächsten Schritt.
                </p>
              </Stack>
            </form>
          )}
        </section>
        {recent.length > 0 && (
          <section className="recent">
            <div className="section-title">
              <h2>Zuletzt auf diesem Gerät</h2>
              <span className="muted">Nur in diesem Browser gespeichert</span>
            </div>
            {recent.map((r) => (
              <div className="recent-item" key={r.editPath}>
                <Link className="recent-row" to={r.editPath}>
                  <BookOpen size={20} />
                  <span>{r.name}</span>
                  <ArrowUpRight size={18} />
                </Link>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="md"
                  aria-label={`${r.name} aus Liste entfernen`}
                  onClick={() => setRecent(forgetRecent(r.editPath))}
                >
                  <X size={15} />
                </ActionIcon>
              </div>
            ))}
          </section>
        )}
      </main>
      <footer className="site-footer">
        <span>ExamSync · Klausurrekonstruktion</span>
        <button onClick={() => setHelp(true)}>Fragen? So funktioniert’s</button>
      </footer>
      <Help opened={help} onClose={() => setHelp(false)} />
    </>
  );
}
export type Metadata = {
  organizer: boolean;
  frozen: boolean;
  exam: ExamRecord;
  placements: PlacementRecord[];
  questions: QuestionRecord[];
  cases: CaseRecord[];
  generation: string;
  omcBaseUrl?: string | null;
};
function WorkbookRoute() {
  const { id } = useParams();
  const { hash } = useLocation();
  return <Workbook key={id + hash} id={id!} />;
}
function Workbook({ id }: { id: string }) {
  const navigate = useNavigate();
  const location = useLocation(),
    token = location.hash.slice(1);
  const state = location.state as { created?: boolean; localSaved?: boolean } | null;
  const [created] = useState(Boolean(state?.created)),
    [localSaveFailed] = useState(state?.localSaved === false);
  useEffect(() => {
    if (state?.created) navigate(`${location.pathname}${location.hash}`, { replace: true, state: null });
  }, [state?.created, location.pathname, location.hash, navigate]);
  const [sharing, setSharing] = useState(Boolean(state?.created)),
    [copied, setCopied] = useState(''),
    [help, setHelp] = useState(false),
    [drawer, setDrawer] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false),
    [metaName, setMetaName] = useState(''),
    [metaCount, setMetaCount] = useState<string | number>(40),
    [metaDate, setMetaDate] = useState(''),
    [metaHasCases, setMetaHasCases] = useState(false),
    [metaValidation, setMetaValidation] = useState('');

  const [metaRevision, setMetaRevision] = useState(0);
  const target = new URLSearchParams(location.search);
  const targetVersion = target.get('v') as Version | null;
  const targetNumber = Number(target.get('q'));
  const [version, setVersion] = useState<Version | null>(() =>
    readLocal<Version | null>(`examsync:version:${id}`, null),
  );
  const headingRef = useRef<HTMLDivElement>(null);
  const scrollAfterNavigation = useRef(false);
  useLayoutEffect(() => {
    if (!scrollAfterNavigation.current) return;
    scrollAfterNavigation.current = false;
    if (window.matchMedia('(max-width: 650px)').matches) {
      headingRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  });
  const positionKey = `examsync:questions:${id}`;
  const [lastQuestions, setLastQuestions] = useState(() =>
    readLocal<Partial<Record<Version, number>>>(positionKey, {}),
  );
  const [filter, setFilter] = useState('all'),
    [statuses, setStatuses] = useState<Record<string, QuestionProgress>>({});
  const [connected, setConnected] = useState(false),
    [exportReady, setExportReady] = useState(false),
    [exportRequest, setExportRequest] = useState(0);
  const [positionPeers, setPositionPeers] = useState<Record<string, PeerInfo[]>>({});
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [omcModalOpen, setOmcModalOpen] = useState(false);
  const [referenceKeys, setReferenceKeys] = useState<Set<string>>(() => new Set());
  const ocrInserterRef = useRef<((payload: { stem?: string; answers?: string[] }) => OcrInsertResult) | null>(
    null,
  );
  const refreshReferenceKeys = useCallback(() => {
    void listExamReferenceKeys(id).then(setReferenceKeys);
  }, [id]);
  useEffect(() => {
    refreshReferenceKeys();
  }, [refreshReferenceKeys]);
  const registerOcrInserter = useCallback(
    (inserter: ((payload: { stem?: string; answers?: string[] }) => OcrInsertResult) | null) => {
      ocrInserterRef.current = inserter;
    },
    [],
  );
  const query = useQuery({
    queryKey: ['exam', id, token],
    queryFn: () => api<Metadata>(`/api/exams/${id}`, token),
    enabled: Boolean(token),
  });
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  const refresh = useCallback(() => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = undefined;
      void query.refetch();
    }, 60);
  }, [query.refetch]);
  const onProgress = useCallback((next: Record<string, QuestionProgress>) => setStatuses(next), []);
  const onConnection = useCallback((online: boolean) => setConnected(online), []);
  const onExportReady = useCallback((ready: boolean) => setExportReady(ready), []);
  const onPeers = useCallback((peers: Record<string, PeerInfo[]>) => setPositionPeers(peers), []);
  const effectiveVersion =
    query.data?.exam.versions.length === 1
      ? query.data.exam.versions[0]!
      : query.data?.exam.versions.includes((targetVersion ?? version)!)
        ? (targetVersion ?? version)
        : null;
  const allocate = useMutation({
    mutationFn: (payload: {
      version: Version;
      number: number;
      existingOmc?: { url: string; note: string | null };
    }) => api(`/api/exams/${id}/positions`, token, payload),
    onSuccess: () => {
      setOmcModalOpen(false);
      refresh();
    },
  });
  const updateMeta = useMutation({
    mutationFn: (revision: number) =>
      api<ExamRecord>(
        `/api/exams/${id}`,
        token,
        {
          revision,
          name: metaName,
          questionCount: metaCount,
          examAt: metaDate || null,
          hasCases: metaHasCases,
        },
        'Die Klausurdaten konnten nicht gespeichert werden.',
        'PATCH',
      ),
    onSuccess() {
      setEditingMeta(false);
      refresh();
    },
  });
  const editPath = `/exam/${id}#${token}`;
  useEffect(() => {
    if (query.data) remember({ name: query.data.exam.name, editPath });
  }, [query.data?.exam.name, editPath]);
  useEffect(() => {
    if (!query.data) return;
    document.title = `${query.data.exam.name} · ExamSync`;
    return () => {
      document.title = 'ExamSync · Gemeinsam rekonstruieren';
    };
  }, [query.data?.exam.name]);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied('Link kopiert. Du kannst ihn jetzt weitergeben.');
    } catch {
      setCopied('Bitte den Link im Feld auswählen und manuell kopieren.');
    }
  }
  async function nativeShare(title: string, url: string) {
    try {
      await navigator.share({ title, url });
    } catch {
      /* User cancelled share sheet */
    }
  }
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const placementsByPosition = useMemo(() => {
    const map = new Map<string, PlacementRecord>();
    for (const p of query.data?.placements ?? []) map.set(`${p.version}/${p.number}`, p);
    return map;
  }, [query.data?.placements]);
  const linkedQuestionIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of query.data?.placements ?? [])
      counts.set(p.questionId, (counts.get(p.questionId) ?? 0) + 1);
    const linked = new Set<string>();
    for (const [qid, count] of counts) if (count > 1) linked.add(qid);
    return linked;
  }, [query.data?.placements]);
  const questionsById = useMemo(() => {
    const map = new Map<string, QuestionRecord>();
    for (const q of query.data?.questions ?? []) map.set(q.id, q);
    return map;
  }, [query.data?.questions]);
  const lastQuestion =
    effectiveVersion && targetVersion === effectiveVersion
      ? targetNumber
      : effectiveVersion
        ? lastQuestions[effectiveVersion]
        : undefined;
  const selected =
    query.data &&
    typeof lastQuestion === 'number' &&
    Number.isInteger(lastQuestion) &&
    lastQuestion >= 1 &&
    lastQuestion <= query.data.exam.questionCount
      ? lastQuestion
      : 1;
  useEffect(() => {
    setOmcModalOpen(false);
    allocate.reset();
  }, [effectiveVersion, selected]);
  if (!token)
    return (
      <main className="message-page">
        <Brand />
        <h1>Der Bearbeitungslink fehlt.</h1>
        <p>Öffne den vollständigen Link aus eurer Gruppe. Der Teil nach dem Zeichen # gehört dazu.</p>
        <Button component={Link} to="/">
          Zur Startseite
        </Button>
      </main>
    );
  if (query.isPending)
    return (
      <main className="message-page">
        <Brand />
        <p role="status">Klausur wird geladen …</p>
        <Skeleton height={60} mt="lg" />
        <Skeleton height={240} mt="lg" />
      </main>
    );
  if (query.error && !query.data)
    return (
      <main className="message-page">
        <Brand />
        <h1>Die Klausur ist gerade nicht erreichbar.</h1>
        <Failure error={query.error} />
        <Button mt="lg" onClick={() => query.refetch()}>
          Erneut versuchen
        </Button>
        <p>
          <Link to="/">Zur Startseite</Link>
        </p>
      </main>
    );
  const { exam, placements, questions, cases, generation } = query.data!;
  if (
    (target.has('q') || target.has('v')) &&
    (!targetVersion ||
      !exam.versions.includes(targetVersion) ||
      !Number.isInteger(targetNumber) ||
      targetNumber < 1 ||
      targetNumber > exam.questionCount)
  ) {
    return (
      <main className="message-page">
        <Brand />
        <h1>Diese Position ist nicht verfügbar.</h1>
        <Button component={Link} to={editPath}>
          Klausur öffnen
        </Button>
      </main>
    );
  }
  const position = (n: number) =>
    effectiveVersion ? placementsByPosition.get(`${effectiveVersion}/${n}`) : undefined;
  const progress = (n: number): QuestionProgress => {
    const p = position(n);
    return p ? (statuses[p.questionId] ?? 'empty') : 'empty';
  };
  const existingCount = Array.from({ length: exam.questionCount }, (_, i) => progress(i + 1)).filter(
    (p) => p === 'existing',
  ).length;
  const complete = Array.from({ length: exam.questionCount }, (_, i) => progress(i + 1)).filter(
    isQuestionHandled,
  ).length;
  const nextOpen = (() => {
    for (let offset = 1; offset <= exam.questionCount; offset++) {
      const n = ((selected - 1 + offset) % exam.questionCount) + 1;
      if (!isQuestionHandled(progress(n))) return n;
    }
    return null;
  })();
  const active = position(selected) ? questionsById.get(position(selected)!.questionId) : undefined;
  const canEditMeta = query.data!.organizer && !query.data!.frozen;
  function go(p: Position) {
    setVersion(p.version);
    saveLocal('examsync:version:' + id, p.version);
    setFilter('all');
    setDrawer(false);
    scrollAfterNavigation.current = true;
    const next = { ...lastQuestions, [p.version]: p.number };
    setLastQuestions(next);
    saveLocal(positionKey, next);
    navigate(location.pathname + '?v=' + p.version + '&q=' + p.number + location.hash, { replace: true });
  }
  function selectQuestion(number: number) {
    if (!effectiveVersion) return;
    if (targetVersion) {
      go({ version: effectiveVersion, number });
      return;
    }
    scrollAfterNavigation.current = true;
    const next = { ...lastQuestions, [effectiveVersion]: number };
    setLastQuestions(next);
    saveLocal(positionKey, next);
    setDrawer(false);
  }
  function chooseVersion(v: string | null) {
    if (targetVersion) navigate(editPath, { replace: true });
    scrollAfterNavigation.current = Boolean(v);
    setDrawer(false);
    setVersion(v as Version | null);
    setFilter('all');
    if (v) saveLocal(`examsync:version:${id}`, v);
  }
  const navigation = (
    <>
      <div className="nav-heading">
        <h2>Fragenübersicht</h2>
        <Badge variant="light" color="gray">
          {exam.questionCount}
        </Badge>
      </div>
      {exam.versions.length > 1 && (
        <Select
          label="Meine Klausurversion"
          description="Wie auf deinem Klausurbogen."
          mb="lg"
          data={exam.versions.map((v) => ({ value: v, label: `Version ${v}` }))}
          value={effectiveVersion}
          onChange={chooseVersion}
        />
      )}
      <div className="coverage">
        <div>
          <strong>
            {complete} von {exam.questionCount}
          </strong>
          <span>{existingCount > 0 ? `erledigt (davon ${existingCount} Altfragen)` : 'vollständig'}</span>
        </div>
        <Progress value={(100 * complete) / exam.questionCount} size={5} mt="sm" />
        <p>Inhalte ergänzen und eine richtige Antwort auswählen.</p>
        {nextOpen !== null && nextOpen !== selected && (
          <Button
            variant="subtle"
            size="compact-xs"
            mt="xs"
            rightSection={<ArrowRight size={13} />}
            onClick={() => selectQuestion(nextOpen)}
          >
            Nächste offene (Frage {nextOpen})
          </Button>
        )}
      </div>
      <SegmentedControl
        fullWidth
        size="xs"
        value={filter}
        onChange={setFilter}
        data={[
          { value: 'all', label: 'Alle' },
          { value: 'open', label: 'Offen' },
          { value: 'complete', label: existingCount > 0 ? 'Erledigt' : 'Vollständig' },
        ]}
      />
      <div className="question-grid">
        {Array.from({ length: exam.questionCount }, (_, i) => i + 1)
          .filter(
            (n) =>
              filter === 'all' ||
              (filter === 'open' ? !isQuestionHandled(progress(n)) : isQuestionHandled(progress(n))),
          )
          .map((n) => {
            const pos = position(n);
            const q = pos ? questionsById.get(pos.questionId) : undefined;
            const state = progress(n);
            const isExisting = state === 'existing';
            const linked = Boolean(pos && linkedQuestionIds.has(pos.questionId));
            const hasImg = !isExisting && Boolean(q?.images?.length);
            const missingImg = !isExisting && Boolean(q?.expectsImage && !q?.images?.length);
            const peers = effectiveVersion ? (positionPeers[`${effectiveVersion}/${n}`] ?? []) : [];
            const peerNames = peers.map((p) => p.name).join(', ');
            return (
              <button
                key={n}
                className={`${n === selected ? 'active' : ''} state-${state} ${peers.length > 0 ? 'has-peer' : ''}`}
                aria-label={`Frage ${n}, ${progressLabels[state]}${linked ? ', verknüpft' : ''}${missingImg ? ', Bild fehlt' : hasImg ? ', mit Bild' : ''}${peers.length > 0 ? `, aktiv: ${peerNames}` : ''}`}
                aria-current={n === selected ? 'step' : undefined}
                title={
                  peers.length > 0
                    ? `${peerNames} an dieser Frage`
                    : q?.existingOmc
                      ? `OMC #${q.existingOmc.questionId}${q.existingOmc.note ? ` · ${q.existingOmc.note}` : ''}`
                      : missingImg
                        ? 'Bild fehlt noch'
                        : hasImg
                          ? 'Bild vorhanden'
                          : undefined
                }
                onClick={() => selectQuestion(n)}
              >
                <span>{n}</span>
                {linked && <Link2 size={10} className="question-link-icon" aria-hidden="true" />}
                {(missingImg || hasImg) && (
                  <ImageIcon
                    size={10}
                    className={`question-image-icon ${missingImg ? 'is-missing' : 'is-present'}`}
                    aria-hidden="true"
                  />
                )}
                {peers.length > 0 && (
                  <span className="peer-dots" aria-hidden="true">
                    {peers.slice(0, 3).map((peer) => (
                      <span
                        key={peer.clientId}
                        className="peer-dot"
                        style={{ backgroundColor: peer.color }}
                      />
                    ))}
                    {peers.length > 3 && <span className="peer-more">+{peers.length - 3}</span>}
                  </span>
                )}
                {state === 'complete' ? (
                  <Check size={11} className="question-check" aria-hidden="true" />
                ) : isExisting ? (
                  <BookmarkCheck size={11} className="question-existing-icon" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
      </div>
      {filter === 'complete' && complete === 0 && (
        <p className="muted nav-empty">Noch keine vollständigen Fragen. Jeder Anfang zählt.</p>
      )}
      <div className="question-legend">
        <span>
          <span className="legend-empty" />
          Leer
        </span>
        <span>
          <span className="legend-started" />
          Begonnen
        </span>
        <span>
          <Check size={12} />
          Vollständig
        </span>
        {questions.some((q) => Boolean(q.existingOmc)) && (
          <span className="legend-existing">
            <BookmarkCheck size={12} aria-hidden="true" />
            1:1 Altfrage
          </span>
        )}
        {Object.keys(positionPeers).length > 0 && (
          <span>
            <span className="peer-dot legend-peer" />
            Aktiv
          </span>
        )}
        {questions.some((q) => !q.existingOmc && q.expectsImage && !q.images?.length) && (
          <span className="legend-image-missing">
            <ImageIcon size={11} />
            Bild fehlt
          </span>
        )}
        {questions.some((q) => !q.existingOmc && q.images?.length) && (
          <span className="legend-image-present">
            <ImageIcon size={11} />
            Mit Bild
          </span>
        )}
      </div>
      <p className="nav-note">„Vollständig“ beschreibt den Arbeitsstand, nicht die fachliche Richtigkeit.</p>
    </>
  );
  return (
    <>
      <nav className="site-nav workbook-nav">
        <Brand showHomeHint />
        <Group gap="xs">
          <Button
            variant="subtle"
            color="gray"
            leftSection={<HelpCircle size={17} />}
            onClick={() => setHelp(true)}
          >
            Hilfe
          </Button>
          <Button
            variant="outline"
            leftSection={<Share2 size={16} />}
            onClick={() => {
              setSharing(true);
              setCopied('');
            }}
          >
            Link teilen
          </Button>
        </Group>
      </nav>
      <main className={`workbook ${referenceOpen ? 'has-reference' : ''}`}>
        <header className="exam-header">
          <div>
            <div className="eyebrow">REKONSTRUKTIONSHEFT</div>
            <div className="exam-title-row">
              <h1>{exam.name}</h1>
              {canEditMeta && (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="md"
                  aria-label="Klausurdaten bearbeiten"
                  title="Klausurdaten bearbeiten"
                  onClick={() => {
                    setMetaRevision(exam.revision);
                    setMetaName(exam.name);
                    setMetaCount(exam.questionCount);
                    setMetaDate(exam.examAt ?? '');
                    setMetaHasCases(exam.hasCases);
                    setMetaValidation('');
                    updateMeta.reset();
                    setEditingMeta(true);
                  }}
                >
                  <Pencil size={16} />
                </ActionIcon>
              )}
            </div>
            <p className="exam-meta">
              {exam.questionCount} Fragen
              {exam.examAt
                ? ` · ${new Date(exam.examAt).toLocaleDateString('de-DE', { timeZone: 'UTC' })}`
                : ''}
              <span className="meta-divider">/</span>Gemeinsam bearbeiten · automatisch speichern
            </p>
          </div>
          <Group gap="xs">
            {query.data!.organizer && (
              <Management exam={exam} token={token} frozen={query.data!.frozen} ready={exportReady} />
            )}
            <Button
              className="header-export"
              variant="light"
              leftSection={<Download size={17} />}
              disabled={!exportReady || !effectiveVersion || allocate.isPending || updateMeta.isPending}
              onClick={() => setExportRequest((n) => n + 1)}
            >
              Prüfen & exportieren
            </Button>
          </Group>
        </header>
        {query.data!.frozen && <Alert>Bearbeitung pausiert. Der Export bleibt verfügbar.</Alert>}
        {query.isRefetchError && (
          <Alert color="yellow" role="alert" title="Fragenübersicht konnte nicht aktualisiert werden">
            Die zuletzt geladene Übersicht bleibt sichtbar.{' '}
            <Button variant="subtle" loading={query.isFetching} onClick={() => void query.refetch()}>
              Übersicht erneut laden
            </Button>
          </Alert>
        )}
        {!effectiveVersion ? (
          <section className="version-welcome">
            <span className="section-icon">
              <BookOpen size={24} />
            </span>
            <h2>Welche Version hast du?</h2>
            <p>
              Die Nummerierung kann sich zwischen Klausurversionen unterscheiden. Wähle die Version auf deinem
              Bogen, damit du an der richtigen Frage arbeitest.
            </p>
            <Select
              label="Meine Klausurversion"
              placeholder="Version auswählen"
              data={exam.versions.map((v) => ({ value: v, label: `Version ${v}` }))}
              value={version}
              onChange={chooseVersion}
            />
            <p className="muted">Du kannst deine Auswahl später jederzeit ändern.</p>
          </section>
        ) : (
          <div className={`workspace ${referenceOpen ? 'has-reference' : ''}`}>
            <aside className="desktop-navigation">{navigation}</aside>
            <section className="question">
              <nav className="mobile-navigation" aria-label="Fragennavigation">
                <ActionIcon
                  variant="default"
                  size={44}
                  aria-label="Vorherige Frage"
                  disabled={selected === 1}
                  onClick={() => selectQuestion(selected - 1)}
                >
                  <ChevronLeft size={19} />
                </ActionIcon>
                <Button variant="default" leftSection={<List size={17} />} onClick={() => setDrawer(true)}>
                  {effectiveVersion !== 'unversioned' && `${effectiveVersion} · `}Frage {selected} /{' '}
                  {exam.questionCount}
                </Button>
                <ActionIcon
                  variant="default"
                  size={44}
                  aria-label="Nächste Frage"
                  disabled={selected === exam.questionCount}
                  onClick={() => selectQuestion(selected + 1)}
                >
                  <ChevronRight size={19} />
                </ActionIcon>
              </nav>
              <Suspense fallback={<p role="status">Editor wird geladen …</p>}>
                <QuestionEditor
                  key={generation}
                  go={go}
                  count={exam.questionCount}
                  frozen={query.data!.frozen}
                  externalPending={allocate.isPending || updateMeta.isPending}
                  position={{ version: effectiveVersion, number: selected }}
                  hasCases={exam.hasCases}
                  cases={cases}
                  placements={placements}
                  versions={exam.versions}
                  examId={id!}
                  generation={generation}
                  token={token}
                  omcBaseUrl={query.data?.omcBaseUrl ?? null}
                  question={active}
                  questions={questions}
                  refresh={refresh}
                  onProgress={onProgress}
                  onConnection={onConnection}
                  onExportReady={onExportReady}
                  onPeers={onPeers}
                  onRegisterOcrInserter={registerOcrInserter}
                  exportRequest={exportRequest}
                  heading={
                    <div ref={headingRef} className="question-heading">
                      <h2>Frage {selected.toString().padStart(2, '0')}</h2>
                      {effectiveVersion !== 'unversioned' && (
                        <span className="question-version">
                          <span className="version-prefix">Version </span>{effectiveVersion}
                        </span>
                      )}
                      {progress(selected) === 'existing' ? (
                        <Badge
                          color="grape"
                          variant="light"
                          leftSection={<BookmarkCheck size={12} aria-hidden="true" />}
                        >
                          {progressLabels.existing}
                        </Badge>
                      ) : (
                        <Badge color="gray" variant="outline">
                          {progressLabels[progress(selected)]}
                        </Badge>
                      )}
                    </div>
                  }
                  referenceToggle={
                    <Button
                      className="reference-toggle"
                      aria-label="Klausurbogen"
                      variant={referenceOpen ? 'light' : 'subtle'}
                      color={referenceOpen ? 'ink' : 'gray'}
                      size="compact-sm"
                      leftSection={<ScanText size={16} />}
                      title="Foto des Klausurbogens lokal zum Abtippen anzeigen"
                      aria-pressed={referenceOpen}
                      onClick={() => setReferenceOpen((v) => !v)}
                    >
                      <span className="reference-label">Klausurbogen</span>
                      {referenceKeys.has(referenceImageKey(id, effectiveVersion, selected)) && (
                        <span className="reference-saved-dot" aria-hidden="true" />
                      )}
                    </Button>
                  }
                >
                  {!omcModalOpen && <Failure error={allocate.error} />}
                  {!active && (
                    <div className="empty-question">
                      <span className="empty-icon">
                        <CircleDashed size={30} strokeWidth={1.3} />
                      </span>
                      <h3>Noch kein Inhalt.</h3>
                      <p>
                        Öffne Frage {selected}, um sie einzugeben, oder verknüpfe direkt eine 1:1-Altfrage aus
                        OMC.
                      </p>
                      <Group gap="sm" justify="center" wrap="wrap">
                        <Button
                          loading={allocate.isPending && !omcModalOpen}
                          disabled={!connected || allocate.isPending || query.data!.frozen}
                          rightSection={<ArrowRight size={17} />}
                          onClick={() => allocate.mutate({ version: effectiveVersion, number: selected })}
                        >
                          Frage {selected} bearbeiten
                        </Button>
                        <Button
                          variant="light"
                          color="grape"
                          disabled={!connected || allocate.isPending || query.data!.frozen}
                          leftSection={<BookmarkCheck size={16} aria-hidden="true" />}
                          onClick={() => {
                            allocate.reset();
                            setOmcModalOpen(true);
                          }}
                        >
                          Als 1:1-Altfrage markieren
                        </Button>
                      </Group>
                    </div>
                  )}
                  <OmcReferenceModal
                    opened={omcModalOpen && !active}
                    onClose={() => {
                      if (!allocate.isPending) {
                        setOmcModalOpen(false);
                        allocate.reset();
                      }
                    }}
                    omcBaseUrl={query.data?.omcBaseUrl ?? null}
                    pending={allocate.isPending}
                    error={allocate.error}
                    onSubmit={(payload) =>
                      allocate.mutate({ version: effectiveVersion, number: selected, existingOmc: payload })
                    }
                  />
                </QuestionEditor>
              </Suspense>
              <div className="question-actions">
                <Button
                  variant="subtle"
                  color="gray"
                  disabled={selected === 1}
                  leftSection={<ChevronLeft size={17} />}
                  onClick={() => selectQuestion(selected - 1)}
                >
                  Zurück
                </Button>
                {nextOpen !== null && nextOpen !== selected ? (
                  <Button variant="subtle" size="compact-sm" onClick={() => selectQuestion(nextOpen)}>
                    Nächste offene ({nextOpen})
                  </Button>
                ) : (
                  <span>
                    {selected} / {exam.questionCount}
                  </span>
                )}
                <Button
                  variant="subtle"
                  color="gray"
                  disabled={selected === exam.questionCount}
                  rightSection={<ChevronRight size={17} />}
                  onClick={() => selectQuestion(selected + 1)}
                >
                  Weiter
                </Button>
              </div>
            </section>
            {referenceOpen && (
              <aside className="reference-column">
                <Suspense
                  fallback={
                    <p className="muted" role="status">
                      Klausurbogen-Vorlage wird geladen …
                    </p>
                  }
                >
                  <ReferencePanel
                    examId={id!}
                    version={effectiveVersion}
                    questionNumber={selected}
                    canInsert={Boolean(active && !active.existingOmc && !query.data!.frozen)}
                    onInsertOcr={(payload) =>
                      ocrInserterRef.current ? ocrInserterRef.current(payload) : null
                    }
                    onKeysChanged={refreshReferenceKeys}
                    onClose={() => setReferenceOpen(false)}
                  />
                </Suspense>
              </aside>
            )}
          </div>
        )}
      </main>
      <Drawer
        closeButtonProps={{ 'aria-label': 'Schließen' }}
        opened={drawer}
        onClose={() => setDrawer(false)}
        title="Frage auswählen"
        size="100%"
        className="question-drawer"
      >
        {navigation}
        <div className="drawer-export">
          <Button
            fullWidth
            variant="light"
            leftSection={<Download size={17} />}
            disabled={!exportReady || !effectiveVersion || allocate.isPending || updateMeta.isPending}
            onClick={() => {
              setDrawer(false);
              setExportRequest((n) => n + 1);
            }}
          >
            Prüfen & exportieren
          </Button>
        </div>
      </Drawer>
      <Modal
        opened={sharing}
        onClose={() => setSharing(false)}
        title={created ? 'Eure Klausur ist angelegt' : 'Gemeinsam weiterarbeiten'}
        size="md"
      >
        <div className="share-intro">
          <span className="section-icon">
            <Link2 size={24} />
          </span>
          <h3>Bearbeitungslink</h3>
          <p>
            Schicke ihn an deine Mitstudierenden. Alle mit dem Link können Fragen bearbeiten und exportieren.
          </p>
        </div>
        <Stack>
          <TextInput
            label="Gemeinsamer Bearbeitungslink"
            readOnly
            value={`${window.location.origin}${editPath}`}
            onFocus={(e) => e.currentTarget.select()}
          />
          <Group grow>
            <Button
              leftSection={copied.startsWith('Link kopiert') ? <Check size={17} /> : <Share2 size={17} />}
              onClick={() => copy(`${window.location.origin}${editPath}`)}
            >
              Link kopieren
            </Button>
            {canNativeShare && (
              <Button
                variant="light"
                leftSection={<Share2 size={17} />}
                onClick={() => void nativeShare(exam.name, `${window.location.origin}${editPath}`)}
              >
                Teilen
              </Button>
            )}
          </Group>
          {effectiveVersion && (
            <Button
              variant="light"
              onClick={() =>
                copy(
                  window.location.origin +
                    location.pathname +
                    '?v=' +
                    effectiveVersion +
                    '&q=' +
                    selected +
                    location.hash,
                )
              }
            >
              Link zu {effectiveVersion === 'unversioned' ? '' : effectiveVersion + ' · '}Frage {selected}{' '}
              kopieren
            </Button>
          )}
          {copied && (
            <p className="copy-result" role="status">
              {copied}
            </p>
          )}
          <div className="share-note">
            <strong>Zugang zur Klausur</strong>
            <p>
              Der Link ist euer Zugang zur Klausur. Alle mit dem Link dürfen mitarbeiten. Die Organisation
              kann die Bearbeitung pausieren oder den Link ersetzen.
            </p>
            {localSaveFailed && (
              <p role="alert">
                Der Link konnte nicht auf diesem Gerät gespeichert werden. Bitte kopiere ihn jetzt.
              </p>
            )}
          </div>
        </Stack>
      </Modal>
      <Modal
        opened={editingMeta}
        onClose={() => setEditingMeta(false)}
        title="Klausurdaten bearbeiten"
        size="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!metaName.trim() || typeof metaCount !== 'number' || metaCount < 1 || metaCount > 1000) {
              setMetaValidation('Bitte Klausurname und eine Fragenanzahl zwischen 1 und 1.000 eingeben.');
              return;
            }
            setMetaValidation('');
            updateMeta.mutate(metaRevision);
          }}
        >
          <Stack gap="md">
            <TextInput
              label="Klausurname"
              required
              maxLength={200}
              value={metaName}
              onChange={(e) => setMetaName(e.currentTarget.value)}
            />
            <NumberInput
              hideControls
              inputMode="numeric"
              label="Anzahl der Fragen"
              description="Kann erhöht oder bis zur höchsten bereits bearbeiteten Frage verringert werden."
              required
              min={1}
              max={1000}
              allowDecimal={false}
              value={metaCount}
              onChange={setMetaCount}
            />
            <TextInput
              type="date"
              label="Klausurdatum"
              value={metaDate}
              onChange={(e) => setMetaDate(e.currentTarget.value)}
            />
            <Checkbox
              label="Die Klausur enthält Fallbeschreibungen"
              checked={metaHasCases}
              onChange={(e) => setMetaHasCases(e.currentTarget.checked)}
            />
            {metaValidation && (
              <Alert color="red" role="alert">
                {metaValidation}
              </Alert>
            )}
            <Failure error={updateMeta.error} />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditingMeta(false)}>
                Abbrechen
              </Button>
              <Button type="submit" loading={updateMeta.isPending}>
                Speichern
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
      <Help opened={help} onClose={() => setHelp(false)} />
    </>
  );
}
const theme = createTheme({
  primaryColor: 'ink',
  colors: {
    ink: [
      '#eef4f7',
      '#dce8ef',
      '#b3ccdc',
      '#88afc6',
      '#6696b4',
      '#4e86a9',
      '#3e779b',
      '#2e6588',
      '#205371',
      '#163f57',
    ],
  },
  fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  headings: { fontFamily: 'Georgia, "Times New Roman", serif' },
  defaultRadius: 'sm',
  components: {
    Button: Button.extend({ defaultProps: { fw: 600 } }),
    Modal: Modal.extend({
      defaultProps: {
        centered: true,
        overlayProps: { backgroundOpacity: 0.25, blur: 0 },
        closeButtonProps: { 'aria-label': 'Schließen' },
      },
    }),
    TextInput: TextInput.extend({ defaultProps: { size: 'md' } }),
    NumberInput: NumberInput.extend({ defaultProps: { size: 'md' } }),
    Select: Select.extend({ defaultProps: { size: 'md' } }),
  },
});
export function App() {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
  );
  return (
    <MantineProvider theme={theme} forceColorScheme="light">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/exam/:id" element={<WorkbookRoute />} />
            <Route
              path="*"
              element={
                <main className="message-page">
                  <Brand />
                  <h1>Seite nicht gefunden</h1>
                  <Link to="/">Zur Startseite</Link>
                </main>
              }
            />
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </MantineProvider>
  );
}
