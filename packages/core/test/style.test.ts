import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_ELEMENT_STYLE,
  ROUND_CORNER_RADIUS,
  ValidationError,
  asElementId,
  cornerRadiusFor,
  createEditor,
  resolveStyle,
  type ElementId,
} from '../src/index.js';

function rectangle(editor: ReturnType<typeof createEditor>, style?: Record<string, unknown>) {
  return editor.elements.create({
    type: 'core.rectangle',
    x: 0,
    y: 0,
    w: 20,
    h: 20,
    ...(style === undefined ? {} : { style: style as never }),
  });
}

describe('style model', () => {
  test('rejects invalid known values and unknown non-namespaced keys on writes', () => {
    const editor = createEditor();

    expect(() => rectangle(editor, { strokeWidth: -1 })).toThrow(ValidationError);
    expect(() => rectangle(editor, { strokeStyle: 'wavy' })).toThrow(ValidationError);
    expect(() => rectangle(editor, { strokeColor: 'url(x)' })).toThrow(ValidationError);
    expect(() => rectangle(editor, { futureStyle: 'x' })).toThrow(ValidationError);

    const id = rectangle(editor, { 'acme.glow': { radius: 4 } });
    expect(editor.elements.get(id)?.style?.['acme.glow']).toEqual({ radius: 4 });
    editor.dispose();
  });

  test('rejects unknown style keys in transactions that also change groups', () => {
    const editor = createEditor();

    expect(() =>
      editor.transact((transaction) => {
        const group = transaction.groups.create({});
        transaction.elements.create({
          type: 'core.rectangle',
          x: 0,
          y: 0,
          w: 20,
          h: 20,
          groupId: group,
          style: { futureStyle: 'x' } as never,
        });
      }),
    ).toThrow(ValidationError);
    expect(editor.elements.query()).toHaveLength(0);
    editor.dispose();
  });

  test('preserves unknown keys on load and resolves tolerantly at render time', () => {
    const source = createEditor();
    const id = rectangle(source);
    const snapshot = source.document.snapshot();
    const record = snapshot.records.find((candidate) => candidate.id === id);

    if (record?.kind !== 'element') {
      throw new Error('Expected element record.');
    }

    const editor = createEditor({
      document: {
        ...snapshot,
        records: snapshot.records.map((candidate) =>
          candidate === record
            ? { ...record, style: { strokeColor: '#f00', futureStyle: 'preserve' } }
            : candidate,
        ),
      },
    });
    const element = editor.elements.get(id);
    expect(element?.style?.futureStyle).toBe('preserve');
    expect(resolveStyle(element ?? record)).toEqual({
      ...DEFAULT_ELEMENT_STYLE,
      strokeColor: '#f00',
    });
    // Unrelated writes keep the preserved key.
    editor.elements.update(id, { x: 5 });
    expect(editor.elements.get(id)?.style?.futureStyle).toBe('preserve');
    source.dispose();
    editor.dispose();
  });

  test('materializes the resolved defaults chain and a seed on create', () => {
    const editor = createEditor({ styleDefaults: { strokeColor: '#123456' } });
    editor.styles.setDefaults({ strokeWidth: 6 }, { type: 'core.rectangle' });
    const id = rectangle(editor, { fillStyle: 'solid' });
    const style = editor.elements.get(id)?.style;

    expect(style).toMatchObject({
      strokeColor: '#123456',
      strokeWidth: 6,
      fillStyle: 'solid',
      cornerRadius: ROUND_CORNER_RADIUS,
    });
    expect(typeof style?.seed).toBe('number');
    expect(style).not.toHaveProperty('endArrowhead');

    const arrow = editor.elements.create({ type: 'core.arrow', x: 0, y: 0, w: 10, h: 0 });
    expect(editor.elements.get(arrow)?.style).toMatchObject({
      strokeColor: '#123456',
      strokeWidth: 2,
      endArrowhead: 'arrow',
      lineCap: 'round',
    });
    editor.dispose();
  });
});

describe('editor.styles', () => {
  test('summarizes uniform, mixed and unsupported keys', () => {
    const editor = createEditor();
    const a = rectangle(editor, { strokeColor: '#ff0000' });
    const b = rectangle(editor, { strokeColor: '#00ff00' });
    const arrow = editor.elements.create({ type: 'core.arrow', x: 0, y: 0, w: 10, h: 0 });
    const summary = editor.styles.get([a, b, arrow]);

    expect(summary.total).toBe(3);
    expect(summary.keys.strokeColor).toEqual({
      state: 'mixed',
      values: ['#ff0000', '#00ff00', DEFAULT_ELEMENT_STYLE.strokeColor],
      supportedBy: 3,
    });
    expect(summary.keys.cornerRadius).toEqual({
      state: 'uniform',
      value: ROUND_CORNER_RADIUS,
      supportedBy: 2,
    });
    expect(summary.keys.endArrowhead.supportedBy).toBe(1);
    expect(editor.styles.get([a]).keys.endArrowhead).toEqual({
      state: 'unsupported',
      supportedBy: 0,
    });
    editor.dispose();
  });

  test('applies patches in one transaction, skipping unsupported, locked and missing ids', () => {
    const editor = createEditor();
    const a = rectangle(editor);
    const locked = rectangle(editor);
    editor.elements.update(locked, { locked: true });
    const arrow = editor.elements.create({ type: 'core.arrow', x: 0, y: 0, w: 10, h: 0 });
    const missing = asElementId('missing');
    const revision = editor.document.revision;

    const result = editor.styles.apply([a, locked, arrow, missing], { cornerRadius: 8 });
    expect(result.applied).toEqual([a]);
    expect(result.skipped).toEqual([
      { id: locked, reason: 'locked' },
      { id: arrow, reason: 'unsupported' },
      { id: missing, reason: 'missing' },
    ]);
    expect(editor.elements.get(a)?.style?.cornerRadius).toBe(8);
    expect(editor.document.revision).toBe(revision + 1);

    expect(() => editor.styles.apply([a], { strokeWidth: -2 })).toThrow(ValidationError);
    expect(() => editor.styles.apply([a], { glow: 1 })).toThrow(ValidationError);

    editor.styles.apply([a, arrow], { strokeColor: '#abcdef', 'acme.glow': 2 });
    expect(editor.elements.get(arrow)?.style).toMatchObject({
      strokeColor: '#abcdef',
      'acme.glow': 2,
    });

    // `null` resets a key to the type default: rectangles are round.
    editor.styles.apply([a], { cornerRadius: null, 'acme.glow': null });
    expect(editor.elements.get(a)?.style?.cornerRadius).toBe(ROUND_CORNER_RADIUS);
    expect(editor.elements.get(a)?.style).not.toHaveProperty('acme.glow');
    editor.dispose();
  });

  test('merges repeated slider applies into one undo step', () => {
    const editor = createEditor();
    const id = rectangle(editor, { strokeWidth: 2 });

    for (const width of [3, 4, 5]) {
      editor.styles.apply([id], { strokeWidth: width }, { mergeKey: 'stroke-width' });
    }

    expect(editor.elements.get(id)?.style?.strokeWidth).toBe(5);
    editor.history.undo();
    expect(editor.elements.get(id)?.style?.strokeWidth).toBe(2);
    editor.dispose();
  });

  test('copies and pastes the supported-key intersection plus opacity', () => {
    const editor = createEditor();
    const source = editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 0,
      w: 10,
      h: 0,
      opacity: 0.5,
      style: { strokeColor: '#ff00ff', endArrowhead: 'triangle', 'acme.glow': 1 },
    });
    const target = rectangle(editor);
    const seed = editor.elements.get(target)?.style?.seed;
    const clipboard = editor.styles.copy(source);
    const result = editor.styles.paste([target], clipboard);

    expect(result.applied).toEqual([target]);
    const style = editor.elements.get(target)?.style;
    expect(style).toMatchObject({ strokeColor: '#ff00ff', 'acme.glow': 1, seed });
    expect(style).not.toHaveProperty('endArrowhead');
    expect(editor.elements.get(target)?.opacity).toBe(0.5);
    editor.dispose();
  });

  test('scoped defaults emit change events and reset', () => {
    const editor = createEditor();
    const events: string[] = [];
    const stop = editor.styles.subscribe((event) =>
      events.push(
        `${event.scope.type ?? event.scope.tool ?? 'global'}:${event.defaults.strokeColor}`,
      ),
    );

    editor.styles.setDefaults({ strokeColor: '#111111' });
    editor.styles.setDefaults({ strokeColor: '#222222' }, { type: 'core.ellipse' });
    editor.styles.setDefaults({ strokeColor: '#333333' }, { tool: 'core.rectangle' });
    expect(editor.styles.defaults({ type: 'core.diamond' }).strokeColor).toBe('#111111');
    expect(editor.styles.defaults({ type: 'core.ellipse' }).strokeColor).toBe('#222222');
    expect(editor.tools.getDefaults('core.rectangle').style).toEqual({ strokeColor: '#333333' });
    expect(() => editor.styles.setDefaults({ strokeWidth: -1 })).toThrow(ValidationError);

    editor.styles.resetDefaults({ type: 'core.ellipse' });
    expect(editor.styles.defaults({ type: 'core.ellipse' }).strokeColor).toBe('#111111');
    editor.styles.resetDefaults();
    expect(editor.styles.defaults().strokeColor).toBe(DEFAULT_ELEMENT_STYLE.strokeColor);
    stop();
    expect(events).toEqual([
      'global:#111111',
      'core.ellipse:#222222',
      'core.rectangle:#333333',
      'core.ellipse:#111111',
      `global:${DEFAULT_ELEMENT_STYLE.strokeColor}`,
    ]);
    editor.dispose();
  });

  test('aspectLocked turns free resize into uniform resize', () => {
    const editor = createEditor();
    const id: ElementId = rectangle(editor);
    expect(editor.elements.capabilities(id).resize).toBe('free');
    editor.elements.update(id, { aspectLocked: true });
    expect(editor.elements.capabilities(id).resize).toBe('uniform');
    editor.dispose();
  });
});

describe('corner radius geometry', () => {
  test('rounded rectangles miss their clipped corners', () => {
    const editor = createEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: { cornerRadius: 40, fillStyle: 'solid' },
    });
    expect(editor.elements.hitTest({ x: 1, y: 1 }, { tolerance: 0 })).toEqual([]);
    expect(editor.elements.hitTest({ x: 50, y: 50 }, { tolerance: 0 })).toEqual([id]);
    editor.dispose();
  });

  test('round corners adapt like Excalidraw: a quarter of the shorter side, at most the radius', () => {
    const editor = createEditor();
    const radiusOf = (type: string, w: number, h: number) => {
      const id = editor.elements.create({
        type,
        x: 0,
        y: 0,
        w,
        h,
        style: { cornerRadius: ROUND_CORNER_RADIUS },
      });
      const shape = editor.elements.geometry(id)?.shape;
      return shape?.kind === 'rect' ? shape.cornerRadius : undefined;
    };

    expect(radiusOf('core.rectangle', 60, 200)).toBe(15);
    expect(radiusOf('core.rectangle', 400, 300)).toBe(ROUND_CORNER_RADIUS);
    expect(cornerRadiusFor({ style: { cornerRadius: 8 } }, 200)).toBe(8);
    expect(cornerRadiusFor({ style: { cornerRadius: 8 } }, 20)).toBe(5);
    expect(cornerRadiusFor({}, 200)).toBe(0);
    editor.dispose();
  });
});
