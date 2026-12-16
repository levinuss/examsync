import { useState } from 'react';
import { Alert, Button, Modal, Stack, Group, TextInput } from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api.js';
import { forgetRecent, remember } from './local.js';
import type { ExamRecord } from '../storage/workbook.js';
const labels = {
  freeze: 'Bearbeitung pausieren',
  resume: 'Bearbeitung fortsetzen',
  rotate: 'Link ersetzen',
  delete: 'Klausur löschen',
  restore: 'Sicherung wiederherstellen',
  snapshot: 'Jetzt sichern',
};
type Action = keyof typeof labels;
type Snapshot = { id: string; created_at: string; reason: string };
export function Management({
  exam,
  token,
  frozen,
  ready,
}: {
  exam: ExamRecord;
  token: string;
  frozen: boolean;
  ready: boolean;
}) {
  const [opened, open] = useState(false),
    [choice, choose] = useState<{ action: Action; key?: string; revision: number } | null>(null);
  const base = '/api/exams/' + exam.id;
  const list = useQuery({
    queryKey: ['snapshots', exam.id, token],
    enabled: opened,
    queryFn: () => api<Snapshot[]>(base + '/snapshots', token),
  });
  const save = useMutation({
    mutationFn: (body: NonNullable<typeof choice>) =>
      api<{ editPath?: string }>(base + '/manage', token, body),
    onSuccess(data, body) {
      if (body.action === 'snapshot') {
        choose(null);
        void list.refetch();
        return;
      }
      if (data.editPath) {
        remember({ name: exam.name, editPath: data.editPath });
        return;
      }
      if (body.action === 'delete') {
        forgetRecent('/exam/' + exam.id + '#' + token);
        window.location.replace('/');
        return;
      }
      window.location.reload();
    },
  });
  function select(action: Action, key?: string) {
    save.reset();
    choose({ action, key, revision: exam.revision });
  }
  return (
    <>
      <Button size="compact-sm" variant="subtle" onClick={() => open(true)}>
        Verwalten
      </Button>
      <Modal
        opened={opened}
        onClose={() => {
          if (!save.isPending && !save.data?.editPath) {
            open(false);
            choose(null);
          }
        }}
        title="Klausur verwalten"
      >
        {save.data?.editPath ? (
          <Stack>
            <p>Der bisherige Link ist ungültig. Kopiere den neuen Link und teile ihn mit deiner Gruppe.</p>
            <TextInput
              label="Neuer Bearbeitungslink"
              readOnly
              value={window.location.origin + save.data.editPath}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              onClick={() => {
                window.location.replace(save.data!.editPath!);
                window.location.reload();
              }}
            >
              Neu öffnen
            </Button>
          </Stack>
        ) : choice ? (
          <Stack>
            <strong>{labels[choice.action]}?</strong>
            {choice.action === 'restore' && (
              <p>
                Der aktuelle Stand wird gesichert und durch die Fassung vom{' '}
                {new Date(list.data?.find((s) => s.id === choice.key)?.created_at ?? '').toLocaleString(
                  'de-DE',
                )}{' '}
                ersetzt.
              </p>
            )}
            {choice.action === 'delete' && (
              <p>
                Die Klausur ist anschließend für alle unzugänglich. Gespeicherte Daten bleiben auf dem Server.
              </p>
            )}
            {choice.action === 'rotate' && <p>Alle bisherigen Links werden ungültig.</p>}
            {choice.action !== 'snapshot' && (
              <p>Alle Verbindungen werden getrennt. Bitte vorher alle Änderungen speichern lassen.</p>
            )}
            {save.error && <Alert color="red">{save.error.message}</Alert>}
            <Group>
              <Button variant="default" disabled={save.isPending} onClick={() => choose(null)}>
                Abbrechen
              </Button>
              <Button
                color={choice.action === 'delete' ? 'red' : undefined}
                loading={save.isPending}
                disabled={!ready}
                onClick={() => save.mutate(choice)}
              >
                {labels[choice.action]}
              </Button>
            </Group>
          </Stack>
        ) : (
          <Stack>
            {!ready && <p>Bitte zuerst eine Frage öffnen und auf die Speicherbestätigung warten.</p>}
            <Group>
              {([frozen ? 'resume' : 'freeze', 'rotate', 'delete'] as Action[]).map((action) => (
                <Button variant="light" size="xs" key={action} onClick={() => select(action)}>
                  {labels[action]}
                </Button>
              ))}
            </Group>
            <strong>Sicherungen</strong>
            <p>
              Die letzten 30 Stände enthalten Texte, Bilder und Zuordnungen. Lokale Bogenfotos bleiben auf
              deinem Gerät.
            </p>
            <Button variant="default" onClick={() => select('snapshot')}>
              Jetzt sichern
            </Button>
            {list.error && <Alert color="red">{list.error.message}</Alert>}
            {list.data?.map((item) => (
              <Button key={item.id} variant="subtle" onClick={() => select('restore', item.id)}>
                {new Date(item.created_at).toLocaleString('de-DE')} · {item.reason.split('|')[0]}
              </Button>
            ))}
          </Stack>
        )}
      </Modal>
    </>
  );
}
