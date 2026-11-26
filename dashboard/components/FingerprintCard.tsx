"use client";

import { groupFingerprint, spellFingerprint } from "@/lib/crypto";
import { S } from "@/lib/strings";
import { Callout } from "./Callout";
import { useClinicianSession } from "./useSession";

/** The clinician's own key fingerprint, computed in this browser from the unlocked key. */
export function FingerprintCard({ intro, headingLevel = 2 }: { intro?: string; headingLevel?: 2 | 3 }) {
  const { current } = useClinicianSession();
  if (!current) return null;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <section className="card" aria-labelledby="fingerprint-title">
      <Heading id="fingerprint-title">{S.fingerprint.title}</Heading>
      {intro && <p>{intro}</p>}
      <p>
        <span
          className="fingerprint"
          role="img"
          aria-label={S.fingerprint.label(spellFingerprint(current.fingerprint))}
        >
          {groupFingerprint(current.fingerprint)}
        </span>
      </p>
      <p className="muted">{S.fingerprint.explain}</p>
      {current.serverKeyMismatch && (
        <Callout tone="amber" role="alert">
          <p>{S.fingerprint.mismatch}</p>
        </Callout>
      )}
    </section>
  );
}
