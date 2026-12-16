import { Columns2 } from 'lucide-react';
import { useState } from 'react';
import { Button, Modal, TextInput } from '@mantine/core';
import type { PlacementRecord, Position, QuestionRecord } from '../storage/workbook.js';
import type { Version } from '../omc/archive.js';
import type { Index } from './question-index.js';
import { progressLabels, isQuestionHandled } from './progress.js';

export function VersionOverview({
  placements,
  questions,
  index,
  go,
  count,
}: {
  placements: PlacementRecord[];
  questions: QuestionRecord[];
  index: Index;
  go: (p: Position) => void;
  count: number;
}) {
  const [opened, setOpen] = useState(false),
    [search, setSearch] = useState('');
  const trigger = (
    <Button
      variant="subtle"
      size="compact-sm"
      aria-label="Versionen abgleichen"
      leftSection={<Columns2 size={16} />}
      onClick={() => setOpen(true)}
    >
      Versionen<span className="overview-verb">&nbsp;abgleichen</span>
    </Button>
  );
  if (!opened) return trigger;
  const versions = new Set<Version>(),
    rows = new Map<string, Map<Version, Position>>();
  const byId = new Map(questions.map((q) => [q.id, q]));
  for (const p of placements) {
    if (!index.has(p.questionId) || index.get(p.questionId)?.progress === 'empty') continue;
    versions.add(p.version);
    if (!rows.has(p.questionId)) rows.set(p.questionId, new Map());
    rows.get(p.questionId)!.set(p.version, p);
  }
  const cols = [...versions].sort();
  const handled = new Set(
    [...rows.keys()]
      .filter((id) => isQuestionHandled(index.get(id)!.progress))
      .map((id) => byId.get(id)?.existingOmc?.url ?? id),
  );
  return (
    <>
      {trigger}
      <Modal opened onClose={() => setOpen(false)} title="Versionen abgleichen" size="xl">
        <strong>
          {handled.size} erledigte Fragen · {count} Fragen pro Bogen
        </strong>
        <p className="muted">
          Jede verknüpfte Frage zählt einmal. Ein Strich bedeutet nur, dass die Zuordnung unbekannt ist. Nicht
          alle Nummern müssen bekannt sein.
        </p>
        <TextInput label="Frage suchen" value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
        <div style={{ overflowX: 'auto' }}>
          <table className="version-table">
            <thead>
              <tr>
                <th>Frage</th>
                {cols.map((v) => (
                  <th key={v}>{v}</th>
                ))}
                <th>Stand</th>
              </tr>
            </thead>
            <tbody>
              {[...rows].map(([id, positions]) => {
                const item = index.get(id)!,
                  omc = byId.get(id)?.existingOmc;
                const title = omc
                  ? 'OMC #' + omc.questionId + ' ' + (omc.note ?? '')
                  : item.title || 'Ohne Fragentext';
                if (!title.toLowerCase().includes(search.toLowerCase())) return null;
                return (
                  <tr key={id}>
                    <td>{title.slice(0, 120)}</td>
                    {cols.map((v) => {
                      const p = positions.get(v);
                      return (
                        <td key={v}>
                          {p ? (
                            <Button
                              size="compact-sm"
                              variant="subtle"
                              aria-label={v + '/' + p.number}
                              onClick={() => {
                                go(p);
                                setOpen(false);
                              }}
                            >
                              {p.number}
                            </Button>
                          ) : (
                            '–'
                          )}
                        </td>
                      );
                    })}
                    <td>{progressLabels[item.progress]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!rows.size && <p>Noch keine Fragen erfasst.</p>}
      </Modal>
    </>
  );
}
