// One look for every chart on the patient page.
export const GRID = "rgb(31 42 58 / 0.07)";
export const axis = { tick: { fill: "#6b7684", fontSize: 12 }, axisLine: false, tickLine: false } as const;
export const tooltip = {
  contentStyle: { borderRadius: 10, border: "1px solid rgb(31 42 58 / 0.12)", boxShadow: "0 1px 2px rgb(27 36 53 / 0.05)", fontSize: 13 },
  cursor: { fill: "rgb(31 42 58 / 0.04)" },
} as const;
export const legend = { iconType: "circle" as const, iconSize: 8, wrapperStyle: { fontSize: 13, color: "#556273", paddingTop: 8 } };
