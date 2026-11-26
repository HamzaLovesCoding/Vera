"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, isAbortError, SessionEndedError } from "@/lib/api";
import { commonErrorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { S } from "@/lib/strings";
import type { PatientLink } from "@/lib/types";
import { SyntheticBadge } from "./Badges";
import { Callout } from "./Callout";
import { PageHeading } from "./PageHeading";

export function PatientsList() {
  const [patients, setPatients] = useState<PatientLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .patients(controller.signal)
      .then((list) => {
        setPatients(list ?? []);
        setError(null);
      })
      .catch((e: unknown) => {
        if (isAbortError(e) || e instanceof SessionEndedError) return;
        setError(commonErrorMessage(e));
      });
    return () => controller.abort();
  }, [reload]);

  return (
    <div>
      <PageHeading>{S.patients.title}</PageHeading>
      <p className="page-intro">{S.patients.intro}</p>

      {error && (
        <div className="spaced">
          <Callout tone="amber" role="alert" title={S.patients.loadError}>
            <p>{error}</p>
            <p>
              <button type="button" className="button button--secondary button--small" onClick={() => setReload((n) => n + 1)}>
                {S.common.tryAgain}
              </button>
            </p>
          </Callout>
        </div>
      )}

      {!patients && !error && (
        <p role="status" className="muted">
          {S.patients.loading}
        </p>
      )}

      {patients && patients.length === 0 && (
        <Callout tone="info" title={S.patients.empty}>
          <p>{S.patients.emptyHint}</p>
          <p>
            <Link href="/requests">{S.patients.emptyAction}</Link>
          </p>
        </Callout>
      )}

      {patients && patients.length > 0 && (
        <ul className="item-list">
          {patients.map((p) => (
            <li className="item" key={p.patient_id}>
              <div className="item__main">
                <h2 className="item__title">
                  {p.display_name}
                  {p.is_synthetic && <SyntheticBadge />}
                </h2>
                <span className="muted">{S.patients.sharingSince(formatDate(p.linked_since))}</span>
              </div>
              <Link className="button" href={`/patients/${encodeURIComponent(p.patient_id)}`} aria-label={S.patients.openFor(p.display_name)}>
                {S.patients.open}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
