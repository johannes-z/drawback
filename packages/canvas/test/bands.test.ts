import { describe, expect, test } from 'bun:test';
import type { Box, ElementRecord } from '@drawback/core';
import { planHtmlBands } from '../src/view/bands.js';

type TestElement = ElementRecord & { readonly html: boolean };
const element = (id: string, x: number, html = false) =>
  ({ id, x, html }) as unknown as TestElement;
const plan = (elements: TestElement[], maximumBands = 8) =>
  planHtmlBands(elements, {
    isHtml: (record) => (record as TestElement).html,
    boundsOf: (record): Box => ({ minX: record.x, minY: 0, maxX: record.x + 10, maxY: 10 }),
    maximumBands,
  });

describe('HTML bands', () => {
  test('one canvas without HTML views', () => {
    const result = plan([element('a', 0), element('b', 5)]);
    expect(result.canvasZ).toEqual([1]);
    expect(result.key).toBe('');
  });

  test('a canvas element over an HTML view starts a band above it', () => {
    const result = plan([element('card', 0, true), element('arrow', 5), element('far', 100)]);
    expect(result.canvasZ).toEqual([1, 3]);
    expect(result.htmlZ.get('card' as never)).toBe(2);
    expect(result.canvasBand.get('arrow' as never)).toBe(1);
    // Later elements stay on the new band, even without overlap.
    expect(result.canvasBand.get('far' as never)).toBe(1);
  });

  test('non-overlapping canvas elements stay below the HTML view', () => {
    const result = plan([element('card', 0, true), element('beside', 50)]);
    expect(result.canvasZ).toEqual([1]);
    expect(result.canvasBand.has('beside' as never)).toBe(false);
  });

  test('the band limit keeps the rest on the last canvas', () => {
    const result = plan(
      [element('a', 0, true), element('b', 5), element('c', 5, true), element('d', 5)],
      2,
    );
    expect(result.canvasZ).toHaveLength(2);
    expect(result.canvasBand.get('d' as never)).toBe(1);
  });
});
