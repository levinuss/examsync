import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, Modal, Radio, Select, Stack } from '@mantine/core';
import { Copy, Download, ExternalLink, FileCheck2 } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { api } from './api.js';
import { readLocal, saveLocal } from './local.js';
import type { Archive, Version } from '../omc/archive.js';
import type { ExportExistingQuestion } from '../server/export.js';
import type { Position } from '../storage/workbook.js';
export function ExportDialog({
  examId,
  token,
  position,
  go,
  versions,
  exportRequest,
  exportReady,
}: {
  examId: string;
  token: string;
  position: Position;
  go: (p: Position) => void;
  versions: Version[];
  exportRequest: number;
  exportReady: boolean;
}) {
  const [exportOpen, setExportOpen] = useState(false),
    [scope, setScope] = useState(versions.length > 1 ? 'unique' : versions[0]!),
    [exportVersion, setExportVersion] = useState(versions[0]!);
  type ExportResult = {
    stamp: string;
    count: number;
    expectedCount: number;
    missing: number[];
    problems: { label: string; reasons: string[] }[];
    archive: Archive | null;
    filename: string;
    warnings: string[];
    includedIncomplete: { label: string; reasons: string[] }[];
    excludedIncomplete: { label: string; reasons: string[] }[];
    excludedEmpty: number;
    existingQuestions: ExportExistingQuestion[];
  };
  const [exported, setExported] = useState<ExportResult | null>(null);
  const checkedStorageKey = `examsync:export-omc-checked:${examId}:${scope === 'unique' ? 'all' : exportVersion}`;
  const [checkedExisting, setCheckedExisting] = useState<string[]>(() =>
    readLocal<string[]>(checkedStorageKey, []),
  );
  const [existingCopyStatus, setExistingCopyStatus] = useState('');
  const payload = scope === 'unique' ? {} : { version: versions.length > 1 ? exportVersion : versions[0] };
  const request = (preview: boolean) =>
    api<ExportResult>('/api/exams/' + examId + '/export', token, {
      ...payload,
      preview,
      expected: preview ? undefined : exported?.stamp,
    });
  const exporter = useMutation({ mutationFn: () => request(true), onSuccess: setExported });
  const file = useMutation({ mutationFn: () => request(false), onSuccess: download });
  function jump(label: string) {
    const first = label.split(',')[0]!;
    const [v, n] = first.includes('/') ? first.split('/') : ['unversioned', first.replace('Frage ', '')];
    setExportOpen(false);
    go({ version: v as Version, number: Number(n) });
  }
  useEffect(() => {
    if (exportRequest > 0) {
      setExportVersion(position.version);
      file.reset();
      setExportOpen(true);
      setExported(null);
      setExistingCopyStatus('');
      exporter.reset();
    }
  }, [exportRequest]);
  useEffect(() => {
    setCheckedExisting(readLocal<string[]>(checkedStorageKey, []));
    setExistingCopyStatus('');
  }, [checkedStorageKey]);
  function download(exported: ExportResult) {
    if (!exported?.archive) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(exported.archive, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = exported.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  function toggleCheckedExisting(url: string) {
    setCheckedExisting((prev) => {
      const next = prev.includes(url) ? prev.filter((item) => item !== url) : [...prev, url];
      saveLocal(checkedStorageKey, next);
      return next;
    });
  }
  function resetCheckedExisting() {
    setCheckedExisting([]);
    saveLocal(checkedStorageKey, []);
  }
  async function copyExistingList(items: ExportExistingQuestion[]) {
    const text = items
      .map(
        (item) =>
          `- [${item.labels.join(', ')}] ${item.url}${item.notes.length ? ` — ${item.notes.join('; ')}` : ''}`,
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setExistingCopyStatus('Liste mit Links in die Zwischenablage kopiert.');
    } catch {
      setExistingCopyStatus('Kopieren nicht möglich. Bitte die Links direkt in der Liste auswählen.');
    }
  }
  async function copyExistingIds(items: ExportExistingQuestion[]) {
    const text = items.map((item) => String(item.omcQuestionId)).join(', ');
    try {
      await navigator.clipboard.writeText(text);
      setExistingCopyStatus('OMC-Fragen-IDs in die Zwischenablage kopiert.');
    } catch {
      setExistingCopyStatus('Kopieren nicht möglich. Bitte die IDs manuell übertragen.');
    }
  }
  const existingExportHeading = (result: ExportResult) => {
    const existingCount = result.existingQuestions.length;
    if (existingCount === 0) {
      return !result.count
        ? 'Keine exportierbaren Fragen'
        : result.count === 1
          ? '1 Frage vorbereitet'
          : `${result.count} Fragen vorbereitet`;
    }
    const existingPart =
      existingCount === 1 ? '1 bestehende OMC-Frage' : `${existingCount} bestehende OMC-Fragen`;
    if (!result.count) return `${existingPart} (keine neuen Fragen)`;
    const newPart = result.count === 1 ? '1 neue Frage' : `${result.count} neue Fragen`;
    return `${newPart} vorbereitet · ${existingPart}`;
  };
  return (
    <Modal
      opened={exportOpen}
      onClose={() => setExportOpen(false)}
      title="Für OpenMultipleChoice exportieren"
      size="lg"
    >
      <p className="help-copy">Die Datei kann in OpenMultipleChoice (OMC) importiert werden.</p>
      {versions.length > 1 && (
        <Radio.Group
          label="Umfang"
          value={scope === 'unique' ? 'unique' : 'version'}
          onChange={(value) => {
            setScope(value);
            setExported(null);
          }}
        >
          <Stack>
            <Radio
              value="unique"
              label="Alle Versionen zusammen"
              description="Fragen aus allen vorhandenen Versionen, nach Version und Fragennummer sortiert."
              disabled={exporter.isPending || file.isPending}
            />
            <Radio
              value="version"
              label="Nur eine Klausurversion"
              description="Nur die Fragen dieser Version, in der Reihenfolge auf dem Klausurbogen."
              disabled={exporter.isPending || file.isPending}
            />
          </Stack>
          {scope !== 'unique' && (
            <Select
              label="Klausurversion"
              mt="sm"
              data={versions.map((v) => ({ value: v, label: `Version ${v}` }))}
              value={exportVersion}
              disabled={exporter.isPending || file.isPending}
              allowDeselect={false}
              onChange={(v) => {
                if (!v) return;
                setExportVersion(v as Version);
                setExported(null);
              }}
            />
          )}
        </Radio.Group>
      )}
      <div className="export-note">
        <p>
          Versionen, Fragennummern und Arbeitsstände werden nicht von OMC übernommen. Fragen mit Fragentext
          werden aufgenommen (ggf. mit Warnhinweis); als 1:1-Altfrage markierte Positionen erscheinen
          stattdessen als Link-Checkliste zum manuellen Hinzufügen in OMC; leere Fragen werden ausgelassen.
        </p>
      </div>
      <Button
        loading={exporter.isPending}
        disabled={!exportReady || file.isPending}
        leftSection={<FileCheck2 size={17} />}
        onClick={() => {
          file.reset();
          exporter.mutate();
        }}
      >
        Inhalte prüfen & Datei vorbereiten
      </Button>
      {exporter.error && (
        <Alert mt="md" color="red" role="alert">
          {exporter.error.message}
        </Alert>
      )}
      {exported && (
        <section className="export-result">
          <p>Formale Prüfung · Keine fachliche Bewertung</p>
          {scope === 'unique' ? (
            <p>
              {exported.count + exported.existingQuestions.length} erfasste Fragen bei{' '}
              {exported.expectedCount} Fragen pro Bogen. Unbekannte Zuordnungen sind zulässig.
            </p>
          ) : (
            exported.missing.length > 0 && (
              <details>
                <summary>{exported.missing.length} leere Positionen ausgelassen</summary>
                {exported.missing.map((n) => (
                  <Button
                    key={n}
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => {
                      setExportOpen(false);
                      go({ version: exportVersion, number: n });
                    }}
                  >
                    {n}
                  </Button>
                ))}
              </details>
            )
          )}
          {scope === 'unique' &&
            exported.count + exported.existingQuestions.length !== exported.expectedCount && (
              <Alert color="yellow">
                Die Anzahl weicht vom Bogen ab. Prüft fehlende Fragen oder mögliche Duplikate. Weitere
                Versionsnummern sind nicht erforderlich.
              </Alert>
            )}
          {exported.problems.map((item) => (
            <Alert key={item.label} color="red">
              <Button variant="subtle" onClick={() => jump(item.label)}>
                {item.label}
              </Button>
              {item.reasons.join(' · ')}
            </Alert>
          ))}
          {file.error && <Alert color="red">{file.error.message}</Alert>}
          <h3>{existingExportHeading(exported)}</h3>
          <Stack gap="sm" mt="sm">
            {exported.includedIncomplete.length > 0 && (
              <Alert
                color="yellow"
                title={`Unvollständig, aber aufgenommen (${exported.includedIncomplete.length})`}
              >
                <ul>
                  {exported.includedIncomplete.map((item, i) => (
                    <li key={i}>
                      <Button size="compact-xs" variant="subtle" onClick={() => jump(item.label)}>
                        {item.label}
                      </Button>{' '}
                      {item.reasons.join(' · ')}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            {exported.excludedIncomplete.length > 0 && (
              <Alert
                color="red"
                title={`Unvollständig und nicht aufgenommen (${exported.excludedIncomplete.length})`}
              >
                <ul>
                  {exported.excludedIncomplete.map((item, i) => (
                    <li key={i}>
                      <Button size="compact-xs" variant="subtle" onClick={() => jump(item.label)}>
                        {item.label}
                      </Button>{' '}
                      {item.reasons.join(' · ')}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            {exported.includedIncomplete.length === 0 &&
              exported.excludedIncomplete.length === 0 &&
              exported.count > 0 &&
              !exported.problems.length &&
              !exported.missing.length && <p>Keine formalen Lücken in den enthaltenen Fragen gefunden.</p>}
          </Stack>
          {exported.count > 0 ? (
            <>
              <Button
                mt="md"
                fullWidth
                leftSection={<Download size={17} />}
                disabled={!exportReady || !!exported.problems.length || exporter.isPending}
                loading={file.isPending}
                onClick={() => file.mutate()}
              >
                OMC-Archiv herunterladen
              </Button>
              <p className="muted">Ändert sich die Klausur vor dem Download, prüfe sie bitte erneut.</p>
            </>
          ) : (
            exported.existingQuestions.length === 0 && (
              <p className="muted">
                Ergänze mindestens einen Fragentext, damit Fragen exportiert werden können.
              </p>
            )
          )}
          {exported.existingQuestions.length > 0 && (
            <section className="export-existing" aria-label="Bestehende OMC-Fragen hinzufügen">
              <h4>
                {exported.count > 0
                  ? 'Schritt 2: Bestehende OMC-Fragen manuell zum Deck hinzufügen'
                  : 'Bestehende OMC-Fragen manuell zum Deck hinzufügen'}
              </h4>
              <p className="muted">
                {exported.count > 0
                  ? `Importiere zuerst das OMC-Archiv oben und füge anschließend diese ${exported.existingQuestions.length === 1 ? 'Altfrage' : `${exported.existingQuestions.length} Altfragen`} direkt in OMC zu deinem neuen Deck hinzu:`
                  : `Alle erfassten Inhalte dieser Auswahl sind 1:1-Altfragen. Es wird keine Archivdatei benötigt – füge diese ${exported.existingQuestions.length === 1 ? 'Frage' : `${exported.existingQuestions.length} Fragen`} direkt in OMC zu deinem Deck hinzu:`}
              </p>
              <Group gap="xs" wrap="wrap" className="export-existing-actions">
                <Button
                  variant="default"
                  size="compact-sm"
                  leftSection={<Copy size={14} aria-hidden="true" />}
                  onClick={() => void copyExistingList(exported.existingQuestions)}
                >
                  Liste kopieren
                </Button>
                <Button
                  variant="default"
                  size="compact-sm"
                  leftSection={<Copy size={14} aria-hidden="true" />}
                  onClick={() => void copyExistingIds(exported.existingQuestions)}
                >
                  IDs kopieren
                </Button>
                {exported.existingQuestions.some((item) => checkedExisting.includes(item.url)) && (
                  <Button variant="subtle" color="gray" size="compact-sm" onClick={resetCheckedExisting}>
                    Abgehakte zurücksetzen
                  </Button>
                )}
              </Group>
              {existingCopyStatus && (
                <p className="copy-result" role="status">
                  {existingCopyStatus}
                </p>
              )}
              <ul className="export-existing-list">
                {exported.existingQuestions.map((item) => {
                  const checked = checkedExisting.includes(item.url);
                  return (
                    <li key={item.url} className={`export-existing-item ${checked ? 'is-checked' : ''}`}>
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleCheckedExisting(item.url)}
                        aria-label={`${item.labels.join(', ')} (OMC #${item.omcQuestionId}) als erledigt abhaken`}
                      />
                      <div className="export-existing-details">
                        <div className="export-existing-meta">
                          <span className="export-existing-labels">{item.labels.join(', ')}</span>
                          <Badge size="xs" variant="light" color="grape">
                            OMC #{item.omcQuestionId}
                          </Badge>
                        </div>
                        <a
                          className="export-existing-link"
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{item.url}</span>
                          <ExternalLink size={13} aria-hidden="true" />
                        </a>
                        {item.notes.length > 0 && (
                          <p className="export-existing-note muted">{item.notes.join(' · ')}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </section>
      )}
    </Modal>
  );
}
