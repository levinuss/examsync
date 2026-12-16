import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox } from '@mantine/core';
import { Paperclip, Trash2 } from 'lucide-react';
import { api, readResponseError } from './api.js';
import { extractClipboardImages, MAX_CLIENT_IMAGE_BYTES, prepareImageForUpload } from './image-upload.js';
import type { ImageRecord } from '../storage/workbook.js';
export function PrivateImage({
  examId,
  token,
  image,
  onRemove,
  disabled,
}: {
  examId: string;
  token: string;
  image: Pick<ImageRecord, 'id'>;
  onRemove?: () => void;
  disabled?: boolean;
}) {
  const [url, setUrl] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    let disposed = false,
      objectUrl = '';
    const controller = new AbortController();
    void fetch(`/api/exams/${examId}/images/${image.id}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Bild konnte nicht geladen werden.');
        const blob = await response.blob();
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      });
    return () => {
      disposed = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [examId, token, image.id]);
  return (
    <figure className="question-image">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt="Bild zur Frage" />
        </a>
      ) : (
        <p>{error || 'Bild wird geladen …'}</p>
      )}
      {onRemove && (
        <Button
          variant="subtle"
          color="gray"
          disabled={disabled}
          aria-label="Bild entfernen"
          onClick={onRemove}
        >
          <Trash2 size={15} />
        </Button>
      )}
    </figure>
  );
}
export function QuestionImages({
  onUndo,
  examId,
  questionId,
  token,
  images,
  expectsImage,
  disabled,
  refresh,
  children,
  onPendingChange,
}: {
  examId: string;
  questionId: string;
  token: string;
  images: ImageRecord[];
  expectsImage: boolean;
  disabled: boolean;
  refresh: () => void;
  children: React.ReactNode;
  onUndo: (key: string) => void;
  onPendingChange: (delta: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function toggleExpectsImage(next: boolean) {
    if (disabled) {
      setError('Diese Markierung kann nur bei bestehender Verbindung geändert werden.');
      return;
    }
    setBusy(true);
    onPendingChange(1);
    setError('');
    try {
      await api(
        `/api/exams/${examId}/questions/${questionId}/expects-image`,
        token,
        { expectsImage: next },
        'Die Bild-Markierung konnte nicht gespeichert werden.',
      );
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Die Bild-Markierung konnte nicht gespeichert werden.');
    } finally {
      setBusy(false);
      onPendingChange(-1);
    }
  }
  async function upload(files: File[]) {
    if (disabled) {
      setError('Bilder können nur bei bestehender Verbindung hinzugefügt werden.');
      return;
    }
    setBusy(true);
    onPendingChange(1);
    setError('');
    try {
      for (const file of files) {
        const prepared = await prepareImageForUpload(file);
        if (prepared.size > MAX_CLIENT_IMAGE_BYTES)
          throw new Error('Ein Bild darf höchstens 20 MB groß sein.');
        const data = new FormData();
        data.append('image', prepared);
        const response = await fetch(`/api/exams/${examId}/questions/${questionId}/images`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: data,
        });
        if (!response.ok) throw await readResponseError(response, 'Bild konnte nicht hochgeladen werden.');
      }
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bild konnte nicht hochgeladen werden.');
      refresh();
    } finally {
      setBusy(false);
      onPendingChange(-1);
      if (input.current) input.current.value = '';
    }
  }
  async function remove(image: ImageRecord) {
    setBusy(true);
    onPendingChange(1);
    setError('');
    try {
      const response = await fetch(`/api/exams/${examId}/images/${image.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw await readResponseError(response, 'Bild konnte nicht entfernt werden.');
      const key = response.headers.get('X-Undo-Key');
      if (key) onUndo(key);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bild konnte nicht entfernt werden.');
    } finally {
      setBusy(false);
      onPendingChange(-1);
    }
  }
  return (
    <div
      onPasteCapture={(event) => {
        const files = extractClipboardImages(event.clipboardData);
        if (files.length) {
          event.preventDefault();
          if (busy) return;
          void upload(files);
        }
      }}
    >
      {children}
      {images.length > 0 && (
        <div className="question-images">
          {images.map((image) => (
            <PrivateImage
              key={image.id}
              examId={examId}
              token={token}
              image={image}
              disabled={disabled || busy}
              onRemove={() => {
                void remove(image);
              }}
            />
          ))}
        </div>
      )}
      <div className="image-upload">
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          aria-label="Bild auswählen"
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length) void upload(files);
          }}
        />
        <Button
          variant="subtle"
          color="gray"
          loading={busy}
          disabled={disabled || images.length >= 8}
          leftSection={<Paperclip size={15} />}
          onClick={() => input.current?.click()}
        >
          Bild hinzufügen
        </Button>
        <span className="muted">oder aus der Zwischenablage einfügen · bis 20 MB</span>
        <Checkbox
          className="expects-image-toggle"
          size="xs"
          label={images.length > 0 ? 'Bild vorhanden' : 'Frage enthält ein Bild (noch offen)'}
          checked={expectsImage || images.length > 0}
          disabled={disabled || busy || images.length > 0}
          onChange={(e) => {
            void toggleExpectsImage(e.currentTarget.checked);
          }}
        />
      </div>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
    </div>
  );
}
