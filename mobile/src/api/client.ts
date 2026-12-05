import { router } from 'expo-router';

import { usePrefs } from '../store/prefs';
import { useSession } from '../store/session';

export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
  ) {
    super(detail);
  }
}

type Opts = { mock?: 'audio' | 'reflection'; mockVision?: boolean; auth?: boolean };

async function request<T>(method: string, path: string, body?: unknown, opts: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = useSession.getState().token;
  if (token && opts.auth !== false) headers.Authorization = `Bearer ${token}`;

  // Demo tools: ask the mock ML for a specific scenario. Ignored by real models.
  const prefs = usePrefs.getState();
  const scenario = opts.mock === 'audio' ? prefs.mockAudio : opts.mock === 'reflection' ? prefs.mockReflection : null;
  if (scenario) headers['X-Mock-Scenario'] = scenario;
  if (opts.mockVision && prefs.mockVision) headers['X-Mock-Vision'] = prefs.mockVision;

  let res: Response;
  try {
    res = await fetch(API_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (res.status === 401 && token) {
    // Token expired (they last 12 hours) or account deleted elsewhere: back to sign-in
    // rather than leaving a screen that looks like a network problem.
    await useSession.getState().signOut();
    router.replace('/welcome');
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = await res.json();
      if (typeof j.detail === 'string') detail = j.detail;
      // FastAPI validation errors are a list; show the first one's message.
      else if (Array.isArray(j.detail) && typeof j.detail[0]?.msg === 'string')
        detail = j.detail[0].msg.replace(/^Value error, /, '');
      else detail = JSON.stringify(j.detail);
    } catch {}
    throw new ApiError(res.status, detail);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(p: string, o?: Opts) => request<T>('GET', p, undefined, o),
  post: <T>(p: string, b?: unknown, o?: Opts) => request<T>('POST', p, b ?? {}, o),
  put: <T>(p: string, b: unknown) => request<T>('PUT', p, b),
  patch: <T>(p: string, b: unknown) => request<T>('PATCH', p, b),
  del: <T>(p: string) => request<T>('DELETE', p),
};
