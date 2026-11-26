"use client";

// One patient's overview. Data lives only in this component's state while the view is open:
// nothing is cached across navigations, keys are wiped when the view closes, and any 403
// (or the access re-check finding no active link) clears everything and shows the
// "stopped sharing" screen.

import Link from "next/link";
import { useEffect, useReducer, useState } from "react";
import { AccessEndedError, api, ApiError, isAbortError, NetworkError, SessionEndedError } from "@/lib/api";
import { ACCESS_RECHECK_MS, DEFAULT_RANGE_DAYS, RANGE_OPTIONS } from "@/lib/config";
import { formatTime } from "@/lib/format";
import { decryptReflections, loadJournalKeys } from "@/lib/journal";
import {
  initialPatientViewState,
  noActiveLink,
  onOrAfterDay,
  patientViewReducer,
  windowStart,
  type PatientViewData,
} from "@/lib/patientView";
import { session } from "@/lib/session";
import { S } from "@/lib/strings";
import { fillEpisodeDays } from "@/lib/summary";
import { SyntheticBadge } from "./Badges";
import { Callout } from "./Callout";
import { DistressChart } from "./charts/DistressChart";
import { EpisodesChart } from "./charts/EpisodesChart";
import { HealthOverlay } from "./charts/HealthOverlay";
import { ThemesChart } from "./charts/ThemesChart";
import { TriggersChart } from "./charts/TriggersChart";
import { FlagsPanel } from "./FlagsPanel";
import { KpiRow } from "./KpiRow";
import { PageHeading } from "./PageHeading";
import { PatientBanners } from "./PatientBanners";
import { ReflectionsList } from "./ReflectionsList";

function RangePicker({ value, onChange, disabled }: { value: number; onChange: (days: number) => void; disabled: boolean }) {
  return (
    <fieldset className="range-picker" disabled={disabled}>
      <legend>{S.patient.rangeLabel}</legend>
      <div className="range-picker__options">
        {RANGE_OPTIONS.map((days) => (
          <label className="range-picker__option" key={days}>
            <input type="radio" name="range" value={days} checked={value === days} onChange={() => onChange(days)} />
            <span>{S.patient.rangeOption(days)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The summary says there is no such patient (404), or the id in the address isn't one (422). */
function noSuchPatient(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 422);
}

/** Errors after which there is no point asking for more of this patient's data. */
function stopsLoading(error: unknown): boolean {
  return error instanceof AccessEndedError || error instanceof SessionEndedError || isAbortError(error) || noSuchPatient(error);
}

const SECTIONS = [
  { id: "flags", label: S.patient.sections.flags },
  { id: "episodes", label: S.patient.sections.episodes },
  { id: "distress", label: S.patient.sections.distress },
  { id: "triggers", label: S.patient.sections.triggers },
  { id: "themes", label: S.patient.sections.themes },
  { id: "health", label: S.patient.sections.health },
  { id: "reflections", label: S.patient.sections.reflections },
];

export function PatientView({ patientId }: { patientId: string }) {
  const [state, dispatch] = useReducer(patientViewReducer, initialPatientViewState);
  const [days, setDays] = useState<number>(DEFAULT_RANGE_DAYS);
  const [reloadToken, setReloadToken] = useState(0);

  // Load everything this view shows. Every request re-checks access on the server.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const epoch = session.patientEpoch(patientId);
    dispatch({ type: "load-start" });

    (async () => {
      const summaryP = api.summary(patientId, days, signal);
      // Reflections are asked for once the summary says where its window starts, so only the
      // days on screen are downloaded (and the patient's audit log counts only those).
      let fromDay = windowStart(null, days);
      let timeZone: string | undefined;
      const reflectionsP = summaryP.then(
        (summary) => {
          fromDay = windowStart(summary, days);
          timeZone = summary?.timezone;
          return api.reflections(patientId, { from: fromDay, signal });
        },
        (error: unknown) => {
          if (stopsLoading(error)) throw error;
          return api.reflections(patientId, { from: fromDay, signal });
        },
      );
      const [summaryR, insightsR, keysR, reflectionsR] = await Promise.allSettled([
        summaryP,
        api.insights(patientId, signal),
        loadJournalKeys(api, session, patientId, epoch, signal),
        reflectionsP,
      ]);
      if (signal.aborted) return;
      const failures = [summaryR, insightsR, keysR, reflectionsR]
        .filter((r): r is PromiseRejectedResult => r.status === "rejected")
        .map((r) => r.reason as unknown);

      // The API client has already wiped this patient's keys on a 403.
      if (failures.some((e) => e instanceof AccessEndedError)) return dispatch({ type: "revoked" });
      if (failures.some((e) => e instanceof SessionEndedError)) return; // RequireAuth sends them to sign in
      if (failures.some(isAbortError)) return;
      if (summaryR.status === "rejected" && noSuchPatient(summaryR.reason)) {
        session.wipePatient(patientId, "left-view");
        return dispatch({ type: "gone" });
      }
      if (failures.length === 4) {
        return dispatch({ type: "error", reason: failures.some((e) => e instanceof NetworkError) ? "network" : "generic" });
      }

      let reflections = null;
      if (reflectionsR.status === "fulfilled") {
        const newestFirst = onOrAfterDay(reflectionsR.value ?? [], fromDay, timeZone).sort((a, b) =>
          a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : 0,
        );
        reflections = await decryptReflections(session, patientId, newestFirst);
      }
      // If the patient was wiped while we were decrypting, show nothing.
      if (signal.aborted || session.patientEpoch(patientId) !== epoch) return;

      const data: PatientViewData = {
        summary: summaryR.status === "fulfilled" ? summaryR.value : null,
        summaryError: summaryR.status === "rejected",
        insights: insightsR.status === "fulfilled" ? insightsR.value : null,
        insightsError: insightsR.status === "rejected",
        reflections,
        reflectionsError: reflectionsR.status === "rejected",
        keyVersions: keysR.status === "fulfilled" ? keysR.value.versions : [],
        keysFailed: keysR.status === "fulfilled" ? keysR.value.failed : [],
        keysError: keysR.status === "rejected",
      };
      dispatch({ type: "load-done", data, loadedAt: Date.now() });
    })();

    return () => controller.abort();
  }, [patientId, days, reloadToken]);

  // Leaving the view wipes this patient's journal keys from memory.
  useEffect(() => () => session.wipePatient(patientId, "left-view"), [patientId]);

  // A wipe triggered anywhere (another request's 403, the access re-check) clears this view.
  useEffect(
    () =>
      session.subscribe((event) => {
        if (
          (event.type === "patient-wiped" && event.patientId === patientId && event.reason === "revoked") ||
          (event.type === "all-patients-wiped" && event.reason === "revoked")
        ) {
          dispatch({ type: "revoked" });
        }
      }),
    [patientId],
  );

  // While the view is open and visible, re-check now and then that the patient still shares,
  // so a revoke clears the screen even if the clinician doesn't click anything. It reads the
  // clinician's own access requests: no patient data, and nothing added to the patient's
  // audit log. (The patient list would log a view of every patient's name each time.)
  const ready = state.status === "ready";
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    let running = false;
    async function recheck() {
      if (running || document.visibilityState !== "visible") return;
      running = true;
      try {
        const requests = await api.accessRequests(controller.signal);
        if (!controller.signal.aborted && noActiveLink(requests, patientId)) session.wipePatient(patientId, "revoked");
      } catch {
        // A 403 has already wiped everything and a 401 signed out; otherwise try again next time.
      } finally {
        running = false;
      }
    }
    const timer = window.setInterval(recheck, ACCESS_RECHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void recheck();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, patientId]);

  if (state.status === "revoked" || state.status === "gone") {
    const revoked = state.status === "revoked";
    return (
      <div>
        <PatientBanners isSynthetic={false} />
        <section className="card card--narrow" aria-labelledby="ended-title">
          <PageHeading key="ended" id="ended-title">
            {revoked ? S.revoked.title : S.revoked.goneTitle}
          </PageHeading>
          <p>{revoked ? S.revoked.body : S.revoked.goneBody}</p>
          {revoked && <p className="muted">{S.revoked.next}</p>}
          <p>
            <Link className="button" href="/patients">
              {S.revoked.back}
            </Link>
          </p>
        </section>
      </div>
    );
  }

  const loading = state.status === "loading";
  const data = state.status === "ready" ? state.data : state.status === "loading" ? state.previous : null;
  const summary = data?.summary ?? null;
  const isSynthetic = Boolean(summary?.patient?.is_synthetic);
  const name = summary?.patient?.display_name;
  const episodeDays = summary ? fillEpisodeDays(summary.episodes_by_day ?? [], days) : [];

  return (
    <div>
      <PatientBanners isSynthetic={isSynthetic} />

      <div className="patient-header">
        <div>
          <PageHeading key="main">{name || S.patient.headingFallback}</PageHeading>
          <div className="patient-header__meta">
            {isSynthetic && <SyntheticBadge />}
            <span>{S.patient.rangeDescription(days)}</span>
            {summary?.timezone && <span>{S.patient.timezoneNote(summary.timezone)}</span>}
            {state.status === "ready" && <span>{S.patient.loadedAt(formatTime(new Date(state.loadedAt)))}</span>}
            <button
              type="button"
              className="button button--secondary button--small"
              onClick={() => setReloadToken((t) => t + 1)}
              disabled={loading}
            >
              {loading ? S.common.refreshing : S.common.refresh}
            </button>
          </div>
        </div>
        <RangePicker value={days} onChange={setDays} disabled={loading} />
      </div>

      <p role="status" className={loading && !data ? "muted" : "visually-hidden"}>
        {loading ? S.patient.loading : ""}
      </p>

      {state.status === "error" && (
        <Callout tone="amber" role="alert">
          <p>{state.reason === "network" ? S.common.networkError : S.common.genericError}</p>
          <p>
            <button type="button" className="button button--secondary button--small" onClick={() => setReloadToken((t) => t + 1)}>
              {S.common.tryAgain}
            </button>
          </p>
        </Callout>
      )}

      {data && (
        <div aria-busy={loading} className={loading ? "is-loading" : undefined}>
          <nav className="toc" aria-labelledby="toc-title">
            <h2 id="toc-title">{S.patient.onThisPage}</h2>
            <ul>
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`}>{s.label}</a>
                </li>
              ))}
            </ul>
          </nav>

          {summary && <KpiRow summary={summary} episodeDays={episodeDays} />}

          <div className="panel-grid">
            <FlagsPanel insights={data.insights} error={data.insightsError} />
            {summary ? (
              <>
                <EpisodesChart days={episodeDays} />
                <DistressChart
                  pairs={summary.distress?.pairs ?? []}
                  avgBefore={summary.distress?.avg_before ?? null}
                  avgAfter={summary.distress?.avg_after ?? null}
                />
                <TriggersChart triggers={summary.top_triggers ?? []} />
                <ThemesChart rows={summary.themes_by_week ?? []} />
                <HealthOverlay
                  episodeDays={episodeDays}
                  health={summary.health_by_day ?? []}
                  sharingEnabled={summary.patient?.health_sharing_enabled}
                />
              </>
            ) : (
              <Callout tone="neutral">
                <p>{S.patient.sectionError}</p>
              </Callout>
            )}
            <ReflectionsList
              items={data.reflections}
              error={data.reflectionsError}
              keyVersions={data.keyVersions}
              keysFailed={data.keysFailed}
              keysError={data.keysError}
            />
          </div>
        </div>
      )}

      <p className="gap-above-lg">
        <Link href="/patients">{S.patient.back}</Link>
      </p>
    </div>
  );
}
