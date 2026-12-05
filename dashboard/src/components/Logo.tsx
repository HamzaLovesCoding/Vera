// Vera's mark, same geometry as the patient app (mobile/src/ui/Logo.tsx), on a 200x200 grid.
const C = 100;
const LOBE_DX = 20.75;
const R_LOBE = 42.5;
const ORBIT_DOTS = [-90, 30, 150].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return { x: C + 83.5 * Math.cos(a), y: C + 83.5 * Math.sin(a) };
});

const palette = {
  light: { ring: "#d6e0dc", orbit: "#c9c1e8", dot: "#7a8fb2", disk: "#fafcfb" },
  dark: { ring: "rgb(204 219 214 / 0.28)", orbit: "rgb(201 193 232 / 0.55)", dot: "#c9c1e8", disk: "#27324a" },
};

export function VeraMark({ size = 40, variant = "light", bare, className }: { size?: number; variant?: "light" | "dark"; bare?: boolean; className?: string }) {
  const p = palette[variant];
  const id = `lens-${variant}-${bare ? "b" : "f"}`;
  const half = LOBE_DX + R_LOBE + 1;
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={bare ? `${C - half} ${C - half} ${2 * half} ${2 * half}` : "0 0 200 200"}
      className={className}
    >
      <defs>
        <clipPath id={id}>
          <circle cx={C + LOBE_DX} cy={C} r={R_LOBE} />
        </clipPath>
      </defs>
      {bare ? null : (
        <>
          <circle cx={C} cy={C} r={97} stroke={p.ring} strokeWidth={2.4} fill="none" />
          <circle cx={C} cy={C} r={71.5} fill={p.disk} />
          <circle cx={C} cy={C} r={83.5} stroke={p.orbit} strokeWidth={2.2} strokeLinecap="round" strokeDasharray="0.1 6.2" fill="none" />
          {ORBIT_DOTS.map((d, i) => (
            <circle key={i} cx={d.x} cy={d.y} r={5.2} fill={p.dot} />
          ))}
        </>
      )}
      <circle cx={C - LOBE_DX} cy={C} r={R_LOBE} fill="#b3d1c6" />
      <circle cx={C + LOBE_DX} cy={C} r={R_LOBE} fill="#c9c1e8" />
      <circle cx={C - LOBE_DX} cy={C} r={R_LOBE} fill="#7a8fb2" clipPath={`url(#${id})`} />
      <circle cx={C} cy={C} r={5.5} fill="#fff" />
    </svg>
  );
}
