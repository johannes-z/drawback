import { describe, expect, test } from 'bun:test';
import {
  ERASER_CURSOR,
  ERASER_TRAIL_OVERLAY_KIND,
  freedrawFillShape,
  freedrawSize,
  linearWorldPoints,
  type AnyEditor,
  type ElementRecord,
  type LinearEditEvent,
} from '../src/index.js';
import { Pointer, defined, elementOf, key, setupEditor } from './helpers.js';

function only(editor: AnyEditor, type: string): ElementRecord {
  return defined(editor.elements.query({ type })[0], type);
}

function worldPoints(element: ElementRecord) {
  return linearWorldPoints(element).map((point) => [
    Math.round(point.x * 100) / 100,
    Math.round(point.y * 100) / 100,
  ]);
}

describe('linear tools', () => {
  test('dragging creates a two-point arrow bound to shapes in one undo step', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 100 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 300, y: 0, w: 100, h: 100 });

    key(editor, 'a');
    pointer.drag([108, 30], [292, 70]);

    const arrow = only(editor, 'core.arrow');
    expect(editor.bindings.get(arrow.id)).toMatchObject({
      start: { elementId: a, mode: 'element' },
      end: { elementId: b, mode: 'element' },
    });
    expect(worldPoints(arrow)).toEqual([
      [104, 50],
      [296, 50],
    ]);
    expect(arrow.style).toMatchObject({ endArrowhead: 'arrow', strokeColor: '#1b1b1f' });
    expect(typeof arrow.style?.seed).toBe('number');
    expect(editor.selection.get()).toEqual([arrow.id]);
    expect(editor.tools.active()).toBe('core.select');
    expect(editor.overlays.list({ kind: 'core.binding-candidate' })).toEqual([]);

    editor.history.undo();
    expect(editor.elements.query({ type: 'core.arrow' })).toEqual([]);
  });

  test('arrows drawn from inside one shape to inside another keep both points', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 100 });
    const b = editor.elements.create({ type: 'core.ellipse', x: 300, y: 0, w: 100, h: 100 });

    key(editor, 'a');
    pointer.drag([30, 60], [370, 40]);
    const { id } = only(editor, 'core.arrow');
    expect(worldPoints(only(editor, 'core.arrow'))).toEqual([
      [30, 60],
      [370, 40],
    ]);

    editor.transform.move([a], { x: 0, y: 200 });
    editor.elements.update(b, { w: 200 });
    expect(worldPoints(only(editor, 'core.arrow'))).toEqual([
      [30, 260],
      [440, 40],
    ]);

    // Dragging an end moves it within its shape, or back to the edge.
    editor.selection.set([id]);
    pointer.drag([440, 40], [400, 70]);
    expect(worldPoints(only(editor, 'core.arrow'))[1]).toEqual([400, 70]);
    pointer.drag([400, 70], [450, 98]);
    expect(editor.bindings.get(id).end).toMatchObject({ elementId: b, mode: 'element' });
  });

  test('arrows within one shape keep both ends, also when one starts at its edge', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 200, h: 200 });

    key(editor, 'a');
    pointer.drag([-6, 60], [150, 150]);
    const { id } = only(editor, 'core.arrow');
    expect(worldPoints(only(editor, 'core.arrow'))).toEqual([
      [0, 60],
      [150, 150],
    ]);
    editor.transform.move([a], { x: 10, y: 0 });
    expect(worldPoints(only(editor, 'core.arrow'))).toEqual([
      [10, 60],
      [160, 150],
    ]);

    // Moving an end in from elsewhere keeps the other end where it is, too.
    const b = editor.elements.create({ type: 'core.rectangle', x: 400, y: 0, w: 100, h: 200 });
    editor.bindings.bind(id, 'start', { elementId: b, mode: 'element', gap: 4 });
    const [start] = worldPoints(only(editor, 'core.arrow'));
    editor.selection.set([id]);
    pointer.drag([160, 150], [470, 150]);
    expect(editor.bindings.get(id).end?.elementId).toBe(b);
    expect(worldPoints(only(editor, 'core.arrow'))).toEqual([
      [400, start?.[1] ?? 0],
      [470, 150],
    ]);
  });

  test('elbow arrows end at the edge unless Alt is held', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    editor.elements.create({ type: 'core.rectangle', x: 300, y: 0, w: 100, h: 100 });
    editor.tools.setDefaults('core.arrow', { props: { elbowed: true } });

    for (const alt of [false, true]) {
      key(editor, 'a');
      pointer.down(0, 40, { alt });
      pointer.move(200, 40, { alt });
      pointer.move(330, 40, { alt });
      pointer.up(330, 40, { alt });
      const arrow = only(editor, 'core.arrow');
      expect(worldPoints(arrow).at(-1)).toEqual(alt ? [330, 40] : [296, 40]);
      editor.transform.delete([arrow.id]);
    }
  });

  test('Mod disables binding and Shift snaps to 15° steps', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 100 });

    key(editor, 'a');
    pointer.down(50, 50, { ctrl: true });
    pointer.move(150, 60, { ctrl: true, shift: true });
    pointer.up(250, 62, { ctrl: true, shift: true });

    const arrow = only(editor, 'core.arrow');
    expect(editor.bindings.get(arrow.id)).toEqual({ start: null, end: null });
    const [start, end] = linearWorldPoints(arrow);
    expect(start).toEqual({ x: 50, y: 50 });
    expect(end?.y).toBeCloseTo(50, 6);
  });

  test('click-click creates multi-point lines; clicking the first point closes them', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);

    key(editor, 'l');
    pointer.click(100, 100);
    pointer.wait(1_000);
    editor.input.dispatch({
      type: 'pointermove',
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      screen: { x: 200, y: 100 },
    });
    expect(editor.interactions.previewed()).toHaveLength(1);
    pointer.click(200, 100);
    pointer.wait(1_000);
    pointer.click(200, 200);
    pointer.wait(1_000);
    pointer.click(102, 101);

    const line = only(editor, 'core.line');
    expect(line.props).toMatchObject({ closed: true });
    expect(worldPoints(line)).toEqual([
      [100, 100],
      [200, 100],
      [200, 200],
    ]);
    expect(editor.history.entries()).toHaveLength(1);
  });

  test('Enter finishes, Escape with a single point cancels', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);

    key(editor, 'a');
    pointer.click(100, 100);
    pointer.wait(1_000);
    pointer.click(200, 150);
    pointer.wait(1_000);
    pointer.click(300, 100);
    key(editor, 'Enter');
    expect(linearWorldPoints(only(editor, 'core.arrow'))).toHaveLength(3);

    key(editor, 'a');
    pointer.wait(1_000);
    pointer.click(500, 500);
    key(editor, 'Escape');
    expect(editor.elements.query({ type: 'core.arrow' })).toHaveLength(1);
    expect(editor.interactions.active()).toBeUndefined();
  });
});

describe('point editing', () => {
  function setup() {
    const { editor } = setupEditor();
    const line = editor.elements.create({
      type: 'core.line',
      x: 0,
      y: 0,
      w: 200,
      h: 100,
      props: {
        points: [
          [0, 0],
          [100, 100],
          [200, 0],
        ],
      },
    });
    return { editor, line, pointer: new Pointer(editor) };
  }

  test('edit mode exposes point and midpoint handles and exits on selection change', () => {
    const { editor, line } = setup();
    const events: LinearEditEvent[] = [];
    editor.events.on('linear.edit', (event) => events.push(event));

    editor.selection.set([line]);
    const resting = editor.selection.handles().map((handle) => handle.id);
    expect(resting.slice(0, 3)).toEqual(['point:0', 'point:1', 'point:2']);
    expect(resting).toContain('se');
    expect(resting).not.toContain('midpoint:0');
    key(editor, 'Enter', { mod: true });
    expect(editor.linear.editing()).toEqual({ id: line, selectedPoints: [] });
    expect(editor.selection.handles().map((handle) => handle.id)).toEqual([
      'point:0',
      'point:1',
      'point:2',
      'midpoint:0',
      'midpoint:1',
    ]);

    editor.selection.clear();
    expect(editor.linear.editing()).toBeUndefined();
    expect(events.map((event) => event.editing?.id)).toEqual([line, undefined]);
  });

  test('dragging points and midpoints edits the line with one undo step each', () => {
    const { editor, line, pointer } = setup();
    editor.linear.edit(line);

    pointer.drag([100, 100], [100, 150]);
    expect(worldPoints(elementOf(editor, line))).toEqual([
      [0, 0],
      [100, 150],
      [200, 0],
    ]);

    pointer.wait(1_000);
    pointer.drag([150, 75], [180, 120]);
    expect(worldPoints(elementOf(editor, line))).toEqual([
      [0, 0],
      [100, 150],
      [180, 120],
      [200, 0],
    ]);

    editor.history.undo();
    expect(linearWorldPoints(elementOf(editor, line))).toHaveLength(3);
  });

  test('the middle handle of a selected straight arrow bends it, and the bend stays draggable', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const straight = (length: number) =>
      editor.elements.create({
        type: 'core.arrow',
        x: 0,
        y: 300,
        w: length,
        h: 0,
        props: {
          points: [
            [0, 0],
            [length, 0],
          ],
        },
      });
    const arrow = straight(200);
    const points = () => worldPoints(elementOf(editor, arrow));
    editor.selection.set([arrow]);

    pointer.move(100, 300);
    expect(editor.input.hoveredHandle()).toBe('midpoint:0');
    pointer.drag([100, 300], [100, 360]);
    expect(points()).toEqual([
      [0, 300],
      [100, 360],
      [200, 300],
    ]);
    expect(editor.elements.get(arrow)?.props).toMatchObject({ curved: true });
    expect(editor.linear.editing()).toBeUndefined();

    pointer.wait(1_000);
    pointer.drag([100, 360], [120, 250]);
    expect(points()[1]).toEqual([120, 250]);

    // Point editing (Mod+Enter) adds more bends, grabbed on the curve.
    expect(editor.selection.handles().some((handle) => handle.kind === 'midpoint')).toBe(false);
    key(editor, 'Enter', { mod: true });
    pointer.wait(1_000);
    const { position: grab } = defined(
      editor.selection.handles().find((handle) => handle.id === 'midpoint:0'),
    );
    expect(editor.elements.hitTest(grab, { tolerance: 0.5 })).toContain(arrow);
    pointer.drag([grab.x, grab.y], [40, 380]);
    expect(points()).toHaveLength(4);
    expect(points()[1]).toEqual([40, 380]);

    editor.history.undo();
    editor.history.undo();
    editor.history.undo();
    expect(points()).toHaveLength(2);
    expect(editor.elements.get(arrow)?.props).toMatchObject({ curved: false });

    editor.selection.set([straight(30)]);
    expect(editor.selection.handles().some((handle) => handle.kind === 'midpoint')).toBe(false);
  });

  test('a bound arrow follows its target the same way while bending and after', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const target = editor.elements.create({ type: 'core.rectangle', x: 300, y: 0, w: 100, h: 100 });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 50,
      w: 290,
      h: 0,
      props: {
        points: [
          [0, 0],
          [290, 0],
        ],
      },
    });
    editor.bindings.bind(arrow, 'end', { elementId: target, mode: 'element', gap: 4 });
    editor.selection.set([arrow]);
    const { position: middle } = defined(
      editor.selection.handles().find((handle) => handle.kind === 'midpoint'),
    );

    pointer.down(middle.x, middle.y);
    pointer.move(middle.x, middle.y + 100);
    pointer.move(middle.x, middle.y + 200);
    const preview = worldPoints(defined(editor.interactions.effective(arrow)));
    pointer.up(middle.x, middle.y + 200);
    expect(editor.bindings.get(arrow).end?.elementId).toBe(target);
    expect(worldPoints(elementOf(editor, arrow))).toEqual(preview);
  });

  test('selected points nudge with arrow keys and delete with Delete', () => {
    const { editor, line } = setup();
    editor.linear.edit(line);
    editor.linear.selectPoints([1]);

    key(editor, 'ArrowDown');
    key(editor, 'ArrowDown');
    expect(worldPoints(elementOf(editor, line))[1]).toEqual([100, 102]);

    key(editor, 'Delete');
    expect(worldPoints(elementOf(editor, line))).toEqual([
      [0, 0],
      [200, 0],
    ]);
    expect(editor.elements.get(line)).toBeDefined();
    expect(() => editor.linear.removePoints(line, [0])).toThrow();
  });

  test('API edits respect validation and permissions', () => {
    const { editor, line } = setup();
    editor.linear.insertPoint(line, 1, { x: 50, y: 20 });
    expect(linearWorldPoints(elementOf(editor, line))).toHaveLength(4);
    editor.linear.setCurved(line, true);
    expect(editor.elements.get(line)?.props).toMatchObject({ curved: true });
    expect(() => editor.linear.insertPoint(line, 9, { x: 0, y: 0 })).toThrow();

    editor.elements.update(line, { locked: true });
    expect(() => editor.linear.edit(line)).toThrow();
  });

  test('moving an arrow endpoint detaches its binding unless kept', () => {
    const { editor } = setupEditor();
    const target = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 100,
      y: 20,
      w: 100,
      h: 0,
      props: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });
    editor.bindings.bind(arrow, 'start', { elementId: target, mode: 'element', gap: 4 });

    editor.linear.movePoints(arrow, [1], { x: 10, y: 0 });
    expect(editor.bindings.get(arrow).start?.elementId).toBe(target);
    editor.linear.movePoints(arrow, [0], { x: 0, y: 50 });
    expect(editor.bindings.get(arrow).start).toBeNull();
  });
});

describe('freedraw and eraser', () => {
  test('freedraw keeps every sample with simulated pressure, so the stroke matches its preview', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const expected = [0, 0, 0.5];

    key(editor, 'p');
    pointer.down(10, 10);

    for (let x = 12; x <= 100; x += 2) {
      pointer.move(x, 10);
      expected.push(x - 10, 0, 0.5);
    }

    pointer.move(100, 60);
    pointer.up(100, 60);
    expected.push(90, 50, 0.5);

    const stroke = only(editor, 'core.freedraw');
    const points = (stroke.props as { points: number[] }).points;
    expect(stroke).toMatchObject({ x: 10, y: 10, w: 90, h: 50 });
    expect(points).toEqual(expected);
    expect(stroke.props).toMatchObject({ simulatePressure: true, variability: 'constant' });
    expect(editor.tools.active()).toBe('core.freedraw');
  });

  test("constant strokes are drawn at Excalidraw's width, pressure strokes at its pen size", () => {
    expect(freedrawSize(2, 'constant')).toBeCloseTo(2.8);
    expect(freedrawSize(2, 'variable')).toBeCloseTo(4.25);
    expect(freedrawSize(2)).toBeCloseTo(4.25);
  });

  test('a stroke whose ends meet fills its inside with the background, like Excalidraw', () => {
    const { editor } = setupEditor();
    const stroke = (points: readonly number[], fillStyle: 'solid' | 'none') =>
      editor.elements.create({
        type: 'core.freedraw',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        props: { points, simulatePressure: true },
        style: { fillStyle, fillColor: '#ff0000' },
      });
    const loop = [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5, 0, 100, 0.5, 4, 4, 0.5];
    const open = [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5, 0, 100, 0.5];
    const filled = stroke(loop, 'solid');
    expect(freedrawFillShape(elementOf(editor, filled))).toMatchObject({
      kind: 'polyline',
      closed: true,
    });
    expect(freedrawFillShape(elementOf(editor, stroke(open, 'solid')))).toBeUndefined();
    expect(editor.elements.hitTest({ x: 50, y: 50 })).toEqual([filled]);

    editor.elements.update(filled, { style: { fillStyle: 'none' } });
    expect(editor.elements.hitTest({ x: 50, y: 50 })).toEqual([]);
  });

  test('pen pressure is kept', () => {
    const { editor } = setupEditor();
    editor.tools.activate('core.freedraw');
    const send = (type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, pressure: number) =>
      editor.input.dispatch({
        type,
        pointerId: 3,
        pointerType: 'pen',
        button: 0,
        screen: { x, y: 0 },
        pressure,
      });
    send('pointerdown', 0, 0.2);
    send('pointermove', 50, 0.9);
    send('pointerup', 50, 0.9);
    expect(only(editor, 'core.freedraw').props).toMatchObject({
      simulatePressure: false,
      variability: 'variable',
      points: [0, 0, 0.2, 50, 0, 0.9],
    });
    expect(editor.tools.getDefaults('core.freedraw').props).toEqual({ variability: 'variable' });
  });

  test('coalesced samples are kept for pens and ignored for simulated pressure', () => {
    const draw = (pointerType: 'mouse' | 'pen') => {
      const { editor } = setupEditor();
      editor.tools.activate('core.freedraw');
      const event = { pointerId: 1, pointerType, button: 0, pressure: 0.5 } as const;
      editor.input.dispatch({ ...event, type: 'pointerdown', screen: { x: 0, y: 0 } });
      editor.input.dispatch({
        ...event,
        type: 'pointermove',
        screen: { x: 3, y: 0 },
        samples: [1, 2, 3].map((x) => ({ screen: { x, y: 0 }, pressure: 0.5, timestamp: x })),
      });
      editor.input.dispatch({ ...event, type: 'pointerup', screen: { x: 3, y: 0 } });
      const props = only(editor, 'core.freedraw').props as { points: number[] };
      return props.points.filter((_, index) => index % 3 === 0);
    };

    expect(draw('mouse')).toEqual([0, 3]);
    expect(draw('pen')).toEqual([0, 1, 2, 3]);
  });

  test('eraser marks swept elements and deletes them in one transaction', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 50, h: 50 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 100, y: 0, w: 50, h: 50 });
    const locked = editor.elements.create({
      type: 'core.rectangle',
      x: 200,
      y: 0,
      w: 50,
      h: 50,
      locked: true,
    });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 300,
      w: 100,
      h: 0,
      props: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });
    editor.bindings.bind(arrow, 'end', { elementId: b, mode: 'element', gap: 4 });

    key(editor, 'e');
    pointer.down(-10, 0);
    pointer.move(120, 0);
    expect([...editor.interactions.marked()].sort()).toEqual([a, b].sort());
    pointer.move(260, 0);
    pointer.up(260, 0);

    expect(editor.elements.get(a)).toBeUndefined();
    expect(editor.elements.get(b)).toBeUndefined();
    expect(editor.elements.get(locked)).toBeDefined();
    expect(editor.bindings.get(arrow).end).toBeNull();

    editor.history.undo();
    expect(editor.elements.get(a)).toBeDefined();
    expect(editor.bindings.get(arrow).end?.elementId).toBe(b);
  });

  test('a click erases only the topmost hit; Alt un-marks', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const bottom = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 50, h: 50 });
    const top = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 50, h: 50 });

    editor.tools.activate('core.eraser');
    pointer.click(0, 25);
    expect(editor.elements.get(top)).toBeUndefined();
    expect(editor.elements.get(bottom)).toBeDefined();

    pointer.wait(1_000);
    pointer.down(0, 25);
    pointer.move(10, 0, { alt: true });
    pointer.move(0, 25, { alt: true });
    pointer.up(0, 25, { alt: true });
    expect(editor.elements.get(bottom)).toBeDefined();
  });

  test('the eraser draws a local fading trail that expires after release', () => {
    const { editor, scheduler } = setupEditor();
    const pointer = new Pointer(editor);
    const trails = () => editor.overlays.list({ kind: ERASER_TRAIL_OVERLAY_KIND });

    editor.tools.activate('core.eraser');
    expect(editor.tools.activeDefinition().cursor).toBe(ERASER_CURSOR);
    pointer.down(0, 0);
    pointer.move(20, 0);
    pointer.move(40, 10);

    const [trail] = trails();
    expect(trail?.owner).toBe('local');
    expect(trail?.data.done).toBe(false);
    const points = trail?.data.points;
    expect(Array.isArray(points) ? points.length : 0).toBeGreaterThanOrEqual(3);

    pointer.up(40, 10);
    expect(trails()[0]?.data.done).toBe(true);
    expect(trails()[0]?.expiresAt).toBeDefined();

    scheduler.advance(1_000);
    expect(trails()).toEqual([]);
  });

  test('cancelling an eraser sweep ends its trail', () => {
    const { editor, scheduler } = setupEditor();
    const pointer = new Pointer(editor);

    editor.tools.activate('core.eraser');
    pointer.down(0, 0);
    pointer.move(20, 0);
    key(editor, 'Escape');

    expect(editor.overlays.list({ kind: ERASER_TRAIL_OVERLAY_KIND })[0]?.data.done).toBe(true);
    scheduler.advance(1_000);
    expect(editor.overlays.list({ kind: ERASER_TRAIL_OVERLAY_KIND })).toEqual([]);
  });
});

describe('linear commands', () => {
  test('style copy/paste, toggle curved, unbind and arrowhead swap', () => {
    const { editor } = setupEditor();
    const source = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      style: { strokeColor: '#ff0000' },
    });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 100,
      y: 20,
      w: 100,
      h: 0,
      props: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });

    editor.selection.set([source]);
    key(editor, 'c', { ctrl: true, alt: true });
    editor.selection.set([arrow]);
    key(editor, 'v', { ctrl: true, alt: true });
    expect(editor.elements.get(arrow)?.style).toMatchObject({ strokeColor: '#ff0000' });

    editor.commands.execute('core.linear.toggleCurved');
    expect(editor.elements.get(arrow)?.props).toMatchObject({ curved: true });

    editor.commands.execute('core.arrowheads.swap');
    expect(editor.elements.get(arrow)?.style).toMatchObject({
      startArrowhead: 'arrow',
      endArrowhead: 'none',
    });

    editor.bindings.bind(arrow, 'start', { elementId: source, mode: 'element', gap: 4 });
    expect(editor.commands.canExecute('core.bindings.unbind')).toBe(true);
    editor.commands.execute('core.bindings.unbind');
    expect(editor.bindings.get(arrow).start).toBeNull();
  });
});
