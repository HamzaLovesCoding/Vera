"use client";

import { useState } from "react";
import { REFLECTIONS_PAGE_SIZE } from "@/lib/config";
import { formatDateTime, joinList } from "@/lib/format";
import type { DecryptedReflection } from "@/lib/journal";
import { S } from "@/lib/strings";
import { Callout } from "./Callout";

function value(n: number | null | undefined): string {
  return typeof n === "number" ? String(n) : S.common.noValue;
}

function ReflectionItem({ item }: { item: DecryptedReflection }) {
  const r = item.reflection;
  const titleId = `reflection-${r.id}`;
  const typeLabel = (r.type && S.reflections.types[r.type]) || S.reflections.unknownType;
  const triggers = (r.triggers ?? []).filter(Boolean);
  const hasDistress = typeof r.distress_before === "number" || typeof r.distress_after === "number";

  return (
    <li>
      <article className="reflection" aria-labelledby={titleId}>
        <div className="reflection__head">
          <h3 id={titleId}>{typeLabel}</h3>
          <span className="muted">
            <time dateTime={r.recorded_at}>{formatDateTime(r.recorded_at)}</time>
            {r.edited_at ? ` · ${S.reflections.edited(formatDateTime(r.edited_at))}` : ""}
          </span>
        </div>

        <dl className="facts">
          {r.theme && (
            <>
              <dt>{S.reflections.themeLabel}</dt>
              <dd>{r.theme}</dd>
            </>
          )}
          {hasDistress && (
            <>
              <dt>{S.reflections.distressLabel}</dt>
              <dd>{S.reflections.distressBeforeAfter(value(r.distress_before), value(r.distress_after))}</dd>
            </>
          )}
          {typeof r.extracted_distress === "number" && (
            <>
              <dt>{S.reflections.extractedDistressLabel}</dt>
              <dd>{r.extracted_distress}</dd>
            </>
          )}
          {triggers.length > 0 && (
            <>
              <dt>{S.reflections.triggersLabel}</dt>
              <dd>{joinList(triggers)}</dd>
            </>
          )}
          {r.voice_location && (
            <>
              <dt>{S.reflections.voiceLocationLabel}</dt>
              <dd>{S.reflections.voiceLocations[r.voice_location] ?? r.voice_location}</dd>
            </>
          )}
        </dl>

        {item.state === "ok" && item.text !== null ? (
          <>
            <p className="visually-hidden">{S.reflections.textLabel}</p>
            <blockquote className="reflection__text">{item.text}</blockquote>
          </>
        ) : (
          <div className="gap-above">
            <Callout tone="neutral">
              <p>
                {item.state === "locked"
                  ? S.reflections.locked(r.key_version ?? 0)
                  : item.state === "no-version"
                    ? S.reflections.lockedNoVersion
                    : item.state === "no-text"
                      ? S.reflections.noText
                      : S.reflections.unreadable}
              </p>
            </Callout>
          </div>
        )}

        {r.risk_flag && <p className="muted small gap-above">{S.reflections.safetyNote}</p>}
      </article>
    </li>
  );
}

export function ReflectionsList({
  items,
  error,
  keyVersions,
  keysFailed,
  keysError,
}: {
  items: DecryptedReflection[] | null;
  error: boolean;
  keyVersions: number[];
  keysFailed: number[];
  keysError: boolean;
}) {
  const [shown, setShown] = useState(REFLECTIONS_PAGE_SIZE);
  const list = items ?? [];
  const visible = list.slice(0, shown);

  return (
    <section className="section-card" id="reflections" aria-labelledby="reflections-title">
      <h2 id="reflections-title">{S.reflections.title}</h2>
      <p className="section-subtitle">{S.reflections.intro}</p>
      <div className="stack spaced">
        {keysError ? (
          <Callout tone="neutral">
            <p>{S.reflections.keysError}</p>
          </Callout>
        ) : keyVersions.length === 0 ? (
          <Callout tone="neutral">
            <p>{S.reflections.noKeys}</p>
          </Callout>
        ) : (
          <p className="muted small">{S.reflections.keysHeld(joinList(keyVersions.map(String)))}</p>
        )}
        {keysFailed.length > 0 && (
          <Callout tone="amber">
            <p>{S.reflections.keysUnopened(joinList(keysFailed.map(String)))}</p>
          </Callout>
        )}
      </div>

      {error ? (
        <Callout tone="neutral">
          <p>{S.patient.sectionError}</p>
        </Callout>
      ) : list.length === 0 ? (
        <p>{S.reflections.empty}</p>
      ) : (
        <>
          <p className="muted" aria-live="polite">
            {S.reflections.count(visible.length, list.length)}
          </p>
          <ul className="reflection-list">
            {visible.map((item) => (
              <ReflectionItem key={item.reflection.id} item={item} />
            ))}
          </ul>
          {visible.length < list.length && (
            <p className="gap-above">
              <button
                type="button"
                className="button button--secondary"
                onClick={() => setShown((n) => n + REFLECTIONS_PAGE_SIZE)}
              >
                {S.common.showMore}
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}
