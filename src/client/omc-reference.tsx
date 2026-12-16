import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { BookmarkCheck, ExternalLink, RotateCcw } from 'lucide-react';
import {
  InvalidOmcReference,
  normalizeOmcNote,
  normalizeOmcQuestionReference,
  type ExistingOmcReference,
} from '../domain/omc-reference.js';

interface OmcReferenceModalProps {
  opened: boolean;
  onClose: () => void;
  omcBaseUrl: string | null;
  initialUrl?: string;
  initialNote?: string;
  hasExistingContent?: boolean;
  isEditing?: boolean;
  pending: boolean;
  error: Error | null;
  onSubmit: (payload: { url: string; note: string | null }) => void;
}

/** Modal for linking or editing a 1:1 existing OMC question reference on an ExamSync slot. */
export function OmcReferenceModal({
  opened,
  onClose,
  omcBaseUrl,
  initialUrl,
  initialNote,
  hasExistingContent = false,
  isEditing = false,
  pending,
  error,
  onSubmit,
}: OmcReferenceModalProps) {
  const [urlInput, setUrlInput] = useState(initialUrl ?? '');
  const [noteInput, setNoteInput] = useState(initialNote ?? '');
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (!opened) return;
    setUrlInput(initialUrl ?? '');
    setNoteInput(initialNote ?? '');
    setValidationError('');
  }, [opened, initialUrl, initialNote]);

  const normalizedPreview = useMemo(() => {
    const trimmed = urlInput.trim();
    if (!trimmed) return null;
    try {
      const normalized = normalizeOmcQuestionReference(trimmed, omcBaseUrl);
      return normalized.url !== trimmed ? normalized : null;
    } catch {
      return null;
    }
  }, [urlInput, omcBaseUrl]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    try {
      const normalized = normalizeOmcQuestionReference(urlInput, omcBaseUrl);
      const note = normalizeOmcNote(noteInput);
      setValidationError('');
      onSubmit({ url: normalized.url, note });
    } catch (err) {
      setValidationError(err instanceof InvalidOmcReference || err instanceof Error ? err.message : 'Ungültige Eingabe.');
    }
  }

  const description = omcBaseUrl
    ? `Link zu einer Frage auf ${omcBaseUrl} (…/questions/1234, …/decks/56/questions/1234 oder direkt die Fragen-ID 1234). Deck-Pfade werden automatisch bereinigt.`
    : 'Link zu einer einzelnen OMC-Frage (z. B. https://…/questions/1234 oder https://…/decks/56/questions/1234). Deck-Pfade werden automatisch bereinigt.';

  return (
    <Modal
      opened={opened}
      onClose={() => { if (!pending) onClose(); }}
      title={isEditing ? 'OMC-Fragenlink bearbeiten' : 'Als 1:1-Altfrage markieren'}
      size="md"
    >
      <form onSubmit={handleSubmit}>
        <Stack gap="md">
          <p className="help-copy">
            Bitte nur markieren, wenn Fragentext und Antworten 1:1 identisch sind. Bei abgewandelten Altfragen bitte normal abtippen.
          </p>
          {hasExistingContent && !isEditing && (
            <Alert color="yellow" title="Vorhandene Inhalte bleiben erhalten">
              Diese Frage enthält bereits Eingaben oder Bilder. Als 1:1-Altfrage wird sie beim Export durch den OMC-Link ersetzt; bisherige Inhalte bleiben im Hintergrund gespeichert und erscheinen wieder, falls du die Markierung später aufhebst.
            </Alert>
          )}
          <TextInput
            label={omcBaseUrl ? 'OMC-Fragenlink oder ID' : 'OMC-Fragenlink'}
            description={description}
            placeholder={omcBaseUrl ? `${omcBaseUrl}/questions/1234 oder 1234` : 'https://…/questions/1234'}
            required
            disabled={pending}
            value={urlInput}
            onChange={event => {
              setUrlInput(event.currentTarget.value);
              if (validationError) setValidationError('');
            }}
          />
          {normalizedPreview && (
            <p className="omc-preview-hint" role="status">
              Wird gespeichert als: <strong>{normalizedPreview.url}</strong>
            </p>
          )}
          <TextInput
            label="Kurze Notiz / Stichwort (optional)"
            description="Hilft beim Wiedererkennen der Frage in ExamSync und auf der Export-Checkliste (max. 200 Zeichen)."
            placeholder="z. B. Beta-Blocker Kontraindikation"
            maxLength={200}
            disabled={pending}
            value={noteInput}
            onChange={event => {
              setNoteInput(event.currentTarget.value);
              if (validationError) setValidationError('');
            }}
          />
          {validationError && <Alert color="red" role="alert">{validationError}</Alert>}
          {error && <Alert color="red" role="alert">{error.message}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" disabled={pending} onClick={onClose}>Abbrechen</Button>
            <Button type="submit" loading={pending}>
              {isEditing ? 'Speichern' : 'Als 1:1-Altfrage speichern'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

interface ExistingOmcCardProps {
  existingOmc: ExistingOmcReference;
  hasPreservedContent: boolean;
  disabled: boolean;
  clearing: boolean;
  error: Error | null;
  onEdit: () => void;
  onClear: () => void;
}

/** Displays a slot flagged as a 1:1 existing OMC question and allows editing or un-flagging it. */
export function ExistingOmcCard({
  existingOmc,
  hasPreservedContent,
  disabled,
  clearing,
  error,
  onEdit,
  onClear,
}: ExistingOmcCardProps) {
  return (
    <section className="existing-omc-card" aria-label="1:1-Altfrage aus OMC">
      <div className="existing-omc-header">
        <BookmarkCheck size={18} aria-hidden="true" />
        <h3>1:1-Altfrage aus OMC</h3>
        <Badge color="grape" variant="light">OMC #{existingOmc.questionId}</Badge>
      </div>
      <a className="existing-omc-link" href={existingOmc.url} target="_blank" rel="noopener noreferrer">
        <span>{existingOmc.url}</span>
        <ExternalLink size={14} aria-hidden="true" />
      </a>
      {existingOmc.note && (
        <p className="existing-omc-note">
          <strong>Notiz:</strong> {existingOmc.note}
        </p>
      )}
      <p className="muted">
        Diese Frage wird nicht in die .omcarchive.json-Datei aufgenommen, sondern erscheint nach dem Export auf deiner Checkliste zum manuellen Hinzufügen in OMC.
      </p>
      {hasPreservedContent && (
        <p className="muted">
          Zuvor eingetragene Inhalte sind weiterhin gespeichert. Um sie wieder zu bearbeiten, hebe die Markierung auf.
        </p>
      )}
      {error && <Alert color="red" role="alert">{error.message}</Alert>}
      <Group gap="xs" wrap="wrap">
        <Button variant="light" size="sm" disabled={disabled || clearing} onClick={onEdit}>
          Link bearbeiten
        </Button>
        <Button
          variant="subtle"
          color="gray"
          size="sm"
          leftSection={<RotateCcw size={14} aria-hidden="true" />}
          disabled={disabled}
          loading={clearing}
          onClick={onClear}
        >
          Markierung aufheben
        </Button>
      </Group>
    </section>
  );
}
