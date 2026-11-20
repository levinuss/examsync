export interface Recent { name: string; editPath: string }
export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T ?? fallback; } catch { return fallback; }
}
export function saveLocal(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
export function recentExams(): Recent[] {
  const raw = readLocal<unknown>('examsync:recent', []);
  const clean = (Array.isArray(raw) ? raw : []).flatMap(item => {
    if (!item || typeof item.name !== 'string' || typeof item.editPath !== 'string' || !/^\/exam\/[a-f0-9-]{36}#[A-Za-z0-9_-]{43}$/.test(item.editPath)) return [];
    return [{name:item.name, editPath:item.editPath}];
  }).slice(0,10);
  // Store only the supported fields and reject malformed device-local shortcuts.
  if (JSON.stringify(raw) !== JSON.stringify(clean)) saveLocal('examsync:recent',clean);
  return clean;
}
export function remember(exam: Recent): boolean {
  return saveLocal('examsync:recent', [exam, ...recentExams().filter(e => e.editPath.split('#')[0] !== exam.editPath.split('#')[0])].slice(0, 10));
}
export function forgetRecent(editPath: string): Recent[] {
  const next = recentExams().filter(e => e.editPath !== editPath);
  saveLocal('examsync:recent', next);
  return next;
}
