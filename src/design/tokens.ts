/**
 * Numeric/hex mirror of tokens.css for PixiJS, which renders on a canvas and can't read CSS
 * custom properties. Keep this in sync with tokens.css by hand — see docs/IMPLEMENTATION_PLAN.md §3.2.
 */

export const colors = {
  canvas: 0x1e1024,
  canvasEdge: 0x170b1c,
  dot: 0xecdef5,
  dotAlpha: 0.16,
  surface1: 0x2a1832,
  surface2: 0x33203d,
  surface3: 0x3d2847,
  hairline: 0xffffff,
  hairlineAlpha: 0.08,
  scrollbarThumb: 0xffffff,
  scrollbarThumbAlpha: 0.16,
  scrollbarThumbHover: 0xffffff,
  scrollbarThumbHoverAlpha: 0.3,

  text1: 0xf4eef6,
  text2: 0xc9bcd0,
  text3: 0x9a8ba3,

  accent: 0xe9a845,
  onAccent: 0x2a1832,
  sage: 0x93b89d,
  blush: 0xf0b7b3,
  cream: 0xefe6d6,
  lavender: 0xb7a6e8,
  sky: 0x8cc6e6,
  danger: 0xee8a7c,
} as const;

export const criterionColors = {
  tags: colors.sage,
  vibe: colors.blush,
  type: colors.accent,
  movement: colors.cream,
  color: colors.lavender,
  manual: 0xffffff,
  series: 0x7fc8d8,
} as const;

/** Map connection lines (Patch 2 · A1): a dark halo under a bolder line so they read on photos. */
/** Resize handles on a selected card, in screen px (Patch 2 · C2). */
export const resizeHandles = { corner: 10, sideLong: 20, sideShort: 6, hitTolerance: 6 } as const;

/** Where the connect handle sits outside a card's right edge, in screen px (Patch 2 · C2). */
export const CONNECT_HANDLE_OFFSET_PX = 22;

export const connectionLineStyle = {
  width: 2,
  opacity: 0.9,
  hubWidth: 2,
  hubOpacity: 0.55,
  haloWidth: 5,
  haloAlpha: 0.35,
  minVisiblePx: 12,
} as const;

export const criterionLineStyle = {
  tags: 'solid',
  vibe: 'solid',
  type: 'solid',
  movement: 'solid',
  color: 'dotted',
  manual: 'solid',
} as const;

export const colorFamilies = {
  red: 0xe05a5a,
  orange: 0xee8e3a,
  yellow: 0xefd05a,
  green: 0x6dbe6a,
  teal: 0x4fb7a8,
  blue: 0x5a8fe0,
  purple: 0x9a6be0,
  pink: 0xe07ab8,
  brown: 0x9a6b4b,
  black: 0x1a1a1a,
  grey: 0x8c8c8c,
  white: 0xf2f2f2,
} as const;

export type ColorFamily = keyof typeof colorFamilies;

/** §2.11 note colors — reuses the existing "stone" accents (already light/pastel enough to read
 * dark text on, and already present in both palettes) rather than inventing a new set. `text` is
 * the same dark ink for all of them; every stone here is light enough for it to read clearly. */
export const noteColors = {
  cream: colors.cream,
  blush: colors.blush,
  sage: colors.sage,
  sky: colors.sky,
  lavender: colors.lavender,
  ink: 0x3a2546, // dark plum (Patch 1 · D1)
} as const;
export type NoteColor = keyof typeof noteColors;
export const noteColorNames = Object.keys(noteColors) as NoteColor[];
export const noteTextColor = colors.canvas;

/** Per note colour (Patch 1 · D1): text, ruled-line colour and alpha, the folded-corner tint, and
 * the hashtag colour (at least 5.1:1 contrast on its paper). */
export const noteStyles: Record<
  NoteColor,
  { text: number; rule: number; ruleAlpha: number; fold: number; hashtag: number }
> = {
  cream: {
    text: colors.canvas,
    rule: 0xffffff,
    ruleAlpha: 0.95,
    fold: 0xd9cdb6,
    hashtag: 0x4b2580,
  },
  blush: { text: colors.canvas, rule: 0xffffff, ruleAlpha: 0.6, fold: 0xd99a96, hashtag: 0x4b2580 },
  sage: { text: colors.canvas, rule: 0xffffff, ruleAlpha: 0.55, fold: 0x78a085, hashtag: 0x4b2580 },
  sky: { text: colors.canvas, rule: 0xffffff, ruleAlpha: 0.6, fold: 0x6eadd0, hashtag: 0x4b2580 },
  lavender: {
    text: colors.canvas,
    rule: 0xffffff,
    ruleAlpha: 0.6,
    fold: 0x9c89d6,
    hashtag: 0x4b2580,
  },
  ink: { text: colors.text1, rule: 0xffffff, ruleAlpha: 0.16, fold: 0x2c1a36, hashtag: 0xf2c27a },
};

/** Note paper geometry in world units: 212 = 2 × 16 + 6 lines of 30. */
export const noteGeometry = {
  pad: 16,
  fontSize: 18,
  lineHeight: 30,
  radius: 10,
  fold: 22,
  defaultW: 280,
  defaultH: 212,
  /** Pixi places the first line a few px higher than CSS's 30px line box; this nudges the canvas
   * label down so it sits exactly where the editor's text does (measured at 100 %). */
  textOffsetY: 5,
} as const;

/** A notebook page on a map, in world units. */
export const pageGeometry = {
  radius: 10,
  spine: 14,
  pad: 14,
  gap: 6,
  /** How much of the card the first picture of the page takes. */
  pictureShare: 0.4,
  titleSize: 18,
  textSize: 14,
  lineHeight: 19,
  footerSize: 12,
} as const;

/** The dashed line around what is still a link, in world units. */
export const linkFrame = { gap: 5, dash: 10, width: 3, color: colors.accent } as const;

/** World-unit sizes and geometry — see §3.4, §4.6. */
export const canvasGeometry = {
  /** Card corner radius in world units. Never drawn below 2px on screen. */
  cardRadiusWorld: 10,
  cardMinScreenRadiusPx: 2,
  /** Below this on-screen long side, items draw as a flat rect (no texture, no radius/shadow). */
  farZoomThresholdPx: 24,
  /** Thumbnail breakpoints, screen-space long side in px. */
  lod: {
    t128Max: 160,
    t512Max: 600,
  },
  dotGridWorldSpacing: 24,
  dotScreenPx: 1.6,
  dotDenseThresholdPx: 12,
  dotSparseThresholdPx: 96,
  selectionOutlinePx: 2,
  hubBaseRadiusPx: 10,
  dimSearch: 0.12,
  dimConnections: 0.35,
  lineWidthPx: 1.5,
  lineWidthHoverPx: 2.5,
  lineOpacityHover: 0.7,
  lineOpacityShowAll: 0.35,
} as const;

/** Motion durations in ms — mirrors the CSS custom properties in tokens.css. */
export const motion = {
  hover: 120,
  /** How long the pointer rests on a card before its name pill appears (B3). */
  hoverName: 350,
  panel: 200,
  overlay: 320,
  flyTo: 500,
  /** The Overview's nodes pull together into a new layout (Patch 2 · B2). */
  overviewSettle: 600,
} as const;

/** Zoom range, world %  — §2.2. */
export const zoomRange = {
  min: 0.02,
  max: 8,
  /** Multiplier per Ctrl+=/Ctrl+− press or zoom-menu click. */
  step: 1.3,
} as const;

/** The UI font, mirrored for PixiJS and canvas drawing (tokens.css has `--font-ui`). */
export const fonts = { ui: 'Urbanist' } as const;

/** The font family card (Patch 2 · F4), in world units on a 320 × 200 card: padding, the sizes of
 * "Aa" and the family name, the text size per option (Small / Medium / Large) and the first
 * baselines. The 512 × 320 canvas is these numbers × 1.6. */
export const fontSpecimen = {
  width: 320,
  height: 200,
  pad: 20,
  aaSize: 56,
  nameSize: 20,
  textSizes: { s: 14, m: 19, l: 26 },
  styleLineSize: 11,
  aaBaseline: 76,
  nameBaseline: 112,
  textBaseline: 146,
  lineHeightFactor: 1.3,
  maxTextLines: 2,
} as const;

/** Palette and swatch cards on the map, in world units (Patch 1 · C1). */
export const paletteGeometry = {
  cell: 96,
  gap: 8,
  pad: 8,
  cellRadius: 12,
  cardRadius: 20,
  singleSize: 160,
  singleRadius: 16,
  /** Hex labels inside cells only show when a cell is at least this many screen px wide. */
  labelMinCellPx: 72,
} as const;

/** The type collection card (Patch 2 · F5), in world units: width, header height, one row per
 * family, space under the last row. */
export const fontCollectionGeometry = { width: 360, header: 48, row: 56, padBottom: 8 } as const;

/** Snapping while moving and resizing (Patch 3 · C2): how close counts as "on", and the guides. */
export const snap = {
  thresholdPx: 6,
  guide: 0xff5fa8,
  guideWidthPx: 1,
  /** Cards considered at most, nearest first (the visible ones only). */
  maxTargets: 300,
  gapLabelFontSize: 11,
} as const;

const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** Writing on boards and pages (Patch 4 · 4). Widths are in screen pixels at the zoom it is written
 * at, so a line looks as thick as the one chosen. */
export const inkStyle = {
  colors: [
    colors.text1,
    colors.accent,
    colors.danger,
    colors.blush,
    colors.sage,
    colors.sky,
    colors.lavender,
    colors.canvas,
  ].map(hex),
  /** The eraser's are how wide a way it rubs out. */
  widths: { pen: [2.5, 5, 10], highlighter: [12, 22, 36], eraser: [12, 24, 48] },
  highlighterAlpha: 0.4,
  /** Points nearer than this on the screen are left out. */
  nearestPx: 1.5,
  handlePx: 12,
  /** Holding still this long at the end of a line makes it a clean shape. */
  holdMs: 500,
  /** A hand that holds still moves this much. */
  holdPx: 6,
  /** Nothing smaller becomes a shape, so dots and small letters stay as they are. */
  shapePx: 28,
} as const;
