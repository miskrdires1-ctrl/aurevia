export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'x-requested-with': 'aurevia-web' },
      body: '{}',
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export interface ApiOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Disable the automatic refresh + retry for 401 responses. */
  skipRefresh?: boolean;
  query?: Record<string, string | number | boolean | undefined | null>;
}

function buildQuery(query?: ApiOptions['query']): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { body, skipRefresh, query, headers, ...rest } = options;
  const url = `${API_URL}${path}${buildQuery(query)}`;

  const doFetch = () =>
    fetch(url, {
      ...rest,
      credentials: 'include',
      headers: {
        'x-requested-with': 'aurevia-web',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(headers as Record<string, string> | undefined),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let res = await doFetch();
  if (res.status === 401 && !skipRefresh && !path.startsWith('/auth/')) {
    const refreshed = await refreshSession();
    if (refreshed) res = await doFetch();
  }

  if (!res.ok) {
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      // non-JSON error body
    }
    const p = payload as { message?: string | string[]; error?: string } | null;
    const message = Array.isArray(p?.message) ? p!.message.join('. ') : p?.message || p?.error || res.statusText || 'Request failed';
    throw new ApiError(res.status, message, payload);
  }

  if (res.status === 204) return undefined as T;
  // Several endpoints answer 200 with an empty body (e.g. no open cashier shift).
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Fetch a binary, cookie-authenticated resource (e.g. a guest payment proof photo). */
export async function apiBlob(path: string): Promise<Blob> {
  const url = `${API_URL}${path}`;
  const doFetch = () => fetch(url, { credentials: 'include', headers: { 'x-requested-with': 'aurevia-web' } });
  let res = await doFetch();
  if (res.status === 401 && (await refreshSession())) res = await doFetch();
  if (!res.ok) throw new ApiError(res.status, res.statusText || 'Request failed');
  return res.blob();
}
