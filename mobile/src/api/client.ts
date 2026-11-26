/**
 * Thin, typed client for the Vera backend (docs/ARCHITECTURE.md, "API"). Every route is under
 * /api/v1 and uses a bearer token. Errors come back as {"detail": "..."}.
 */
import { buildMultipart, type MultipartPart } from './multipart';
import type {
  AccessRequest,
  ActiveClinician,
  AnalyzeResponse,
  AuditEntry,
  AuthParams,
  AuthResponse,
  CheckIn,
  CheckInBody,
  DateRange,
  HealthDay,
  Insights,
  Invite,
  JournalExtraction,
  JournalItem,
  KeyGrant,
  LoginResponse,
  MlScenarios,
  PatientSettings,
  Recipient,
  Reflection,
  ReflectionBody,
  RegisterBody,
  TextContactResponse,
  TrustedContact,
  User,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, detail: string) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

/** Thrown when the server can't be reached at all (offline, wrong URL, CORS, timeout). */
export class NetworkError extends Error {}

type Query = Record<string, string | number | undefined | null>;

type RequestOptions = {
  json?: unknown;
  query?: Query;
  multipart?: MultipartPart[];
  auth?: boolean;
  timeoutMs?: number;
};

export type MediaFile = { data: Uint8Array; filename: string; contentType: string };

export type ApiOptions = {
  baseUrl: string;
  getToken: () => string | null;
  /** Called on 401 for authenticated requests (token expired or account gone). */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
};

function detailFrom(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: string; loc?: unknown[] };
    const where = Array.isArray(first.loc) ? first.loc.filter((p) => p !== 'body').join('.') : '';
    return [where, first.msg].filter(Boolean).join(': ');
  }
  return '';
}

function buildQuery(query?: Query): string {
  if (!query) return '';
  const pairs = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return pairs.length ? `?${pairs.join('&')}` : '';
}

export function createApi(options: ApiOptions) {
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const auth = opts.auth ?? true;
    if (auth) {
      const token = options.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    let body: string | Uint8Array | undefined;
    if (opts.multipart) {
      const mp = buildMultipart(opts.multipart);
      headers['Content-Type'] = mp.contentType;
      body = mp.body;
    } else if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), opts.timeoutMs ?? 30000) : null;
    let res: Response;
    try {
      res = await doFetch(`${options.baseUrl}${path}${buildQuery(opts.query)}`, {
        method,
        headers,
        // A Uint8Array body is sent byte for byte by both React Native and browsers.
        body: body as BodyInit | undefined,
        signal: controller?.signal,
      });
    } catch (err) {
      throw new NetworkError(err instanceof Error ? err.message : 'Network request failed');
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let parsed: unknown = undefined;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }
    if (!res.ok) {
      if (res.status === 401 && auth) options.onUnauthorized?.();
      throw new ApiError(res.status, detailFrom(parsed) || res.statusText || '');
    }
    return parsed as T;
  }

  const filePart = (name: string, f: MediaFile): MultipartPart => ({
    name,
    filename: f.filename,
    contentType: f.contentType,
    data: f.data,
  });

  return {
    request,

    auth: {
      params: (email: string) => request<AuthParams>('GET', '/auth/params', { query: { email }, auth: false }),
      register: (body: RegisterBody) => request<AuthResponse>('POST', '/auth/register', { json: body, auth: false }),
      login: (email: string, passwordAuthKey: string) =>
        request<LoginResponse>('POST', '/auth/login', {
          json: { email, password_auth_key: passwordAuthKey },
          auth: false,
        }),
    },

    me: {
      get: () => request<User>('GET', '/me'),
      updateSettings: (patch: Partial<Omit<PatientSettings, 'current_key_version'>>) =>
        request<PatientSettings | User>('PATCH', '/me/settings', { json: patch }),
      deleteAccount: () => request<void>('DELETE', '/me'),
    },

    keys: {
      mine: () => request<KeyGrant[]>('GET', '/keys/journal'),
      createVersion: (keyVersion: number, grants: { recipient_user_id: string; sealed_key: string }[]) =>
        request<unknown>('POST', '/keys/journal', { json: { key_version: keyVersion, grants } }),
      recipients: () => request<Recipient[]>('GET', '/keys/recipients'),
    },

    checkins: {
      analyze: (audio: MediaFile, image: MediaFile | null, mockScenario?: string | null) => {
        const parts: MultipartPart[] = [filePart('audio', audio)];
        if (image) parts.push(filePart('image', image));
        if (mockScenario) parts.push({ name: 'mock_scenario', value: mockScenario });
        return request<AnalyzeResponse>('POST', '/checkins/analyze', { multipart: parts, timeoutMs: 60000 });
      },
      create: (body: CheckInBody) => request<CheckIn>('POST', '/checkins', { json: body }),
      update: (id: string, patch: Partial<Pick<CheckInBody, 'distress_after' | 'grounding_completed'>>) =>
        request<CheckIn>('PATCH', `/checkins/${encodeURIComponent(id)}`, { json: patch }),
      list: (range: DateRange = {}) => request<CheckIn[]>('GET', '/checkins', { query: range }),
    },

    reflections: {
      transcribe: (audio: MediaFile, mockScenario?: string | null) => {
        const parts: MultipartPart[] = [filePart('audio', audio)];
        if (mockScenario) parts.push({ name: 'mock_scenario', value: mockScenario });
        return request<{ text: string }>('POST', '/reflections/transcribe', { multipart: parts, timeoutMs: 60000 });
      },
      extract: (text: string, mockScenario?: string | null) =>
        request<JournalExtraction>('POST', '/reflections/extract', {
          json: mockScenario ? { text, mock_scenario: mockScenario } : { text },
        }),
      create: (body: ReflectionBody) => request<Reflection>('POST', '/reflections', { json: body }),
      update: (id: string, patch: Partial<ReflectionBody>) =>
        request<Reflection>('PATCH', `/reflections/${encodeURIComponent(id)}`, { json: patch }),
      remove: (id: string) => request<void>('DELETE', `/reflections/${encodeURIComponent(id)}`),
      list: (range: DateRange = {}) => request<Reflection[]>('GET', '/reflections', { query: range }),
    },

    journal: (range: DateRange = {}) => request<JournalItem[]>('GET', '/journal', { query: range }),

    safety: {
      getContact: () => request<TrustedContact>('GET', '/safety/contact'),
      putContact: (contact: TrustedContact) => request<TrustedContact>('PUT', '/safety/contact', { json: contact }),
      textContact: (coords: { lat: number | null; lon: number | null; accuracy_m: number | null }) =>
        request<TextContactResponse>('POST', '/safety/text-contact', { json: coords }),
    },

    sharing: {
      createInvite: () => request<Invite>('POST', '/sharing/invites'),
      requests: () => request<AccessRequest[]>('GET', '/sharing/requests'),
      approve: (id: string, grants: KeyGrant[]) =>
        request<unknown>('POST', `/sharing/requests/${encodeURIComponent(id)}/approve`, { json: { grants } }),
      deny: (id: string) => request<void>('POST', `/sharing/requests/${encodeURIComponent(id)}/deny`),
      clinicians: () => request<ActiveClinician[]>('GET', '/sharing/clinicians'),
      revoke: (clinicianUserId: string) =>
        request<void>('DELETE', `/sharing/clinicians/${encodeURIComponent(clinicianUserId)}`),
      auditLog: () => request<AuditEntry[]>('GET', '/sharing/audit-log'),
    },

    health: {
      upload: (days: HealthDay[]) => request<unknown>('POST', '/health/daily', { json: { days } }),
      list: (range: DateRange = {}) => request<HealthDay[]>('GET', '/health/daily', { query: range }),
      deleteAll: () => request<void>('DELETE', '/health/daily'),
    },

    insights: () => request<Insights>('GET', '/insights'),

    /** Demo only: the mock scenario names the backend accepts (GET /ml/scenarios). */
    mlScenarios: () => request<MlScenarios>('GET', '/ml/scenarios'),
  };
}

export type Api = ReturnType<typeof createApi>;
