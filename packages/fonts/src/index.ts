import type { FontDescriptor, FontsApi } from '@drawback/core';

export type DefaultFontFile = (typeof DEFAULT_FONT_FILES)[number];
export type ExtraFontFile = (typeof EXTRA_FONT_FILES)[number];
export type FontFile = DefaultFontFile | ExtraFontFile;

export interface DefaultFontsOptions {
  /** Base URL the font files are served from; defaults to the package's `files/` folder. */
  readonly baseUrl?: string | URL;
  /** Per-file URLs (e.g. asset URLs from a bundler); take precedence over `baseUrl`. */
  readonly files?: Partial<Record<FontFile, string>>;
}

const LATIN =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

/** Files of the three default fonts: Inter, Architects Daughter and Inconsolata. */
export const DEFAULT_FONT_FILES = Object.freeze([
  'inter-latin-wght-normal.woff2',
  'inter-latin-ext-wght-normal.woff2',
  'inter-latin-wght-italic.woff2',
  'inter-latin-ext-wght-italic.woff2',
  'architects-daughter-latin-400-normal.woff2',
  'architects-daughter-latin-ext-400-normal.woff2',
  'inconsolata-latin-wght-normal.woff2',
  'inconsolata-latin-ext-wght-normal.woff2',
] as const);

/** Files of the optional extra fonts: Caveat, Lora and Shantell Sans. */
export const EXTRA_FONT_FILES = Object.freeze([
  'caveat-latin-wght-normal.woff2',
  'caveat-latin-ext-wght-normal.woff2',
  'lora-latin-wght-normal.woff2',
  'lora-latin-ext-wght-normal.woff2',
  'shantell-sans-latin-wght-normal.woff2',
  'shantell-sans-latin-ext-wght-normal.woff2',
] as const);

function resolver(options: DefaultFontsOptions): (file: FontFile) => string {
  const { baseUrl, files } = options;
  const base = baseUrl === undefined ? undefined : String(baseUrl);
  const prefix = base === undefined || base.endsWith('/') ? base : `${base}/`;
  return (file) =>
    files?.[file] ??
    (prefix === undefined ? new URL(`../files/${file}`, import.meta.url).href : `${prefix}${file}`);
}

/** Latin and latin-ext sources of one face. */
function subsets(
  url: (file: FontFile) => string,
  latin: FontFile,
  latinExt: FontFile,
  weight: string,
  style: 'normal' | 'italic' = 'normal',
): FontDescriptor['sources'] & object {
  return [
    { url: url(latin), weight, style, unicodeRange: LATIN },
    { url: url(latinExt), weight, style, unicodeRange: LATIN_EXT },
  ];
}

/**
 * Descriptors for `core.sans` (Inter), `core.hand` (Architects Daughter) and `core.mono`
 * (Inconsolata). The three have nearly the same average advance (about 0.5 em), so switching
 * a text between them keeps its width.
 */
export function defaultFonts(options: DefaultFontsOptions = {}): readonly FontDescriptor[] {
  const url = resolver(options);
  const fonts: FontDescriptor[] = [
    {
      id: 'core.sans',
      family: 'Neo Inter',
      label: 'Inter',
      category: 'sans',
      fallback: ['system-ui', 'Segoe UI', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
      metrics: { ascent: 0.969, descent: 0.242, avgAdvance: 0.55 },
      sources: [
        ...subsets(
          url,
          'inter-latin-wght-normal.woff2',
          'inter-latin-ext-wght-normal.woff2',
          '100 900',
        ),
        ...subsets(
          url,
          'inter-latin-wght-italic.woff2',
          'inter-latin-ext-wght-italic.woff2',
          '100 900',
          'italic',
        ),
      ],
    },
    {
      id: 'core.hand',
      family: 'Neo Architects Daughter',
      label: 'Architects Daughter',
      category: 'hand',
      fallback: ['Comic Sans MS', 'cursive', 'sans-serif'],
      metrics: { ascent: 0.986, descent: 0.403, avgAdvance: 0.55 },
      sources: subsets(
        url,
        'architects-daughter-latin-400-normal.woff2',
        'architects-daughter-latin-ext-400-normal.woff2',
        '400',
      ),
    },
    {
      id: 'core.mono',
      family: 'Neo Inconsolata',
      label: 'Inconsolata',
      category: 'mono',
      fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      metrics: { ascent: 0.859, descent: 0.19, avgAdvance: 0.5 },
      sources: subsets(
        url,
        'inconsolata-latin-wght-normal.woff2',
        'inconsolata-latin-ext-wght-normal.woff2',
        '200 900',
      ),
    },
  ];
  return Object.freeze(fonts);
}

/**
 * Optional fonts for the font picker: `fonts.caveat` (handwriting), `fonts.lora` (serif) and
 * `fonts.shantell-sans` (informal sans).
 */
export function extraFonts(options: DefaultFontsOptions = {}): readonly FontDescriptor[] {
  const url = resolver(options);
  const fonts: FontDescriptor[] = [
    {
      id: 'fonts.caveat',
      family: 'Neo Caveat',
      label: 'Caveat',
      category: 'hand',
      fallback: ['cursive', 'sans-serif'],
      metrics: { ascent: 0.96, descent: 0.3, avgAdvance: 0.42 },
      sources: subsets(
        url,
        'caveat-latin-wght-normal.woff2',
        'caveat-latin-ext-wght-normal.woff2',
        '400 700',
      ),
    },
    {
      id: 'fonts.lora',
      family: 'Neo Lora',
      label: 'Lora',
      category: 'serif',
      fallback: ['Georgia', 'serif'],
      metrics: { ascent: 1.006, descent: 0.274, avgAdvance: 0.53 },
      sources: subsets(
        url,
        'lora-latin-wght-normal.woff2',
        'lora-latin-ext-wght-normal.woff2',
        '400 700',
      ),
    },
    {
      id: 'fonts.shantell-sans',
      family: 'Neo Shantell Sans',
      label: 'Shantell Sans',
      category: 'hand',
      fallback: ['Comic Sans MS', 'cursive', 'sans-serif'],
      metrics: { ascent: 1.02, descent: 0.32, avgAdvance: 0.55 },
      sources: subsets(
        url,
        'shantell-sans-latin-wght-normal.woff2',
        'shantell-sans-latin-ext-wght-normal.woff2',
        '300 800',
      ),
    },
  ];
  return Object.freeze(fonts);
}

/** Registers the default fonts on an editor, replacing the system-stack built-ins. */
export function registerDefaultFonts(
  editor: { readonly fonts: Pick<FontsApi, 'register'> },
  options: DefaultFontsOptions = {},
): void {
  for (const font of defaultFonts(options)) {
    editor.fonts.register(font, { replace: true });
  }
}

/** Registers {@link extraFonts} so they appear in font pickers. */
export function registerExtraFonts(
  editor: { readonly fonts: Pick<FontsApi, 'register'> },
  options: DefaultFontsOptions = {},
): void {
  for (const font of extraFonts(options)) {
    editor.fonts.register(font, { replace: true });
  }
}
