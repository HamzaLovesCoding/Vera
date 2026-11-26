"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, isAbortError, SessionEndedError } from "@/lib/api";
import { commonErrorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { normalizeInviteCode } from "@/lib/invite";
import { S } from "@/lib/strings";
import type { AccessRequest } from "@/lib/types";
import { StatusBadge, SyntheticBadge } from "./Badges";
import { Callout } from "./Callout";
import { FingerprintCard } from "./FingerprintCard";
import { PageHeading } from "./PageHeading";

function sortRequests(list: AccessRequest[]): AccessRequest[] {
  return list.slice().sort((a, b) => {
    const ta = a.requested_at ?? "";
    const tb = b.requested_at ?? "";
    return ta < tb ? 1 : ta > tb ? -1 : 0;
  });
}

/** "Approved …", "Declined …" or "Sharing stopped …", matching the current status. */
function decisionLine(r: AccessRequest): string | null {
  if (r.status === "active" && r.approved_at) return S.requests.approvedOn(formatDate(r.approved_at));
  if (r.status === "denied" && r.denied_at) return S.requests.deniedOn(formatDate(r.denied_at));
  if (r.status === "revoked" && r.revoked_at) return S.requests.revokedOn(formatDate(r.revoked_at));
  return null;
}

function requestMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return S.requests.errors.conflict;
    if ([400, 404, 410, 422].includes(error.status)) return S.requests.errors.codeNotAccepted;
  }
  return commonErrorMessage(error);
}

export function AccessRequests() {
  const [code, setCode] = useState("");
  const [working, setWorking] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .accessRequests()
      .then((list) => {
        if (cancelled) return;
        setRequests(sortRequests(list ?? []));
        setListError(null);
      })
      .catch((e: unknown) => {
        if (cancelled || isAbortError(e) || e instanceof SessionEndedError) return;
        setListError(commonErrorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  function refreshList() {
    setLoadingList(true);
    setReload((n) => n + 1);
  }

  useEffect(() => {
    if (formError) document.getElementById("code-error")?.focus();
  }, [formError]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    setSent(false);
    const normalized = normalizeInviteCode(code);
    if (!normalized) {
      setFormError(S.requests.errors.codeFormat);
      return;
    }
    setFormError(null);
    setWorking(true);
    try {
      await api.requestAccess(normalized);
      setCode("");
      setSent(true);
      refreshList();
    } catch (e) {
      if (!(e instanceof SessionEndedError)) setFormError(requestMessage(e));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="stack">
      <div>
        <PageHeading>{S.requests.title}</PageHeading>
        <p className="page-intro">{S.requests.intro}</p>
      </div>

      <section className="card card--narrow" aria-labelledby="code-title">
        <h2 id="code-title" className="visually-hidden">
          {S.requests.codeLabel}
        </h2>
        <form className="form" onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="invite-code">{S.requests.codeLabel}</label>
            <p id="invite-code-hint" className="hint">
              {S.requests.codeHint}
            </p>
            <input
              id="invite-code"
              className="input input--code"
              name="invite-code"
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              maxLength={16}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-describedby={formError ? "invite-code-hint code-error" : "invite-code-hint"}
              aria-invalid={formError ? true : undefined}
            />
          </div>
          {formError && (
            <Callout tone="amber" role="alert" id="code-error" tabIndex={-1}>
              <p>{formError}</p>
            </Callout>
          )}
          {sent && (
            <Callout tone="calm" role="status">
              <p>{S.requests.sent}</p>
            </Callout>
          )}
          <div className="form-actions">
            <button type="submit" className="button" disabled={working}>
              {S.requests.submit}
            </button>
            <span role="status" className="muted">
              {working ? S.requests.working : ""}
            </span>
          </div>
        </form>
      </section>

      <FingerprintCard intro={S.requests.fingerprintReminder} />

      <section aria-labelledby="requests-title">
        <div className="section-header">
          <div>
            <h2 id="requests-title">{S.requests.listTitle}</h2>
            <p className="muted small">{S.requests.listIntro}</p>
          </div>
          <button
            type="button"
            className="button button--secondary button--small"
            onClick={refreshList}
            disabled={loadingList}
          >
            {loadingList ? S.common.refreshing : S.common.refresh}
          </button>
        </div>
        {listError && (
          <Callout tone="amber" role="alert" title={S.requests.listError}>
            <p>{listError}</p>
          </Callout>
        )}
        {requests && requests.length === 0 && <p>{S.requests.listEmpty}</p>}
        {requests && requests.length > 0 && (
          <ul className="item-list">
            {requests.map((r) => {
              const name = r.patient?.display_name || null;
              const patientId = r.patient?.patient_id;
              const dates = [
                r.requested_at ? S.requests.requestedOn(formatDate(r.requested_at)) : null,
                decisionLine(r),
              ].filter(Boolean);
              return (
                <li className="item" key={r.id}>
                  <div className="item__main">
                    <h3 className="item__title">
                      {name ?? <span className="muted">{S.requests.patientUnknown}</span>}
                      {r.patient?.is_synthetic && <SyntheticBadge />}
                    </h3>
                    {dates.length > 0 && <span className="muted small">{dates.join(" · ")}</span>}
                  </div>
                  <div className="item__actions">
                    <span className="visually-hidden">{S.requests.statusLabel}: </span>
                    <StatusBadge status={r.status} />
                    {r.status === "active" && patientId && (
                      <Link
                        className="button button--secondary button--small"
                        href={`/patients/${encodeURIComponent(patientId)}`}
                        aria-label={name ? S.requests.openFor(name) : undefined}
                      >
                        {S.requests.open}
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
