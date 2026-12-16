import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { ActionIcon, Alert, Button, Checkbox, Group, Progress, Textarea } from '@mantine/core';
import { Copy, Crop, ImagePlus, Pin, RotateCw, ScanText, Trash2, Undo2, X, ZoomIn, ZoomOut, Check, ArrowDownToLine } from 'lucide-react';
import { deleteReferenceImage, getReferenceImage, putReferenceImage, referenceImageKey, type ReferenceImageRecord } from './reference-image-store.js';
import { parseMcOcrText } from './ocr-parser.js';
import { prepareImageForOcr, recognizeGermanText, type CropRect, type OcrProgress } from './ocr.js';
import type { Version } from '../omc/archive.js';

export interface OcrInsertResult {
  tooMany?:boolean;
  insertedStem: boolean;
  insertedAnswers: number;
  skippedAnswers: number;
}

interface Props {
  examId: string;
  version: Version;
  questionNumber: number;
  canInsert: boolean;
  onInsertOcr: (payload: { stem?: string; answers?: string[] }) => OcrInsertResult | null;
  onKeysChanged: () => void;
  onClose: () => void;
}

export function ReferencePanel({ examId, version, questionNumber, canInsert, onInsertOcr, onKeysChanged, onClose }: Props) {
  const storageKey = referenceImageKey(examId, version, questionNumber);
  const [pinned, setPinned] = useState(false);
  const [record, setRecord] = useState<ReferenceImageRecord | null>(null);
  const [previousBlobs, setPreviousBlobs] = useState<Blob[]>([]);
  const [imageUrl, setImageUrl] = useState('');
  const [zoom, setZoom] = useState(1);
  const [cropping, setCropping] = useState(false);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [transformBusy, setTransformBusy] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [ocrText, setOcrText] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const job=useRef(0);
  useEffect(()=>{
    job.current++;
    setOcrText('');setOcrBusy(false);setOcrProgress(null);
    return ()=>{job.current++;};
  },[storageKey,record]);
  useEffect(() => {
    if (pinned && record) return;
    let cancelled = false;
    setError('');
    setFeedback('');
    setCrop(null);
    setCropping(false);
    setZoom(1);
    setPreviousBlobs([]);
    setOcrText('');
    setRecord(null);
    void getReferenceImage(storageKey).then(loaded => {
      if (!cancelled) setRecord(loaded);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, pinned]);

  useEffect(() => {
    if (!record) { setImageUrl(''); return; }
    const url = URL.createObjectURL(record.blob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [record]);

  async function storeFile(file: File) {
    if (!file.type.startsWith('image/')) {
      setError('Bitte eine Bilddatei (PNG, JPEG, WebP oder GIF) auswählen.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError('Die lokale Vorlage darf höchstens 20 MB groß sein.');
      return;
    }
    setError('');
    setFeedback('');
    setCrop(null);
    setCropping(false);
    setZoom(1);
    setPreviousBlobs([]);
    setOcrText('');
    const saved = await putReferenceImage(storageKey, file, file.name || 'Klausurbogen');
    setRecord(saved);
    onKeysChanged();
  }

  async function removeImage() {
    await deleteReferenceImage(record?.key ?? storageKey);
    setRecord(null);
    setPreviousBlobs([]);
    setCrop(null);
    setCropping(false);
    setOcrText('');
    setFeedback('');
    setError('');
    onKeysChanged();
  }

  async function rotateImage() {
    if (!record || transformBusy) return;
    setTransformBusy(true);
    setError('');
    setFeedback('');
    try {
      const rotated = await prepareImageForOcr(record.blob, 90, null);
      const saved = await putReferenceImage(record.key, rotated, record.name);
      setPreviousBlobs(prev => [...prev, record.blob]);
      setRecord(saved);
      setCrop(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das Bild konnte nicht gedreht werden.');
    } finally {
      setTransformBusy(false);
    }
  }

  async function applyCrop() {
    if (!record || !crop || crop.width < 0.02 || crop.height < 0.02 || transformBusy) return;
    setTransformBusy(true);
    setError('');
    setFeedback('');
    try {
      const cropped = await prepareImageForOcr(record.blob, 0, crop);
      const saved = await putReferenceImage(record.key, cropped, record.name);
      setPreviousBlobs(prev => [...prev, record.blob]);
      setRecord(saved);
      setCrop(null);
      setCropping(false);
      setZoom(1);
      setFeedback('Bildausschnitt zugeschnitten.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Der Bildausschnitt konnte nicht zugeschnitten werden.');
    } finally {
      setTransformBusy(false);
    }
  }

  async function undoTransform() {
    if (!record || previousBlobs.length === 0 || transformBusy) return;
    setTransformBusy(true);
    setError('');
    setFeedback('');
    try {
      const previous = previousBlobs[previousBlobs.length - 1]!;
      const saved = await putReferenceImage(record.key, previous, record.name);
      setPreviousBlobs(prev => prev.slice(0, -1));
      setRecord(saved);
      setCrop(null);
      setCropping(false);
      setZoom(1);
      setFeedback('Vorheriger Bildstand wiederhergestellt.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wiederherstellen fehlgeschlagen.');
    } finally {
      setTransformBusy(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDraggingFile(false);
    const file = Array.from(event.dataTransfer.files).find(f => f.type.startsWith('image/'));
    if (file) void storeFile(file);
  }

  function relativePoint(event: PointerEvent<HTMLDivElement>): { x: number; y: number } | null {
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  function startCrop(event: PointerEvent<HTMLDivElement>) {
    if (!cropping) return;
    const pt = relativePoint(event);
    if (!pt) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragStart(pt);
    setCrop({ x: pt.x, y: pt.y, width: 0, height: 0 });
  }

  function moveCrop(event: PointerEvent<HTMLDivElement>) {
    if (!cropping || !dragStart) return;
    const pt = relativePoint(event);
    if (!pt) return;
    setCrop({
      x: Math.min(dragStart.x, pt.x),
      y: Math.min(dragStart.y, pt.y),
      width: Math.abs(pt.x - dragStart.x),
      height: Math.abs(pt.y - dragStart.y),
    });
  }

  function endCrop() {
    if (!dragStart) return;
    setDragStart(null);
    if (crop && (crop.width < 0.02 || crop.height < 0.02)) {
      setCrop(null);
    }
  }

  async function runOcr() {
    if (!record || ocrBusy) return;
    const run=++job.current;
    setOcrBusy(true);
    setError('');
    setFeedback('');
    setOcrProgress({ status: 'Texterkennung wird gestartet …', progress: 0 });
    try {
      const text = await recognizeGermanText(record.blob, {
        crop: crop && crop.width >= 0.02 && crop.height >= 0.02 ? crop : null,
        onProgress: progress=>{if(run===job.current)setOcrProgress(progress);},
      });
      if(run!==job.current)return;
      setOcrText(text);
      if (!text) setFeedback('Kein Text erkannt. Tipp: Bild ggf. drehen oder auf die gewünschte Frage zuschneiden.');
    } catch (err) {
      if(run!==job.current)return;
      setError(err instanceof Error ? err.message : 'Texterkennung fehlgeschlagen.');
    } finally {
      if(run!==job.current)return;
      setOcrBusy(false);
      setOcrProgress(null);
    }
  }

  const parsed = useMemo(() => parseMcOcrText(ocrText), [ocrText]);

  async function copyOcr() {
    if (!ocrText.trim()) return;
    try {
      await navigator.clipboard.writeText(ocrText);
      setFeedback('Erkannter Text in die Zwischenablage kopiert.');
    } catch {
      setFeedback('Kopieren fehlgeschlagen – bitte Text direkt im Feld markieren.');
    }
  }

  function insertStemOnly() {
    const text = ocrText.trim();
    if (!text) return;
    const result = onInsertOcr({ stem: text });
    if (!result) {
      setFeedback('Öffne zuerst die Frage („Frage bearbeiten“), um Text einzufügen.');
      return;
    }
    setFeedback('Text in den Fragentext übernommen.');
  }

  function insertParsedAll() {
    if (!parsed.stem && parsed.answers.length === 0) return;
    const result = onInsertOcr({
      stem: parsed.stem || undefined,
      answers: parsed.answers.map(a => a.text),
    });
    if (!result) {
      setFeedback('Öffne zuerst die Frage („Frage bearbeiten“), um Text einzufügen.');
      return;
    }
    if(result.tooMany){setError('Bitte zuerst weitere Antwortfelder hinzufügen.');return;}
    const parts: string[] = [];
    if (result.insertedStem) parts.push('Fragentext');
    if (result.insertedAnswers > 0) parts.push(`${result.insertedAnswers} Antworten`);
    const skipped = result.skippedAnswers > 0 ? ` (${result.skippedAnswers} bereits ausgefüllte Antworten unverändert)` : '';
    setFeedback(parts.length ? `${parts.join(' und ')} übernommen${skipped}.` : `Keine leeren Felder zum Einfügen gefunden${skipped}.`);
  }

  const hasValidCrop = Boolean(crop && crop.width >= 0.02 && crop.height >= 0.02);

  return (
    <section
      className={`reference-panel ${draggingFile ? 'is-dragging' : ''}`}
      aria-label="Klausurbogen-Vorlage"
      onDragOver={e => { e.preventDefault(); setDraggingFile(true); }}
      onDragLeave={() => setDraggingFile(false)}
      onDrop={handleDrop}
      onPaste={e => {
        const file = Array.from(e.clipboardData.files).find(f => f.type.startsWith('image/'));
        if (file) { e.preventDefault(); void storeFile(file); }
      }}
    >
      <header className="reference-panel-header">
        <div>
          <h3>Klausurbogen-Vorlage</h3>
          <p className="reference-privacy">Foto/Scan zum Abtippen · nur lokal, kein Upload/Export</p>
        </div>
        <ActionIcon variant="subtle" color="gray" aria-label="Klausurbogen-Vorlage schließen" onClick={onClose}>
          <X size={16} />
        </ActionIcon>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="Foto des Klausurbogens auswählen"
        hidden
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) void storeFile(file);
          e.target.value = '';
        }}
      />

      {record?.temporary&&<Alert color="yellow">Dieses Foto ist nur bis zum Neuladen verfügbar. Lokaler Speicher ist nicht verfügbar oder voll.</Alert>}
      {!record ? (
        <div className="reference-empty">
          <ImagePlus size={26} strokeWidth={1.4} aria-hidden="true" />
          <p>Foto oder Screenshot deines Klausurbogens zum Abtippen hier ablegen, einfügen (Strg+V) oder auswählen.</p>
          <Button variant="light" size="xs" leftSection={<ImagePlus size={14} />} onClick={() => fileInputRef.current?.click()}>
            Bogenfoto wählen
          </Button>
        </div>
      ) : (
        <>
          <div className="reference-toolbar">
            <Group gap={4}>
              <ActionIcon variant="default" size="sm" aria-label="Verkleinern" disabled={zoom <= 0.5} onClick={() => setZoom(z => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
                <ZoomOut size={14} />
              </ActionIcon>
              <span className="reference-zoom-label">{Math.round(zoom * 100)}%</span>
              <ActionIcon variant="default" size="sm" aria-label="Vergrößern" disabled={zoom >= 3} onClick={() => setZoom(z => Math.min(3, +(z + 0.25).toFixed(2)))}>
                <ZoomIn size={14} />
              </ActionIcon>
              <ActionIcon variant="default" size="sm" aria-label="Um 90 Grad drehen" title="Um 90° drehen" disabled={transformBusy} onClick={() => { void rotateImage(); }}>
                <RotateCw size={14} />
              </ActionIcon>
              <ActionIcon
                variant={cropping ? 'filled' : 'default'}
                size="sm"
                aria-label="Bild zuschneiden"
                title="Bild zuschneiden"
                disabled={transformBusy}
                onClick={() => { setCropping(c => !c); if (cropping) setCrop(null); }}
              >
                <Crop size={14} />
              </ActionIcon>
              {previousBlobs.length > 0 && (
                <ActionIcon variant="default" size="sm" aria-label="Zuschnitt oder Drehung rückgängig" title="Rückgängig" disabled={transformBusy} onClick={() => { void undoTransform(); }}>
                  <Undo2 size={14} />
                </ActionIcon>
              )}
            </Group>
            <Group gap={4}>
              <Button variant="subtle" color="gray" size="compact-xs" onClick={() => fileInputRef.current?.click()}>
                Tauschen
              </Button>
              <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Vorlage entfernen" title="Lokal entfernen" onClick={() => { void removeImage(); }}>
                <Trash2 size={14} />
              </ActionIcon>
            </Group>
          </div>

          <div
            className={`reference-stage ${cropping ? 'is-cropping' : ''}`}
            onPointerDown={startCrop}
            onPointerMove={moveCrop}
            onPointerUp={endCrop}
          >
            <div className="reference-stage-inner" style={{ width: `${zoom * 100}%` }}>
              <img
                ref={imgRef}
                src={imageUrl}
                alt={`Klausurbogen-Vorlage: ${record.name}`}
                draggable={false}
              />
              {hasValidCrop && crop && (
                <div
                  className="reference-crop-box"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.width * 100}%`,
                    height: `${crop.height * 100}%`,
                  }}
                />
              )}
            </div>
          </div>

          {cropping && (
            <div className="reference-crop-actions">
              <p className="reference-hint">
                {hasValidCrop ? 'Ausschnitt gewählt:' : 'Ziehe ein Rechteck über den gewünschten Bereich.'}
              </p>
              <Group gap="xs">
                <Button size="compact-xs" variant="filled" loading={transformBusy} disabled={!hasValidCrop} leftSection={<Crop size={13} />} onClick={() => { void applyCrop(); }}>
                  Zuschneiden
                </Button>
                <Button size="compact-xs" variant="default" disabled={transformBusy} onClick={() => { setCrop(null); setCropping(false); }}>
                  Abbrechen
                </Button>
              </Group>
            </div>
          )}

          <div className="reference-options">
            <Checkbox
              size="xs"
              checked={pinned}
              onChange={e => setPinned(e.currentTarget.checked)}
              label={<span className="reference-pin-label"><Pin size={12} aria-hidden="true" /> Beim Fragenwechsel sichtbar lassen</span>}
            />
          </div>

          <div className="reference-ocr">
            <Group justify="space-between" align="center" gap="xs">
              <Button
                size="xs"
                variant="light"
                loading={ocrBusy}
                leftSection={<ScanText size={14} />}
                onClick={() => { void runOcr(); }}
              >
                {hasValidCrop ? 'Ausschnitt erkennen (OCR)' : 'Text erkennen (OCR)'}
              </Button>
              <span className="muted">Lokal im Browser (Deutsch)</span>
            </Group>

            {ocrBusy && ocrProgress && (
              <div className="reference-ocr-progress" role="status">
                <span>{ocrProgress.status} {ocrProgress.progress > 0 ? `${ocrProgress.progress} %` : ''}</span>
                <Progress value={ocrProgress.progress} size="xs" mt={4} animated />
              </div>
            )}

            {ocrText && (
              <div className="reference-ocr-result">
                <Textarea
                  label="Erkannter Text (bearbeitbar)"
                  autosize
                  minRows={3}
                  maxRows={10}
                  value={ocrText}
                  onChange={e => setOcrText(e.currentTarget.value)}
                />
                {parsed.warning&&<Alert color="yellow">{parsed.warning}</Alert>}
                {parsed.answers.length>=2&&<details><summary>Zuordnung ansehen</summary>{parsed.answers.map(a=><p key={a.letter}>{a.letter} · {a.text}</p>)}</details>}
                <Group gap="xs" mt="xs" wrap="wrap">
                  <Button size="compact-xs" variant="default" leftSection={<Copy size={13} />} onClick={() => { void copyOcr(); }}>
                    Kopieren
                  </Button>
                  <Button size="compact-xs" variant="light" leftSection={<ArrowDownToLine size={13} />} disabled={!canInsert} onClick={insertStemOnly}>
                    In Fragentext
                  </Button>
                  {parsed.answers.length >= 2 && (
                    <Button size="compact-xs" variant="filled" leftSection={<Check size={13} />} disabled={!canInsert} onClick={insertParsedAll}>
                      Frage & {parsed.answers.length} Antworten einfügen
                    </Button>
                  )}
                </Group>
              </div>
            )}
          </div>
        </>
      )}

      {feedback && <p className="reference-feedback" role="status">{feedback}</p>}
      {error && <Alert color="red" mt="xs" role="alert">{error}</Alert>}
    </section>
  );
}
