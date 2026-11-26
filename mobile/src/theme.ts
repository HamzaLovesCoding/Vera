/**
 * Calm, high-contrast palette. Body text on the background is above 12:1 contrast and muted text
 * above 7:1 (WCAG AAA). Red appears ONLY on the crisis screen (colors.crisis*).
 */
export const colors = {
  background: '#F4F7F6',
  surface: '#FFFFFF',
  surfaceAlt: '#EAF1EF',
  border: '#B9CBC6',
  text: '#13232A',
  textMuted: '#3A4F58',
  primary: '#2B6468',
  primaryPressed: '#1F4D50',
  onPrimary: '#FFFFFF',
  primarySoft: '#DCEDEB',
  secondary: '#4E5F94',
  secondarySoft: '#E4E8F5',
  /** "Not sure" and caution states: soft amber, never red. */
  notSureBg: '#FFF3D6',
  notSureBorder: '#D9B45A',
  notSureText: '#5C4510',
  positiveBg: '#E1F1E7',
  positiveText: '#1F5236',
  infoBg: '#E6EEF7',
  infoText: '#1F3B5C',
  synthetic: '#5A3E8C',
  syntheticBg: '#EFE8FA',
  focus: '#1D4ED8',
  /** Crisis screen only. */
  crisisBg: '#FDEDEA',
  crisis: '#A1261D',
  crisisPressed: '#7F1D16',
  onCrisis: '#FFFFFF',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export const radius = {
  sm: 10,
  md: 16,
  lg: 24,
  pill: 999,
} as const;

/** Base sizes; the system text size setting (Dynamic Type / font scale) multiplies these. */
export const fontSize = {
  display: 34,
  title: 28,
  heading: 23,
  body: 19,
  small: 16,
} as const;

export const lineHeight = {
  display: 42,
  title: 36,
  heading: 30,
  body: 27,
  small: 23,
} as const;

/** Minimum touch target (Apple asks for 44 pt; Vera uses more). */
export const MIN_TOUCH = 56;

/** Cap Dynamic Type growth for very large headings so they still fit on one screen. */
export const MAX_FONT_SCALE = 2.2;
