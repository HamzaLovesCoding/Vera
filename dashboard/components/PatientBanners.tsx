import { S } from "@/lib/strings";
import { Callout } from "./Callout";

/** Shown at the top of every patient view, whatever state it is in. */
export function PatientBanners({ isSynthetic }: { isSynthetic: boolean }) {
  return (
    <div className="banner-stack">
      <Callout tone="info" role="note" title={S.banners.trendsTitle}>
        <p>{S.banners.trendsEmergency}</p>
      </Callout>
      {isSynthetic && (
        <Callout tone="amber" role="note" title={S.banners.syntheticBadge}>
          <p>{S.banners.syntheticBanner}</p>
        </Callout>
      )}
    </div>
  );
}
