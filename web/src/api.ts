const BASE = '/api/v1';

export class ApiError extends Error {
  status: number;
  code: string;
  details: any;
  constructor(status: number, code: string, message: string, details?: any) {
    super(message);
    this.status = status; this.code = code; this.details = details;
  }
}

export const tokens = {
  get access() { return localStorage.getItem('pharmos.access'); },
  get refresh() { return localStorage.getItem('pharmos.refresh'); },
  set(access: string, refresh?: string) {
    localStorage.setItem('pharmos.access', access);
    if (refresh) localStorage.setItem('pharmos.refresh', refresh);
  },
  clear() { localStorage.removeItem('pharmos.access'); localStorage.removeItem('pharmos.refresh'); },
};

let refreshing: Promise<boolean> | null = null;

async function doRefresh(): Promise<boolean> {
  if (!tokens.refresh) return false;
  refreshing = refreshing ?? (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: tokens.refresh }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      tokens.set(data.accessToken, data.refreshToken);
      return true;
    } catch { return false; } finally { refreshing = null; }
  })();
  return refreshing;
}

async function request<T = any>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (init.body) headers['content-type'] = 'application/json';
  if (tokens.access) headers.authorization = `Bearer ${tokens.access}`;
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, headers });
  } catch (e) {
    throw new ApiError(0, 'NETWORK', 'No connection to the server');
  }
  if (res.status === 401 && retry && (await doRefresh())) return request<T>(path, init, false);
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  if (!res.ok) {
    const body = isJson ? await res.json().catch(() => ({})) : {};
    throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? `Request failed (${res.status})`, body?.error?.details);
  }
  return (isJson ? res.json() : res.text()) as Promise<T>;
}

export const api = {
  get: <T = any>(path: string) => request<T>(path),
  post: <T = any>(path: string, body?: any) => request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T = any>(path: string, body?: any) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  del: <T = any>(path: string) => request<T>(path, { method: 'DELETE' }),
  raw: request,
};

export async function downloadFile(path: string, filename: string) {
  const res = await fetch(BASE + path, { headers: tokens.access ? { authorization: `Bearer ${tokens.access}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD', 'Could not export this report');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
