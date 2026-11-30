/**
 * Color palette for the color picker, laid out like Excalidraw's: a 5×3 grid of color families
 * picked with the keys q–t / a–g / z–b, each family (except transparent, white and black) with five
 * shades picked with Shift+1–5. Shades are the open-color scale (MIT).
 */

export type ShadedFamily =
  | 'gray'
  | 'bronze'
  | 'cyan'
  | 'blue'
  | 'violet'
  | 'grape'
  | 'pink'
  | 'green'
  | 'teal'
  | 'yellow'
  | 'orange'
  | 'red';
export type ColorFamily = 'transparent' | 'white' | 'black' | ShadedFamily;

/** Lightest to darkest. */
export const COLOR_SHADES: Readonly<Record<ShadedFamily, readonly string[]>> = {
  gray: ['#f8f9fa', '#e9ecef', '#ced4da', '#868e96', '#343a40'],
  bronze: ['#f8f1ee', '#eaddd7', '#d2bab0', '#a18072', '#846358'],
  cyan: ['#e3fafc', '#99e9f2', '#3bc9db', '#15aabf', '#0c8599'],
  blue: ['#e7f5ff', '#a5d8ff', '#4dabf7', '#228be6', '#1971c2'],
  violet: ['#f3f0ff', '#d0bfff', '#9775fa', '#7950f2', '#6741d9'],
  grape: ['#f8f0fc', '#eebefa', '#da77f2', '#be4bdb', '#9c36b5'],
  pink: ['#fff0f6', '#fcc2d7', '#f783ac', '#e64980', '#c2255c'],
  green: ['#ebfbee', '#b2f2bb', '#69db7c', '#40c057', '#2f9e44'],
  teal: ['#e6fcf5', '#96f2d7', '#38d9a9', '#12b886', '#099268'],
  yellow: ['#fff9db', '#ffec99', '#ffd43b', '#fab005', '#f08c00'],
  orange: ['#fff4e6', '#ffd8a8', '#ffa94d', '#fd7e14', '#e8590c'],
  red: ['#fff5f5', '#ffc9c9', '#ff8787', '#fa5252', '#e03131'],
};

const SOLID: Readonly<Record<'transparent' | 'white' | 'black', string>> = {
  transparent: 'transparent',
  white: '#ffffff',
  black: '#1e1e1e',
};

/** The picker grid, row by row, with each cell's hotkey. */
export const COLOR_GRID: readonly { readonly key: string; readonly family: ColorFamily }[] = [
  { key: 'q', family: 'transparent' },
  { key: 'w', family: 'white' },
  { key: 'e', family: 'gray' },
  { key: 'r', family: 'black' },
  { key: 't', family: 'bronze' },
  { key: 'a', family: 'cyan' },
  { key: 's', family: 'blue' },
  { key: 'd', family: 'violet' },
  { key: 'f', family: 'grape' },
  { key: 'g', family: 'pink' },
  { key: 'z', family: 'green' },
  { key: 'x', family: 'teal' },
  { key: 'c', family: 'yellow' },
  { key: 'v', family: 'orange' },
  { key: 'b', family: 'red' },
];

/** Shade index the grid shows for strokes (darkest) and backgrounds (light). */
export const DEFAULT_SHADE = { stroke: 4, background: 1 } as const;
export type ColorKind = keyof typeof DEFAULT_SHADE;

/** Quick picks shown next to the picker button, as in Excalidraw. */
export const STROKE_COLORS = ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00'];
export const FILL_COLORS = ['transparent', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99'];

export function hasShades(family: ColorFamily): family is ShadedFamily {
  return family in COLOR_SHADES;
}

/** The color a grid cell stands for at a shade index (solid families ignore it). */
export function familyColor(family: ColorFamily, shade: number): string {
  return hasShades(family)
    ? (COLOR_SHADES[family][shade] ?? COLOR_SHADES[family][0] ?? '#000000')
    : SOLID[family];
}

/** The family (and shade index, for shaded families) a color belongs to, if it is in the palette. */
export function familyOf(
  color: string | undefined,
): { readonly family: ColorFamily; readonly shade: number | undefined } | undefined {
  if (color === undefined) {
    return undefined;
  }

  const value = color.trim().toLowerCase();

  for (const [family, solid] of Object.entries(SOLID)) {
    if (value === solid) {
      return { family: family as ColorFamily, shade: undefined };
    }
  }

  for (const [family, shades] of Object.entries(COLOR_SHADES)) {
    const shade = shades.indexOf(value);

    if (shade >= 0) {
      return { family: family as ShadedFamily, shade };
    }
  }

  return undefined;
}

/** `#rgb`/`#rrggbb` (the `#` optional) as lower-case `#rrggbb`; `undefined` when invalid. */
export function normalizeHex(input: string): string | undefined {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim());

  if (match === null) {
    return undefined;
  }

  const digits = (match[1] ?? '').toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits}`;
}

/** Whether light text reads better on `color` (hex colors only; others count as light). */
export function isDarkColor(color: string): boolean {
  const hex = normalizeHex(color);

  if (hex === undefined) {
    return false;
  }

  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance < 0.35;
}
