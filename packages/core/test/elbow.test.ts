import { describe, expect, test } from 'bun:test';
import {
  elbowArrowUpdate,
  headingFromBox,
  linearWorldPoints,
  routeElbow,
  type AnyEditor,
  type Box,
  type ElementId,
  type ElementRecord,
  type Point,
} from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

function orthogonal(points: readonly Point[]): boolean {
  return points.every((point, index) => {
    const next = points[index + 1];
    return next === undefined || point.x === next.x || point.y === next.y;
  });
}

function crossesInterior(points: readonly Point[], box: Box): boolean {
  return points.some((point, index) => {
    const next = points[index + 1];

    if (next === undefined) {
      return false;
    }

    const samples = 20;

    for (let step = 1; step < samples; step += 1) {
      const x = point.x + ((next.x - point.x) * step) / samples;
      const y = point.y + ((next.y - point.y) * step) / samples;

      if (x > box.minX + 0.5 && x < box.maxX - 0.5 && y > box.minY + 0.5 && y < box.maxY - 0.5) {
        return true;
      }
    }

    return false;
  });
}

describe('routeElbow', () => {
  test('aligned free ends make a straight route', () => {
    expect(
      routeElbow(
        { point: { x: 0, y: 0 }, heading: 'right' },
        { point: { x: 100, y: 0 }, heading: 'left' },
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  test('offset free ends make a Z through the midline', () => {
    const route = routeElbow(
      { point: { x: 0, y: 0 }, heading: 'right' },
      { point: { x: 100, y: 60 }, heading: 'left' },
    );
    expect(route).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 60 },
      { x: 100, y: 60 },
    ]);
  });

  test('perpendicular headings make an L', () => {
    const route = routeElbow(
      { point: { x: 0, y: 0 }, heading: 'right' },
      { point: { x: 100, y: 80 }, heading: 'up' },
    );
    expect(route).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ]);
  });

  test('bound ends leave their sides and avoid both targets', () => {
    const a: Box = { minX: 0, minY: 0, maxX: 100, maxY: 80 };
    const b: Box = { minX: 300, minY: 200, maxX: 400, maxY: 280 };
    const start = { point: { x: 50, y: 0 }, heading: 'up' as const, box: a };
    const end = { point: { x: 400, y: 240 }, heading: 'right' as const, box: b };
    const route = routeElbow(start, end);
    expect(orthogonal(route)).toBe(true);
    expect(route[0]).toEqual(start.point);
    expect(route.at(-1)).toEqual(end.point);
    expect((route[1] as Point).y).toBeLessThan(0);
    expect((route.at(-2) as Point).x).toBeGreaterThan(400);
    expect(crossesInterior(route, a)).toBe(false);
    expect(crossesInterior(route, b)).toBe(false);
  });

  test('U route when both ends face the same way', () => {
    const a: Box = { minX: 0, minY: 0, maxX: 100, maxY: 80 };
    const b: Box = { minX: 200, minY: 0, maxX: 300, maxY: 80 };
    const route = routeElbow(
      { point: { x: 50, y: 0 }, heading: 'up', box: a },
      { point: { x: 250, y: 0 }, heading: 'up', box: b },
    );
    expect(orthogonal(route)).toBe(true);
    expect(route).toHaveLength(4);
    expect((route[1] as Point).y).toBeLessThan(0);
    expect((route[1] as Point).y).toBe((route[2] as Point).y);
  });

  test('passes through pinned segments', () => {
    const route = routeElbow(
      { point: { x: 0, y: 0 }, heading: 'right' },
      { point: { x: 200, y: 100 }, heading: 'left' },
      { fixed: [{ start: { x: 140, y: 0 }, end: { x: 140, y: 100 } }] },
    );
    expect(orthogonal(route)).toBe(true);
    expect(route).toEqual([
      { x: 0, y: 0 },
      { x: 140, y: 0 },
      { x: 140, y: 100 },
      { x: 200, y: 100 },
    ]);
  });

  test('is deterministic', () => {
    const a: Box = { minX: 0, minY: 0, maxX: 100, maxY: 80 };
    const b: Box = { minX: 20, minY: 200, maxX: 120, maxY: 280 };
    const run = () =>
      routeElbow(
        { point: { x: 100, y: 40 }, heading: 'right', box: a },
        { point: { x: 20, y: 240 }, heading: 'left', box: b },
      );
    expect(run()).toEqual(run());
    expect(crossesInterior(run(), a)).toBe(false);
    expect(crossesInterior(run(), b)).toBe(false);
  });

  test('headingFromBox picks the nearest side', () => {
    const box: Box = { minX: 0, minY: 0, maxX: 100, maxY: 50 };
    expect(headingFromBox({ x: 104, y: 20 }, box)).toBe('right');
    expect(headingFromBox({ x: 40, y: -3 }, box)).toBe('up');
    expect(headingFromBox({ x: -2, y: 30 }, box)).toBe('left');
    expect(headingFromBox({ x: 60, y: 55 }, box)).toBe('down');
  });
});

describe('elbow arrows', () => {
  function setup() {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 80 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 300, y: 200, w: 100, h: 80 });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 100,
      y: 40,
      w: 200,
      h: 200,
      props: {
        elbowed: true,
        points: [
          [0, 0],
          [200, 200],
        ],
      },
    });
    editor.bindings.bind(arrow, 'start', {
      elementId: a,
      mode: 'boundary',
      focus: { x: 1, y: 0.5 },
      gap: 0,
    });
    editor.bindings.bind(arrow, 'end', {
      elementId: b,
      mode: 'boundary',
      focus: { x: 0, y: 0.5 },
      gap: 0,
    });
    return { editor, a, b, arrow };
  }

  const points = (editor: AnyEditor, id: ElementId) =>
    linearWorldPoints(editor.elements.get(id) as ElementRecord).map((point) => ({
      x: Math.round(point.x),
      y: Math.round(point.y),
    }));

  test('routes orthogonally between bound sides', () => {
    const { editor, arrow } = setup();
    const route = points(editor, arrow);
    expect(orthogonal(route)).toBe(true);
    expect(route[0]).toEqual({ x: 100, y: 40 });
    expect(route.at(-1)).toEqual({ x: 300, y: 240 });
    expect(route).toHaveLength(4);
  });

  test('re-routes when a bound target moves and stays consistent', () => {
    const { editor, b, arrow } = setup();
    editor.transform.move([b], { x: 0, y: -200 });
    const route = points(editor, arrow);
    expect(orthogonal(route)).toBe(true);
    expect(route.at(-1)).toEqual({ x: 300, y: 40 });
    expect(route).toHaveLength(2);
    expect(editor.bindings.stale()).toEqual([]);
  });

  test('pinned segments survive target moves', () => {
    const { editor, b, arrow } = setup();
    const element = editor.elements.get(arrow) as ElementRecord;
    const update = elbowArrowUpdate(
      element,
      { start: { x: 100, y: 40 }, end: { x: 300, y: 240 } },
      {},
      [{ start: { x: 250, y: 40 }, end: { x: 250, y: 240 } }],
    );
    editor.elements.update(arrow, update);
    editor.transform.move([b], { x: 0, y: 20 });
    const route = points(editor, arrow);
    expect(orthogonal(route)).toBe(true);
    expect(route.some((point) => point.x === 250)).toBe(true);
    expect(route.at(-1)).toEqual({ x: 300, y: 260 });
  });
});

describe('linear api', () => {
  test('setArrowType switches between sharp, curved and elbow', () => {
    const { editor } = setupEditor();
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 0,
      w: 100,
      h: 60,
      props: {
        points: [
          [0, 0],
          [100, 60],
        ],
      },
    });
    editor.linear.setArrowType(arrow, 'elbow');
    const elbowed = editor.elements.get(arrow) as ElementRecord;
    expect(elbowed.props).toMatchObject({ elbowed: true, curved: false });
    expect(linearWorldPoints(elbowed).length).toBeGreaterThan(2);
    expect(orthogonal(linearWorldPoints(elbowed))).toBe(true);

    editor.linear.setArrowType(arrow, 'curved');
    const curved = editor.elements.get(arrow) as ElementRecord;
    expect(curved.props).toMatchObject({ elbowed: false, curved: true });
    expect(linearWorldPoints(curved)).toHaveLength(2);

    editor.commands.execute('core.linear.toggleCurved');
    editor.selection.set([arrow]);
    editor.linear.setArrowType(arrow, 'elbow');
    editor.commands.execute('core.linear.toggleCurved');
    expect((editor.elements.get(arrow) as ElementRecord).props).toMatchObject({ elbowed: true });
  });

  test('setClosed closes lines with three or more points only', () => {
    const { editor } = setupEditor();
    const triangle = editor.elements.create({
      type: 'core.line',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      props: {
        points: [
          [0, 0],
          [100, 0],
          [50, 100],
        ],
      },
    });
    const segment = editor.elements.create({
      type: 'core.line',
      x: 0,
      y: 200,
      w: 100,
      h: 0,
      props: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });
    editor.linear.setClosed([triangle, segment], true);
    expect(editor.elements.get(triangle)?.props).toMatchObject({ closed: true });
    expect(editor.elements.get(segment)?.props).toMatchObject({ closed: false });
    editor.linear.setClosed(triangle, false);
    expect(editor.elements.get(triangle)?.props).toMatchObject({ closed: false });
  });

  test('new lines are curved unless the tool default says otherwise', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    key(editor, 'l');
    pointer.drag([100, 100], [200, 150]);
    const [first] = editor.elements
      .inRenderOrder()
      .filter((element) => element.type === 'core.line');
    expect(first?.props).toMatchObject({ curved: true });

    editor.tools.setDefaults('core.line', { props: { curved: false } });
    key(editor, 'l');
    pointer.drag([100, 300], [200, 350]);
    const lines = editor.elements.inRenderOrder().filter((element) => element.type === 'core.line');
    expect(lines.at(-1)?.props).toMatchObject({ curved: false });
  });
});
