import type { ReactNode } from "react";

type Tone = "info" | "calm" | "amber" | "neutral";

const ICONS: Record<Tone, string> = { info: "i", calm: "✓", amber: "!", neutral: "i" };

/** A soft, high-contrast notice box. Uses an icon and words, never color alone. */
export function Callout({
  tone = "neutral",
  title,
  children,
  role,
  id,
  tabIndex,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status" | "note";
  id?: string;
  tabIndex?: number;
}) {
  return (
    <div className={`callout callout--${tone}`} role={role} id={id} tabIndex={tabIndex}>
      <div className="callout__row">
        <span className="callout__icon" aria-hidden="true">
          {ICONS[tone]}
        </span>
        <div>
          {title && <p className="callout__title">{title}</p>}
          {children}
        </div>
      </div>
    </div>
  );
}
