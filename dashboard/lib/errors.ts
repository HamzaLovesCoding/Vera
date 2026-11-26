// Turns errors into calm, specific messages from lib/strings.ts.

import { ApiError, NetworkError } from "./api";
import { AuthError } from "./auth";
import { CryptoFormatError } from "./crypto";
import { S } from "./strings";

export function authErrorMessage(error: unknown): string {
  if (error instanceof AuthError) {
    switch (error.reason) {
      case "bad-credentials":
        return S.auth.errors.badCredentials;
      case "not-clinician":
        return S.auth.errors.notClinician;
      case "key-unlock-failed":
        return S.auth.errors.keyUnlockFailed;
      case "unsupported-params":
        return S.auth.errors.unsupportedParams;
      case "email-taken":
        return S.auth.errors.emailTaken;
      case "rate-limited":
        return S.common.rateLimited;
    }
  }
  if (error instanceof CryptoFormatError) return S.auth.errors.unsupportedParams;
  return commonErrorMessage(error);
}

export function commonErrorMessage(error: unknown): string {
  if (error instanceof NetworkError) return S.common.networkError;
  if (error instanceof ApiError) {
    if (error.status === 429) return S.common.rateLimited;
    if (error.status === 401) return S.common.sessionEnded;
    if (error.status === 403) return S.common.notAllowed;
  }
  if (error instanceof Error && /wasm|webassembly|sodium/i.test(error.message)) return S.auth.errors.cryptoUnavailable;
  return S.common.genericError;
}
