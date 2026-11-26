import { S } from "@/lib/strings";
import type { AccessStatus } from "@/lib/types";

export function SyntheticBadge({ label = S.banners.syntheticBadge }: { label?: string }) {
  return (
    <span className="badge badge--synthetic">
      <span aria-hidden="true">◆</span>
      {label}
    </span>
  );
}

/** Access-request status as text plus a shape, never color alone. */
export function StatusBadge({ status }: { status: AccessStatus }) {
  const normalized = status === "approved" ? "active" : status;
  const text =
    normalized === "pending"
      ? S.requests.status.pending
      : normalized === "active"
        ? S.requests.status.active
        : normalized === "denied"
          ? S.requests.status.denied
          : normalized === "revoked"
            ? S.requests.status.revoked
            : S.requests.status.other(String(status));
  const tone = normalized === "active" ? "badge--active" : normalized === "pending" ? "badge--pending" : "";
  const icon = normalized === "active" ? "✓" : normalized === "pending" ? "…" : "–";
  return (
    <span className={`badge ${tone}`}>
      <span aria-hidden="true">{icon}</span>
      {text}
    </span>
  );
}
