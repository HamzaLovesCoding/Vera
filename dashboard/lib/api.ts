// A small typed client for the Vera backend (routes from docs/ARCHITECTURE.md).
//
// Safety rules built in here, so every page gets them:
//  - 403 on a patient's route: that patient's keys are wiped from memory and every open view
//    is told to drop that patient's data, BEFORE the error reaches the page. A 403 that isn't
//    tied to one patient wipes every patient's keys.
//  - 401 on an authenticated route: the session ends (private key wiped).
//  - Responses are never stored in the browser's HTTP cache (cache: "no-store").

import { API_PREFIX, API_URL } from "./config";
import { session as defaultSession, type SessionStore } from "./session";
import type {
  AccessRequest,
  AuthParams,
  InsightsResponse,
  KeyGrant,
  LoginResponse,
  PatientLink,
  Reflection,
  RegisterBody,
  Summary,
  TokenResponse,
  User,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(`Request failed (${status}): ${detail}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** 403: the clinician may not see this (for patient routes: the patient stopped sharing). */
export class AccessEndedError extends ApiError {
  readonly patientId: string | null;

  constructor(detail: string, patientId: string | null) {
    super(403, detail);
    this.name = "AccessEndedError";
    this.patientId = patientId;
  }
}

/** 401 on an authenticated route: the session is over. */
export class SessionEndedError extends ApiError {
  constructor(detail: string) {
    super(401, detail);
    this.name = "SessionEndedError";
  }
}

/** The server couldn't be reached at all. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetworkError";
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === "AbortError" : (error as { name?: string })?.name === "AbortError";
}

export interface ApiClientOptions {
  baseUrl?: string;
  session?: SessionStore;
  fetchImpl?: typeof fetch;
}

interface RequestOptions {
  body?: unknown;
  auth?: boolean;
  /** Set for routes about one patient, so a 403 wipes exactly that patient. */
  patientId?: string;
  signal?: AbortSignal;
}

async function readDetail(res: Response): Promise<string> {
  try {
    const data: unknown = await res.json();
    const detail = (data as { detail?: unknown })?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((item) => (typeof item === "object" && item && "msg" in item ? String((item as { msg: unknown }).msg) : String(item)))
        .join("; ");
    }
    return res.statusText || "error";
  } catch {
    return res.statusText || "error";
  }
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? API_URL).replace(/\/+$/, "");
  const store = options.session ?? defaultSession;
  const doFetch: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const { body, auth = true, patientId, signal } = opts;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth) {
      const token = store.token;
      if (!token) throw new SessionEndedError("not signed in");
      headers.Authorization = `Bearer ${token}`;
    }

    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${API_PREFIX}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal,
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new NetworkError(error instanceof Error ? error.message : "network error");
    }

    if (res.status === 403) {
      // Wipe first, then report: revocation must take effect on this very response.
      if (patientId) store.wipePatient(patientId, "revoked");
      else store.wipeAllPatients("revoked");
      throw new AccessEndedError(await readDetail(res), patientId ?? null);
    }
    if (res.status === 401 && auth) {
      store.signOut("expired");
      throw new SessionEndedError(await readDetail(res));
    }
    if (!res.ok) throw new ApiError(res.status, await readDetail(res));
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  const enc = encodeURIComponent;

  return {
    // --- auth (no token) ---
    authParams: (email: string) => request<AuthParams>("GET", `/auth/params?email=${enc(email)}`, { auth: false }),
    register: (body: RegisterBody) => request<TokenResponse>("POST", "/auth/register", { body, auth: false }),
    login: (email: string, passwordAuthKey: string) =>
      request<LoginResponse>("POST", "/auth/login", {
        body: { email, password_auth_key: passwordAuthKey },
        auth: false,
      }),
    me: () => request<User>("GET", "/me"),

    // --- clinician: access requests and patient list ---
    requestAccess: (code: string) => request<{ id: string; status: string }>("POST", "/clinician/access-requests", { body: { code } }),
    // Not audit-logged (it shows only link statuses), so the open patient view polls it.
    accessRequests: (signal?: AbortSignal) => request<AccessRequest[]>("GET", "/clinician/access-requests", { signal }),
    // The backend writes a "name in patient list" audit entry per patient on each call.
    patients: (signal?: AbortSignal) => request<PatientLink[]>("GET", "/clinician/patients", { signal }),

    // --- clinician: one patient (each call re-checks the link and is audit-logged) ---
    summary: (patientId: string, days: number, signal?: AbortSignal) =>
      request<Summary>("GET", `/clinician/patients/${enc(patientId)}/summary?days=${days}`, { patientId, signal }),
    insights: (patientId: string, signal?: AbortSignal) =>
      request<InsightsResponse>("GET", `/clinician/patients/${enc(patientId)}/insights`, { patientId, signal }),
    /** `from` is a calendar day (YYYY-MM-DD), so only the days on screen are downloaded. */
    reflections: (patientId: string, opts: { from?: string; signal?: AbortSignal } = {}) =>
      request<Reflection[]>(
        "GET",
        `/clinician/patients/${enc(patientId)}/reflections${opts.from ? `?from=${enc(opts.from)}` : ""}`,
        { patientId, signal: opts.signal },
      ),
    patientKeys: (patientId: string, signal?: AbortSignal) =>
      request<KeyGrant[]>("GET", `/clinician/patients/${enc(patientId)}/keys`, { patientId, signal }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** The client the pages use. */
export const api = createApiClient();
