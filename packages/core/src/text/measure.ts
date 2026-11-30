import type { FontId, FontStyle } from '../model/style.js';

export interface FontSpec {
  readonly family: FontId;
  readonly size: number;
  readonly weight: number;
  readonly style: FontStyle;
}

export interface TextMetrics {
  readonly width: number;
  /** Distance from the baseline to the top of the line box, in world units. */
  readonly ascent: number;
  /** Distance from the baseline to the bottom of the line box, in world units. */
  readonly descent: number;
}

export interface TextMeasurer {
  measure(text: string, font: FontSpec): TextMetrics;
}

/** Font metrics in em units. */
export interface FontMetrics {
  readonly ascent: number;
  readonly descent: number;
  /** Average advance of a Latin character. */
  readonly avgAdvance?: number;
}

const DEFAULT_METRICS: FontMetrics = { ascent: 0.9, descent: 0.22, avgAdvance: 0.55 };
const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x3fffd],
];
const EMOJI = /\p{Extended_Pictographic}/u;

const COMBINING = /^\p{M}$/u;

function isZeroWidth(grapheme: string): boolean {
  const code = grapheme.codePointAt(0) ?? 0;
  return (
    COMBINING.test(grapheme) ||
    (code >= 0x200b && code <= 0x200f) ||
    code === 0x2060 ||
    (code >= 0xfe00 && code <= 0xfe0f)
  );
}

function isWide(code: number): boolean {
  for (const [start, end] of WIDE_RANGES) {
    if (code >= start && code <= end) {
      return true;
    }
  }

  return false;
}

let graphemes: Intl.Segmenter | undefined;

export function graphemeSegments(text: string): string[] {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(graphemes.segment(text), (part) => part.segment);
}

/**
 * Deterministic measurer for headless editors: widths come from per-script em
 * advances, so results are identical on every machine.
 */
export function createApproximateMeasurer(
  metricsOf: (family: FontId) => FontMetrics | undefined = () => undefined,
): TextMeasurer {
  return {
    measure(text, font) {
      const metrics = metricsOf(font.family) ?? DEFAULT_METRICS;
      const advance = metrics.avgAdvance ?? DEFAULT_METRICS.avgAdvance ?? 0.55;
      const weight = 1 + Math.max(0, font.weight - 400) / 2000;
      let em = 0;

      for (const grapheme of graphemeSegments(text)) {
        const code = grapheme.codePointAt(0) ?? 0;

        if (grapheme === '\t') {
          em += advance * 0.5 * 4;
        } else if (EMOJI.test(grapheme)) {
          em += 1.2;
        } else if (isWide(code)) {
          em += 1;
        } else if (grapheme.length === 1 && isZeroWidth(grapheme)) {
          continue;
        } else if (grapheme === ' ') {
          em += advance * 0.5;
        } else {
          em += advance * weight;
        }
      }

      return {
        width: em * font.size,
        ascent: metrics.ascent * font.size,
        descent: metrics.descent * font.size,
      };
    },
  };
}

export function fontSpecKey(font: FontSpec): string {
  return `${font.style}|${font.weight}|${font.size}|${font.family}`;
}

/**
 * Wraps a measurer with a two-generation width cache keyed by font and string: entries
 * used since the last rotation survive, so the hot set stays cached in O(1) per lookup.
 */
export function cachedMeasurer(
  measurer: TextMeasurer,
  capacity = 20_000,
): TextMeasurer & {
  clear(): void;
  readonly stats: { hits: number; misses: number };
} {
  let current = new Map<string, TextMetrics>();
  let previous = new Map<string, TextMetrics>();
  const generation = Math.max(1, Math.floor(capacity / 2));
  const stats = { hits: 0, misses: 0 };

  return {
    stats,
    clear: () => {
      current = new Map();
      previous = new Map();
    },
    measure(text, font) {
      const key = `${fontSpecKey(font)}\u0000${text}`;
      let result = current.get(key);

      if (result !== undefined) {
        stats.hits += 1;
        return result;
      }

      result = previous.get(key);

      if (result === undefined) {
        stats.misses += 1;
        result = measurer.measure(text, font);
      } else {
        stats.hits += 1;
      }

      if (current.size >= generation) {
        previous = current;
        current = new Map();
      }

      current.set(key, result);
      return result;
    },
  };
}
