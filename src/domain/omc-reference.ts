export class InvalidOmcReference extends Error {}

export interface ExistingOmcReference {
  url: string;
  questionId: number;
  note: string | null;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const BARE_ID_PATTERN = /^#?([1-9]\d*)$/;
const QUESTION_PATH_PATTERN = /^\/questions\/([1-9]\d*)(?:\/edit)?$/i;
const DECK_QUESTION_PATH_PATTERN = /^\/decks\/[1-9]\d*\/questions\/([1-9]\d*)(?:\/edit)?$/i;
const DECK_ONLY_PATH_PATTERN = /^\/decks\/[1-9]\d*(?:\/.*)?$/i;

function isAllowedOrigin(url: URL): boolean {
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/** Parses and validates the optional OMC instance base URL from configuration. */
export function parseOmcBaseUrl(raw?: string | null): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  let url: URL;
  try {
    url = new URL(trimmed.replace(/\/+$/, ''));
  } catch {
    throw new InvalidOmcReference('OMC_BASE_URL must be a valid HTTPS origin (HTTP is allowed on loopback).');
  }
  if (!isAllowedOrigin(url) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new InvalidOmcReference('OMC_BASE_URL must be an HTTPS origin without path, query, hash, or credentials (HTTP is allowed on loopback).');
  }
  return url.origin;
}

/** Validates and canonicalizes an OMC question URL (or bare ID when configuredBaseUrl is set). */
export function normalizeOmcQuestionReference(
  rawUrl: string,
  configuredBaseUrl?: string | null,
): { url: string; questionId: number } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new InvalidOmcReference('Bitte einen Link zur OMC-Frage eingeben.');
  }

  const baseOrigin = parseOmcBaseUrl(configuredBaseUrl);
  const bareMatch = BARE_ID_PATTERN.exec(trimmed);
  if (bareMatch) {
    const questionId = Number(bareMatch[1]);
    if (!Number.isSafeInteger(questionId) || questionId <= 0) {
      throw new InvalidOmcReference('Die OMC-Fragen-ID ist ungültig.');
    }
    if (!baseOrigin) {
      throw new InvalidOmcReference('Bitte die vollständige OMC-URL eingeben (z. B. https://…/questions/1234).');
    }
    return { url: `${baseOrigin}/questions/${questionId}`, questionId };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidOmcReference('Bitte eine gültige OMC-URL eingeben (z. B. https://…/questions/1234).');
  }

  if (!isAllowedOrigin(parsed) || parsed.username || parsed.password) {
    throw new InvalidOmcReference('Bitte eine gültige HTTPS-URL zu einer OMC-Frage ohne Zugangsdaten eingeben.');
  }

  if (baseOrigin && parsed.origin !== baseOrigin) {
    throw new InvalidOmcReference(`Der Link gehört nicht zur konfigurierten OMC-Instanz (${baseOrigin}).`);
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');
  const match = QUESTION_PATH_PATTERN.exec(pathname) ?? DECK_QUESTION_PATH_PATTERN.exec(pathname);
  if (!match) {
    if (DECK_ONLY_PATH_PATTERN.test(pathname)) {
      throw new InvalidOmcReference('Bitte einen Link zu einer einzelnen OMC-Frage eingeben (…/questions/1234 oder …/decks/56/questions/1234), keinen reinen Deck-Link.');
    }
    throw new InvalidOmcReference('Ungültiger OMC-Fragenlink. Erwartet wird …/questions/1234 oder …/decks/56/questions/1234.');
  }

  const questionId = Number(match[1]);
  if (!Number.isSafeInteger(questionId) || questionId <= 0) {
    throw new InvalidOmcReference('Die OMC-Fragen-ID ist ungültig.');
  }

  return {
    url: `${parsed.origin}/questions/${questionId}`,
    questionId,
  };
}

/** Normalizes an optional short note attached to a 1:1 OMC question reference. */
export function normalizeOmcNote(raw?: string | null): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return null;
  if ([...trimmed].length > 200) {
    throw new InvalidOmcReference('Die Notiz darf höchstens 200 Zeichen enthalten.');
  }
  return trimmed;
}
