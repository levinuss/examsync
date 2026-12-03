export async function readResponseError(response: Response, fallback = 'Die Anfrage ist fehlgeschlagen.'): Promise<Error & { status: number }> {
  let message = fallback;
  try {
    const data = (await response.json()) as { message?: unknown };
    if (typeof data?.message === 'string' && data.message.trim()) message = data.message;
  } catch {
    if (response.status === 413) message = 'Die Datei ist für den Server zu groß. Bitte ein kleineres Bild verwenden.';
  }
  return Object.assign(new Error(message), { status: response.status });
}

export async function parseJsonResponse<T>(response: Response, fallback = 'Die Anfrage ist fehlgeschlagen.'): Promise<T> {
  if (!response.ok) throw await readResponseError(response, fallback);
  try {
    return (await response.json()) as T;
  } catch {
    throw Object.assign(new Error(fallback), { status: response.status });
  }
}

export async function api<T>(path: string, token?: string, body?: unknown, fallback?: string, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'): Promise<T> {
  const response = await fetch(path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return parseJsonResponse<T>(response, fallback);
}
