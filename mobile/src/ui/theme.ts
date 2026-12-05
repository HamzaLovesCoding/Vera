import { Platform } from 'react-native';

// Taken from the logo: two overlapping circles, sage (what's around you) and
// lavender (what you experienced). Where they overlap, in slate blue, is what
// the badge actually picked up. That overlap blue is the primary colour, made
// darker so white text on it passes WCAG AA (~7:1).
// `night` is the deep ink of the wordmark. It's used for the few bold surfaces
// (welcome screen, badge card) so the rest of the app can stay quiet.
// Text colours meet WCAG AA on `bg` and `surface` (text ~14:1, muted ~5.6:1).
// Red is reserved for the crisis/support screen and the 988 action only.
// Surfaces are a near-neutral ramp so the pastel tiles and the one ink card
// carry the colour; the screen itself never reads as tinted.
export const colors = {
  bg: '#F7F7F5',
  bgDeep: '#ECECE8',
  surface: '#FFFFFF',
  surfaceAlt: '#F2F2EF',
  text: '#161B26',
  muted: '#545B68',
  faint: '#8A909B',
  border: '#E3E3DF',
  hairline: '#ECECE8',
  /** Fill for the primary action: ink, not blue, so the main button reads bold and calm. */
  ink: '#161B26',
  onInk: '#FFFFFF',

  primary: '#41598A',
  primaryPressed: '#34497A',
  onPrimary: '#FFFFFF',
  primarySoft: '#E4E9F3',
  /** The logo's overlap blue, exactly. Decorative only: too light for text. */
  overlap: '#7A8FB2',

  night: '#1B2435',
  nightRaised: '#27324A',
  nightLine: 'rgba(204, 219, 214, 0.16)',
  onNight: '#F1F4F3',
  onNightMuted: '#B3BDCC',

  sage: '#E0EEE8',
  sageMid: '#B3D1C6',
  sageStrong: '#4F9580',
  sageText: '#2C6152',

  lavender: '#ECE8F8',
  lavenderMid: '#C9C1E8',
  lavenderStrong: '#8C7DD3',
  lavenderText: '#54459C',

  sand: '#FAF0DC',
  sandText: '#7A5413',

  crisis: '#B3261E',
  crisisSoft: '#FCEDEB',
  onCrisis: '#FFFFFF',
  shadow: '#1B2435',
};

// Loaded in app/_layout.tsx. Use these instead of fontWeight: with a custom
// font, each weight is its own font file.
// Fraunces is the serif voice of the wordmark: titles and the brand name only.
// Everything people read at length stays in Urbanist.
export const font = {
  regular: 'Urbanist_400Regular',
  medium: 'Urbanist_500Medium',
  semibold: 'Urbanist_600SemiBold',
  bold: 'Urbanist_700Bold',
  extrabold: 'Urbanist_800ExtraBold',
  display: 'Fraunces_600SemiBold',
  displayBold: 'Fraunces_700Bold',
};

export const type = {
  tiny: 13,
  small: 15,
  body: 17,
  large: 21,
  title: 30,
  huge: 36,
};

export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 };
export const radius = { sm: 12, md: 16, lg: 24, xl: 28, pill: 999 };
export const touch = 56; // minimum height for anything tappable

/** Neutral, barely-there lift. Most surfaces use a hairline border instead. */
export const shadow = Platform.select({
  ios: { shadowColor: '#000000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  default: { elevation: 1 },
});

export const shadowStrong = Platform.select({
  ios: { shadowColor: '#000000', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  default: { elevation: 3 },
});

/** Hairline outline for white cards on the off-white page. */
export const outline = { borderWidth: 1, borderColor: colors.border };
