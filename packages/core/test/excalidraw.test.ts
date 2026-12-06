import { describe, expect, test } from 'bun:test';
import { convertExcalidraw, linearWorldPoints, type ElementRecord } from '../src/index.js';
import { setupEditor } from './helpers.js';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const rect = (id: string, extra: object = {}) => ({
  id,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 100,
  height: 60,
  angle: 0,
  strokeColor: '#1e1e1e',
  backgroundColor: 'transparent',
  fillStyle: 'solid',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  locked: false,
  isDeleted: false,
  ...extra,
});

async function open(elements: object[], extra: object = {}) {
  const { editor } = setupEditor();
  await editor.io.importBundle(convertExcalidraw({ type: 'excalidraw', elements, ...extra }));
  return editor;
}

describe('Excalidraw files', () => {
  test('leaves other files alone', () => {
    const file = { format: 'interactive-canvas-file' };
    expect(convertExcalidraw(file)).toBe(file);
    expect(convertExcalidraw(null)).toBeNull();
  });

  test('keeps shapes, styles, nested groups, frames, order and the background', async () => {
    const editor = await open(
      [
        rect('back', {
          groupIds: ['inner', 'outer'],
          opacity: 50,
          backgroundColor: '#ffc9c9',
          roundness: { type: 3 },
        }),
        rect('front', { type: 'ellipse', groupIds: ['outer'], frameId: 'frame', angle: 1 }),
        rect('gone', { isDeleted: true }),
        rect('frame', { type: 'frame', name: 'Scene' }),
      ],
      { appState: { viewBackgroundColor: '#fff9db' } },
    );
    const of = (id: string) => editor.elements.get(id as never) as ElementRecord;

    expect(editor.elements.inRenderOrder().map((element) => element.id as string)).toEqual([
      'back',
      'front',
      'frame',
    ]);
    expect(of('back')).toMatchObject({
      type: 'core.rectangle',
      opacity: 0.5,
      groupId: 'inner',
      style: { fillStyle: 'solid', fillColor: '#ffc9c9', cornerRadius: 15 },
    });
    expect(editor.groups.get('inner' as never)?.parentId as string | undefined).toBe('outer');
    expect(of('front')).toMatchObject({ type: 'core.ellipse', frameId: 'frame', rotation: 1 });
    expect(of('frame')).toMatchObject({ type: 'core.frame', name: 'Scene' });
    expect(editor.document.background()).toBe('#fff9db');
  });

  test('turns text in shapes into labels and keeps free text', async () => {
    const editor = await open([
      rect('box'),
      rect('inside', { type: 'text', containerId: 'box', text: 'a\nb', originalText: 'a b' }),
      rect('free', { type: 'text', containerId: null, text: 'hi', fontFamily: 5, fontSize: 28 }),
    ]);
    expect(editor.elements.query()).toHaveLength(2);
    expect(editor.elements.get('box' as never)?.label).toEqual({ text: 'a b' });
    expect(editor.elements.get('free' as never)).toMatchObject({
      props: { text: 'hi' },
      style: { fontFamily: 'core.hand', fontSize: 28 },
    });
  });

  test('keeps lines in place, closes polygons and converts arrowheads', async () => {
    const path = { width: 100, height: 100, x: 200, y: 0 };
    const editor = await open([
      rect('box'),
      rect('turned', {
        ...path,
        type: 'line',
        angle: Math.PI / 2,
        points: [
          [0, 0],
          [100, 100],
        ],
      }),
      rect('polygon', {
        ...path,
        type: 'line',
        polygon: true,
        points: [
          [0, 0],
          [100, 0],
          [50, 100],
          [0, 0],
        ],
      }),
      rect('arrow', {
        ...path,
        type: 'arrow',
        startArrowhead: null,
        endArrowhead: 'triangle_outline',
        points: [
          [0, 0],
          [100, 100],
        ],
      }),
    ]);
    const of = (id: string) => editor.elements.get(id as never) as ElementRecord;
    const [start] = linearWorldPoints(of('turned'));

    expect(start?.x).toBeCloseTo(300);
    expect(start?.y).toBeCloseTo(0);
    expect(of('polygon').props).toMatchObject({ closed: true });
    expect(linearWorldPoints(of('polygon'))).toHaveLength(3);
    expect(of('arrow').style).toMatchObject({
      startArrowhead: 'none',
      endArrowhead: 'triangle-outline',
    });
  });

  describe('arrows attached to a shape', () => {
    const arrow = (x: number, y: number, binding: object, extra: object = {}) =>
      rect('arrow', {
        type: 'arrow',
        x,
        y,
        startBinding: { elementId: 'box', ...binding },
        endBinding: null,
        points: [
          [0, 0],
          [300, 0],
        ],
        ...extra,
      });
    const ends = (editor: Awaited<ReturnType<typeof open>>) => {
      const points = linearWorldPoints(editor.elements.get('arrow' as never) as ElementRecord);
      return [points[0], points.at(-1)].map((point) => ({
        x: Math.round(point?.x ?? NaN),
        y: Math.round(point?.y ?? NaN),
      }));
    };

    for (const elbowed of [false, true]) {
      test(`keeps ${elbowed ? 'elbow' : 'straight'} ends at their point inside it`, async () => {
        const editor = await open([
          rect('box'),
          arrow(75, 30, { mode: 'inside', fixedPoint: [0.75, 0.5] }, { elbowed }),
        ]);
        expect(ends(editor)).toEqual([
          { x: 75, y: 30 },
          { x: 375, y: 30 },
        ]);

        editor.elements.update('box' as never, { x: 20, y: 100 });
        expect(ends(editor)).toEqual([
          { x: 95, y: 130 },
          { x: 375, y: 30 },
        ]);

        editor.elements.update('box' as never, { w: 200 });
        expect(ends(editor)[0]).toEqual({ x: 170, y: 130 });
      });
    }

    test('keeps ends inside a rotated shape in place', async () => {
      // A quarter turn around (50, 30) puts the local point (75, 30) at (50, 55).
      const editor = await open([
        rect('box', { angle: Math.PI / 2 }),
        arrow(50, 55, { mode: 'inside', fixedPoint: [0.75, 0.5] }),
      ]);
      expect(editor.bindings.stale()).toEqual([]);
      editor.elements.update('box' as never, { x: 10 });
      expect(ends(editor)[0]).toEqual({ x: 60, y: 55 });
    });

    test('keeps ends at the edge outside when they aim at a point inside', async () => {
      const editor = await open([
        rect('box'),
        arrow(104, 30, { mode: 'orbit', fixedPoint: [0.6, 0.5] }),
      ]);
      editor.elements.update('box' as never, { x: 20 });
      expect(ends(editor)[0]).toEqual({ x: 124, y: 30 });
    });
  });

  test('doubles freedraw widths, which Excalidraw stores at half the preset width', async () => {
    const editor = await open([
      rect('stroke', {
        type: 'freedraw',
        strokeWidth: 1,
        points: [
          [0, 0],
          [10, 5],
        ],
        pressures: [],
        simulatePressure: true,
      }),
    ]);
    const [stroke] = editor.elements.query({ type: 'core.freedraw' });
    expect(stroke?.style).toMatchObject({ strokeWidth: 2 });
  });

  test('imports images and skips missing and SVG ones', async () => {
    const image = (id: string, fileId: string) => rect(id, { type: 'image', fileId });
    const editor = await open([image('ok', 'png'), image('svg', 'svg'), image('lost', 'lost')], {
      files: {
        png: { dataURL: `data:image/png;base64,${PNG}` },
        svg: { dataURL: 'data:image/svg+xml;base64,PHN2Zy8+' },
      },
    });
    expect(editor.elements.query().map((element) => element.id as string)).toEqual(['ok']);
    expect(editor.assets.get('png' as never)).toMatchObject({ mime: 'image/png' });
  });

  test('survives damaged elements', async () => {
    const editor = await open([
      rect('nan', { x: null, width: 'wide', strokeColor: 'url(x)', opacity: 900, seed: -4 }),
      rect('empty', { type: 'line', points: [] }),
      rect('newer', { type: 'something-new' }),
      { type: 'rectangle' },
    ]);
    expect(editor.elements.query().map((element) => element.id as string)).toEqual([
      'nan',
      'newer',
    ]);
  });
});
