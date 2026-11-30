import type { TextAlign } from '../model/style.js';
import { graphemeSegments, type FontSpec, type TextMeasurer } from './measure.js';

export interface TextLayoutOptions {
  readonly font: FontSpec;
  /** Multiple of the font size. */
  readonly lineHeight: number;
  /** Wrap width in world units; omit for unwrapped (auto-size) text. */
  readonly maxWidth?: number;
  readonly align?: TextAlign;
  /** Width the lines are aligned within; defaults to the wrap width or the widest line. */
  readonly alignWidth?: number;
}

export interface TextLayoutLine {
  /** Source text of the line, without its line break; trailing spaces kept. */
  readonly text: string;
  readonly width: number;
  /** Horizontal offset inside the layout box for the alignment. */
  readonly x: number;
  /** Top of the line box. */
  readonly y: number;
  readonly baseline: number;
  readonly direction: 'ltr' | 'rtl';
}

export interface TextLayout {
  readonly lines: readonly TextLayoutLine[];
  /** Widest line (unwrapped) or the wrap width. */
  readonly width: number;
  readonly height: number;
  readonly lineHeight: number;
}

export const TAB_SPACES = 4;
const TAB = /\t/g;
const SPACE_RUN = /^[ \t 　]+$/u;
const STRONG_RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/u;
const LETTER = /\p{L}/u;
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿＀-｠]/u;
const NO_BREAK_BEFORE = /^[\p{Pe}\p{Pf}\p{Po}\p{Pd}]+$/u;

let words: Intl.Segmenter | undefined;

/** Replaces tabs with spaces as rendered by the canvas. */
export function expandTabs(text: string): string {
  return text.includes('\t') ? text.replace(TAB, ' '.repeat(TAB_SPACES)) : text;
}

export function textDirection(text: string): 'ltr' | 'rtl' {
  for (const character of text) {
    if (STRONG_RTL.test(character)) {
      return 'rtl';
    }

    if (LETTER.test(character)) {
      return 'ltr';
    }
  }

  return 'ltr';
}

/** Break units: words keep trailing punctuation; wide (CJK) runs break per grapheme. */
export function breakUnits(paragraph: string): string[] {
  words ??= new Intl.Segmenter(undefined, { granularity: 'word' });
  const units: string[] = [];

  for (const { segment } of words.segment(paragraph)) {
    const pieces = WIDE.test(segment) ? graphemeSegments(segment) : [segment];

    for (const piece of pieces) {
      const previous = units.at(-1);
      const isSpace = SPACE_RUN.test(piece);

      if (
        previous !== undefined &&
        !SPACE_RUN.test(previous) &&
        (isSpace ? false : NO_BREAK_BEFORE.test(piece))
      ) {
        units[units.length - 1] = previous + piece;
      } else if (previous !== undefined && isSpace && SPACE_RUN.test(previous)) {
        units[units.length - 1] = previous + piece;
      } else {
        units.push(piece);
      }
    }
  }

  return units;
}

function trimEndSpaces(text: string): string {
  let end = text.length;

  while (end > 0 && SPACE_RUN.test(text[end - 1] ?? '')) {
    end -= 1;
  }

  return text.slice(0, end);
}

function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  width: (text: string) => number,
): string[] {
  const lines: string[] = [];
  let line = '';
  let lineWidth = 0;

  const pushLongUnit = (unit: string): void => {
    for (const grapheme of graphemeSegments(unit)) {
      const graphemeWidth = width(grapheme);

      if (line !== '' && lineWidth + graphemeWidth > maxWidth) {
        lines.push(line);
        line = '';
        lineWidth = 0;
      }

      line += grapheme;
      lineWidth += graphemeWidth;
    }
  };

  for (const unit of breakUnits(paragraph)) {
    const unitWidth = width(unit);

    if (SPACE_RUN.test(unit)) {
      line += unit;
      lineWidth += unitWidth;
      continue;
    }

    if (line === '' || lineWidth + unitWidth <= maxWidth) {
      if (line === '' && unitWidth > maxWidth) {
        pushLongUnit(unit);
      } else {
        line += unit;
        lineWidth += unitWidth;
      }

      continue;
    }

    lines.push(line);
    line = '';
    lineWidth = 0;

    if (unitWidth > maxWidth) {
      pushLongUnit(unit);
    } else {
      line = unit;
      lineWidth = unitWidth;
    }
  }

  lines.push(line);
  return lines;
}

/**
 * Lays out plain text. Break decisions use unit widths; final line widths are
 * measured on whole lines so they match what the renderer draws.
 */
export function layoutText(
  text: string,
  options: TextLayoutOptions,
  measurer: TextMeasurer,
): TextLayout {
  const { font } = options;
  const lineHeight = font.size * options.lineHeight;
  const measure = (value: string) => measurer.measure(expandTabs(value), font);
  const width = (value: string) => measure(value).width;
  const maxWidth =
    options.maxWidth !== undefined && Number.isFinite(options.maxWidth) && options.maxWidth > 0
      ? options.maxWidth
      : undefined;
  const sources: string[] = [];

  for (const paragraph of text.split('\n')) {
    if (maxWidth === undefined || paragraph === '') {
      sources.push(paragraph);
    } else {
      sources.push(...wrapParagraph(paragraph, maxWidth, width));
    }
  }

  const reference = measure('');
  const content = reference.ascent + reference.descent;
  const halfLeading = (lineHeight - content) / 2;
  const measured = sources.map((line) => ({ text: line, width: width(trimEndSpaces(line)) }));
  const widest = measured.reduce((max, line) => Math.max(max, line.width), 0);
  const boxWidth =
    options.alignWidth !== undefined && Number.isFinite(options.alignWidth)
      ? Math.max(options.alignWidth, 0)
      : (maxWidth ?? widest);
  const align = options.align ?? 'left';
  const lines = measured.map((line, index): TextLayoutLine => {
    const y = index * lineHeight;
    const x =
      align === 'center'
        ? (boxWidth - line.width) / 2
        : align === 'right'
          ? boxWidth - line.width
          : 0;
    return Object.freeze({
      text: line.text,
      width: line.width,
      x,
      y,
      baseline: y + halfLeading + reference.ascent,
      direction: textDirection(line.text),
    });
  });

  return Object.freeze({
    lines: Object.freeze(lines),
    width: maxWidth === undefined ? widest : Math.max(maxWidth, 0),
    height: lines.length * lineHeight,
    lineHeight,
  });
}
