import { describe, expect, test } from 'bun:test';
import {
  breakUnits,
  cachedMeasurer,
  createApproximateMeasurer,
  graphemeSegments,
  layoutText,
  textDirection,
  type FontSpec,
} from '../src/index.js';

const font: FontSpec = { family: 'core.sans', size: 10, weight: 400, style: 'normal' };
const measurer = createApproximateMeasurer();
const width = (text: string) => measurer.measure(text, font).width;

function lines(text: string, maxWidth?: number): string[] {
  return layoutText(
    text,
    { font, lineHeight: 1.25, ...(maxWidth === undefined ? {} : { maxWidth }) },
    measurer,
  ).lines.map((line) => line.text);
}

function randomText(seed: number): string {
  const alphabet = ['a', 'bc', 'def', ' ', ' ', '漢', '字', '👩‍👩‍👧', 'é', 'שלום', '-', ',', 'ghijkl'];
  let state = seed;
  let text = '';

  for (let index = 0; index < 40; index += 1) {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    text += alphabet[state % alphabet.length];
  }

  return text;
}

describe('text layout', () => {
  test('splits hard breaks and keeps empty lines', () => {
    expect(lines('one\ntwo\n\nthree\n')).toEqual(['one', 'two', '', 'three', '']);
    const layout = layoutText('', { font, lineHeight: 1.5 }, measurer);
    expect(layout.lines).toHaveLength(1);
    expect(layout.height).toBe(15);
    expect(layout.width).toBe(0);
  });

  test('wraps at word boundaries and hangs trailing spaces', () => {
    const wrapped = lines('hello world again', width('hello world') + 0.1);
    expect(wrapped).toEqual(['hello world ', 'again']);
    const layout = layoutText(
      'hello world again',
      { font, lineHeight: 1, maxWidth: width('hello world') + 0.1 },
      measurer,
    );
    expect(layout.lines[0]?.width).toBeCloseTo(width('hello world'));
  });

  test('keeps punctuation with the previous word and breaks after hyphens', () => {
    expect(breakUnits('well-known, fine.')).toEqual(['well-', 'known,', ' ', 'fine.']);
  });

  test('breaks long words at grapheme boundaries without splitting clusters', () => {
    const family = '👩‍👩‍👧👩‍👩‍👧👩‍👩‍👧';
    const result = lines(family, width('👩‍👩‍👧') * 1.5);
    expect(result).toEqual(['👩‍👩‍👧', '👩‍👩‍👧', '👩‍👩‍👧']);
    const flags = lines('🇩🇪🇯🇵🇫🇷', width('🇩🇪') + 0.1);
    expect(flags).toEqual(['🇩🇪', '🇯🇵', '🇫🇷']);
    const combining = lines('ééé', width('é') + 0.1);
    expect(combining).toEqual(['é', 'é', 'é']);
    expect(graphemeSegments('한국어')).toHaveLength(3);
  });

  test('breaks between CJK characters', () => {
    expect(lines('漢字仮名交じり文', width('漢字仮') + 0.1)).toEqual(['漢字仮', '名交じ', 'り文']);
  });

  test('expands tabs to four spaces when measuring', () => {
    expect(width('\t')).toBeCloseTo(width('    '));
    const layout = layoutText('a\tb', { font, lineHeight: 1 }, measurer);
    expect(layout.width).toBeCloseTo(width('a    b'));
  });

  test('detects the paragraph direction from the first strong character', () => {
    expect(textDirection('123 שלום world')).toBe('rtl');
    expect(textDirection('hello مرحبا')).toBe('ltr');
    expect(textDirection('مرحبا hello')).toBe('rtl');
    expect(textDirection('123')).toBe('ltr');
  });

  test('aligns lines inside the box width', () => {
    const layout = layoutText(
      'a\nabcd',
      { font, lineHeight: 1, align: 'center', alignWidth: 100 },
      measurer,
    );
    expect(layout.lines[0]?.x).toBeCloseTo((100 - width('a')) / 2);
    const right = layoutText('ab', { font, lineHeight: 1, align: 'right', maxWidth: 50 }, measurer);
    expect(right.lines[0]?.x).toBeCloseTo(50 - width('ab'));
  });

  test('wrapped widths stay within the limit and lines restore the text', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const text = randomText(seed);
      const maxWidth = 30 + (seed % 70);
      const layout = layoutText(text, { font, lineHeight: 1.2, maxWidth }, measurer);
      expect(layout.lines.map((line) => line.text).join('')).toBe(text);

      for (const line of layout.lines) {
        const single = graphemeSegments(line.text.trim()).length <= 1;
        expect(line.width <= maxWidth + 1e-6 || single).toBe(true);
      }
    }
  });

  test('is deterministic and handles the length limit', () => {
    const text = 'word '.repeat(20_000);
    const first = layoutText(text, { font, lineHeight: 1, maxWidth: 300 }, measurer);
    const second = layoutText(text, { font, lineHeight: 1, maxWidth: 300 }, measurer);
    expect(first).toEqual(second);
    expect(first.lines.length).toBeGreaterThan(100);
  });

  test('caches widths per font and string', () => {
    const cached = cachedMeasurer(measurer, 2);
    cached.measure('a', font);
    cached.measure('a', font);
    cached.measure('b', font);
    cached.measure('c', font);
    cached.measure('a', font);
    expect(cached.stats).toEqual({ hits: 1, misses: 4 });
  });
});
