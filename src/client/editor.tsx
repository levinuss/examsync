import { useEffect, useId, useState, type CSSProperties } from 'react';
import { useEditor } from '@tiptap/react';
import { collaborativeExtensions } from '../editor/extensions.js';
import { RichTextEditor } from '@mantine/tiptap';
import { Alert, Button, Popover } from '@mantine/core';
import { Check, Cloud, CloudOff, CloudUpload, Users, ChevronDown, Type, Sparkles, X } from 'lucide-react';

import type { Session } from './use-collaboration.js';
import { fragmentName } from '../domain/exam.js';
import { findUnboldedSignalWords, type SignalWordMatch } from '../editor/signal-words.js';
import '@mantine/tiptap/styles.css';

const labels = {
  boldControlLabel: 'Fett',
  italicControlLabel: 'Kursiv',
  underlineControlLabel: 'Unterstrichen',
  bulletListControlLabel: 'Aufzählung',
  orderedListControlLabel: 'Nummerierte Liste',
  subscriptControlLabel: 'Tiefgestellt',
  superscriptControlLabel: 'Hochgestellt',
  linkControlLabel: 'Link einfügen',
  unlinkControlLabel: 'Link entfernen',
  undoControlLabel: 'Rückgängig',
  redoControlLabel: 'Wiederholen',
  linkEditorInputLabel: 'Link-Adresse',
  linkEditorInputPlaceholder: 'https://',
  linkEditorExternalLink: 'In neuem Tab öffnen',
  linkEditorInternalLink: 'Im selben Tab öffnen',
  linkEditorSave: 'Übernehmen',
};
export function TextField({
  session,
  entity,
  id,
  field,
  label,
  limit = 2000,
  description,
  placeholder,
  compact = false,
}: {
  session: Session;
  entity: 'question' | 'answer' | 'case';
  id: string;
  field: 'text' | 'hint' | 'comment';
  label: string;
  limit?: number;
  description?: string;
  placeholder?: string;
  compact?: boolean;
}) {
  const labelId = useId();
  const fieldName = fragmentName(entity, id, field);
  const [formatting, setFormatting] = useState(false);
  const [length, setLength] = useState(0);
  const checkSignalWords = entity === 'question' && field === 'text';
  const [signalMatches, setSignalMatches] = useState<SignalWordMatch[]>([]);
  const [dismissedKey, setDismissedKey] = useState('');
  const editor = useEditor(
    {
      extensions: collaborativeExtensions(session.doc, fieldName),
      editable: !session.frozen && !session.revoked,
      editorProps: {
        attributes: {
          'aria-labelledby': labelId,
          role: 'textbox',
          'aria-multiline': 'true',
          ...((entity === 'question' || entity === 'answer') && field === 'text'
            ? { 'data-primary-field': 'true' }
            : {}),
        },
        transformPastedHTML(html) {
          const parsed = new DOMParser().parseFromString(html, 'text/html');
          parsed.querySelectorAll('script,style,iframe,img,svg,object').forEach((n) => n.remove());
          parsed.querySelectorAll('*').forEach((el) => {
            for (const attr of [...el.attributes])
              if (!['href', 'title'].includes(attr.name)) el.removeAttribute(attr.name);
          });
          return parsed.body.innerHTML;
        },
      },
      onCreate({ editor }) {
        setLength([...editor.getHTML()].length);
        if (checkSignalWords) setSignalMatches(findUnboldedSignalWords(editor.state.doc));
      },
      onUpdate({ editor }) {
        setLength([...editor.getHTML()].length);
        if (checkSignalWords) setSignalMatches(findUnboldedSignalWords(editor.state.doc));
      },
      onFocus() {
        session.setActiveField(fieldName);
      },
      onBlur() {
        session.setActiveField(null);
      },
    },
    [session.doc, id, field],
  );
  useEffect(() => {
    editor?.setEditable(!session.frozen && !session.revoked);
  }, [editor, session.frozen, session.revoked]);
  useEffect(
    () => () => {
      if (editor?.isFocused) session.setActiveField(null);
    },
    [editor, session.provider],
  );
  const activePeers = session.fieldPeers[fieldName] ?? [];
  const signalKey = signalMatches.map((m) => `${m.from}:${m.to}:${m.text.toLowerCase()}`).join('|');
  const uniqueSignalWords = Array.from(new Set(signalMatches.map((m) => m.text.toLowerCase())));
  function highlightSignalWords() {
    if (!editor || !signalMatches.length) return;
    const bold = editor.schema.marks.bold;
    if (!bold) return;
    const tr = editor.state.tr;
    for (const match of signalMatches) tr.addMark(match.from, match.to, bold.create());
    editor.view.dispatch(tr);
    editor.commands.focus();
  }
  return (
    <div
      className={`text-field ${compact ? 'compact-field' : checkSignalWords ? 'stem-field' : ''} ${activePeers.length > 0 ? 'has-field-peers' : ''}`}
      style={
        activePeers.length > 0 ? ({ '--peer-color': activePeers[0]!.color } as CSSProperties) : undefined
      }
      data-formatting={formatting}
    >
      <div className="field-title-row">
        <div id={labelId} className="field-label">
          {label}
        </div>
        {activePeers.length > 0 && (
          <div
            className="field-peers"
            aria-label={`Weitere Personen in diesem Feld: ${activePeers.map((p) => p.name).join(', ')}`}
          >
            {activePeers.map((peer) => (
              <span key={peer.clientId} className="peer-badge" title={`${peer.name} bearbeitet dieses Feld`}>
                <span className="peer-swatch" style={{ backgroundColor: peer.color }} aria-hidden="true" />
                {peer.name}
              </span>
            ))}
          </div>
        )}
        {(compact || checkSignalWords) && (
          <button
            className="format-toggle"
            type="button"
            aria-label={`Formatierung für ${label}`}
            aria-expanded={formatting}
            onClick={() => setFormatting((v) => !v)}
          >
            <Type size={14} />
            <span>Formatieren</span>
          </button>
        )}
      </div>
      {description && <p className="field-description">{description}</p>}
      <RichTextEditor editor={editor} labels={labels}>
        {!session.frozen && !session.revoked && (
          <RichTextEditor.Toolbar>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Bold />
              <RichTextEditor.Italic />
              <RichTextEditor.Underline />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.BulletList />
              <RichTextEditor.OrderedList />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Subscript />
              <RichTextEditor.Superscript />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Link />
              <RichTextEditor.Unlink />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Undo />
              <RichTextEditor.Redo />
            </RichTextEditor.ControlsGroup>
          </RichTextEditor.Toolbar>
        )}
        <RichTextEditor.Content data-placeholder={placeholder ?? 'Text ergänzen …'} />
      </RichTextEditor>
      {checkSignalWords &&
        !session.frozen &&
        !session.revoked &&
        signalMatches.length > 0 &&
        dismissedKey !== signalKey && (
          <div className="signal-word-hint" role="status">
            <Sparkles size={14} aria-hidden="true" />
            <span>
              {uniqueSignalWords.length === 1
                ? `Signalwort „${uniqueSignalWords[0]}“ gefunden`
                : `Signalwörter ${uniqueSignalWords.map((w) => `„${w}“`).join(', ')} gefunden`}
            </span>
            <Button variant="light" size="compact-xs" onClick={highlightSignalWords}>
              Fett hervorheben
            </Button>
            <button
              type="button"
              className="signal-word-dismiss"
              aria-label="Hinweis ausblenden"
              onClick={() => setDismissedKey(signalKey)}
            >
              <X size={13} />
            </button>
          </div>
        )}
      {length > limit && (
        <Alert color="yellow" mt="xs">
          Der formatierte Text hat {length} Zeichen. Für den OMC-Export sind höchstens {limit} erlaubt. Dein
          Text bleibt gespeichert.
        </Alert>
      )}
    </div>
  );
}
export function SaveStatus({ session, positionKey }: { session: Session | null; positionKey?: string }) {
  const [clearError, setClearError] = useState('');
  if (!session)
    return (
      <p className="connection-loading" role="status">
        Verbindung wird hergestellt …
      </p>
    );
  const saved = session.status === 'Gespeichert';
  const pending = session.status === 'Änderungen ausstehend';
  const StatusIcon = saved ? Check : pending ? CloudUpload : session.online ? Cloud : CloudOff;
  const herePeers = positionKey ? (session.positionPeers[positionKey] ?? []) : [];
  const presence = (
    <span className="presence">
      <Users size={14} />
      {session.people === 1 ? 'Nur du verbunden' : `${session.people} Personen in dieser Klausur`}
      {session.selfPeer && (
        <span className="peer-badge peer-self" title={`Deine Farbe: ${session.selfPeer.name}`}>
          <span
            className="peer-swatch"
            style={{ backgroundColor: session.selfPeer.color }}
            aria-hidden="true"
          />
          Du ({session.selfPeer.name})
        </span>
      )}
      {herePeers.length > 0 && (
        <span className="presence-here">
          {' '}
          ·{' '}
          {herePeers.map((peer) => (
            <span key={peer.clientId} className="peer-badge">
              <span className="peer-swatch" style={{ backgroundColor: peer.color }} aria-hidden="true" />
              {peer.name}
            </span>
          ))}{' '}
          an dieser Frage
        </span>
      )}
    </span>
  );
  const solo = session.people === 1 && !herePeers.length;
  return (
    <>
      <Popover width={300} position="bottom-end" withArrow trapFocus returnFocus>
        <Popover.Target>
          <button
            className={`save-indicator ${saved ? 'is-saved' : pending ? 'is-pending' : ''}`}
            type="button"
            title={session.status}
          >
            <span role="status">
              <StatusIcon size={16} aria-hidden="true" />
              <span className="save-label">{session.status}</span>
            </span>
            <ChevronDown size={12} />
          </button>
        </Popover.Target>
        <Popover.Dropdown>
          <strong tabIndex={-1} data-autofocus>
            {saved ? 'Automatisch gespeichert' : session.status}
          </strong>
          {solo && <div>{presence}</div>}
          <p className="help-copy">
            „Gespeichert“ bedeutet, dass der Server deine Änderungen bestätigt hat. Bei einer Unterbrechung
            bleiben Entwürfe nach Möglichkeit auf diesem Gerät erhalten.
          </p>
          <Button
            variant="subtle"
            color="gray"
            size="sm"
            onClick={() => {
              void session.clearLocal().catch((e) => setClearError(e.message));
            }}
          >
            Lokale Entwürfe löschen
          </Button>
          <p className="muted">
            Lokale Entwürfe helfen beim Wiederherstellen nach einer Unterbrechung. Lösche sie erst, wenn alles
            gespeichert ist.
          </p>
          {clearError && <p role="alert">{clearError}</p>}
        </Popover.Dropdown>
      </Popover>
      {!solo && presence}
      {session.warning && (
        <Alert color="yellow" mt="sm">
          {session.warning}
        </Alert>
      )}
      {(session.revoked || !session.online || session.status === 'Speichern fehlgeschlagen') && (
        <div className="connection-note">
          <p>
            Texte kannst du bei einer kurzen Unterbrechung weiter ergänzen. Neue Fragen und Antwortänderungen
            brauchen eine Verbindung.
          </p>
        </div>
      )}
    </>
  );
}
