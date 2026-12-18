import { describe, expect, test } from 'bun:test';
import { createEditor, type Box, type ElementRecord } from '@drawback/core';
import { planHtmlBands } from '../src/view/bands.js';

/** Real records from a scratch editor; `html` marks the ones planned as HTML views. */
function scene(
  specs: readonly { readonly name: string; readonly x: number; readonly html?: true }[],
) {
  const editor = createEditor();
  const ids = new Map<string, ElementRecord['id']>();
  const html = new Set<ElementRecord['id']>();
  const elements = specs.map(({ name, x, html: isHtml }) => {
    const id = editor.elements.create({ type: 'core.rectangle', x, y: 0, w: 10, h: 10 });
    ids.set(name, id);

    if (isHtml) {
      html.add(id);
    }

    const record = editor.elements.get(id);

    if (record === undefined) {
      throw new Error(`Element ${name} was not created.`);
    }

    return record;
  });
  const id = (name: string): ElementRecord['id'] => {
    const found = ids.get(name);

    if (found === undefined) {
      throw new Error(`Unknown element ${name}.`);
    }

    return found;
  };
  const plan = (maximumBands = 8, aboveGrid?: string) =>
    planHtmlBands(elements, {
      isHtml: (record) => html.has(record.id),
      boundsOf: (record): Box => ({ minX: record.x, minY: 0, maxX: record.x + 10, maxY: 10 }),
      maximumBands,
      aboveGrid: aboveGrid === undefined ? undefined : id(aboveGrid),
    });
  return { id, plan };
}

describe('HTML bands', () => {
  test('one canvas without HTML views', () => {
    const result = scene([
      { name: 'a', x: 0 },
      { name: 'b', x: 5 },
    ]).plan();
    expect(result.canvasZ).toEqual([1]);
    expect(result.key).toBe('');
  });

  test('a canvas element over an HTML view starts a band above it', () => {
    const { id, plan } = scene([
      { name: 'card', x: 0, html: true },
      { name: 'arrow', x: 5 },
      { name: 'far', x: 100 },
    ]);
    const result = plan();
    expect(result.canvasZ).toEqual([1, 3]);
    expect(result.htmlZ.get(id('card'))).toBe(2);
    expect(result.canvasBand.get(id('arrow'))).toBe(1);
    // Later elements stay on the new band, even without overlap.
    expect(result.canvasBand.get(id('far'))).toBe(1);
  });

  test('non-overlapping canvas elements stay below the HTML view', () => {
    const { id, plan } = scene([
      { name: 'card', x: 0, html: true },
      { name: 'beside', x: 50 },
    ]);
    const result = plan();
    expect(result.canvasZ).toEqual([1]);
    expect(result.canvasBand.has(id('beside'))).toBe(false);
  });

  test('the element over a layered grid starts a band above every HTML view', () => {
    const { id, plan } = scene([
      { name: 'card', x: 0, html: true },
      { name: 'token', x: 50 },
    ]);
    const result = plan(8, 'token');
    expect(result.canvasZ).toEqual([1, 3]);
    expect(result.canvasBand.get(id('token'))).toBe(1);
    expect(result.key).not.toBe(plan().key);
  });

  test('the band limit keeps the rest on the last canvas', () => {
    const { id, plan } = scene([
      { name: 'a', x: 0, html: true },
      { name: 'b', x: 5 },
      { name: 'c', x: 5, html: true },
      { name: 'd', x: 5 },
    ]);
    const result = plan(2);
    expect(result.canvasZ).toHaveLength(2);
    expect(result.canvasBand.get(id('d'))).toBe(1);
  });
});
