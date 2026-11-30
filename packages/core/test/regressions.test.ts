import { describe, expect, test } from 'bun:test';
import { number, object, string } from 'valibot';
import {
  asElementId,
  createEditor,
  defineElement,
  type EditorErrorEvent,
  type ElementTypeChangeEvent,
  type FrameScheduler,
  type ViewportChangeEvent,
} from '../src/index.js';

function createIdGenerator(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}-${++next}`;
}

const tokenElement = defineElement({
  type: 'test.token',
  version: 1,
  schema: object({ characterId: string(), health: number() }),
  defaults: () => ({ characterId: 'unknown', health: 10 }),
});

class ManualFrameScheduler implements FrameScheduler {
  private time = 0;
  private callbacks: Array<(timestamp: number) => void> = [];

  request(callback: (timestamp: number) => void): unknown {
    this.callbacks.push(callback);
    return callback;
  }

  cancel(handle: unknown): void {
    this.callbacks = this.callbacks.filter((callback) => callback !== handle);
  }

  now(): number {
    return this.time;
  }

  advance(milliseconds: number): void {
    this.time += milliseconds;
    const callbacks = this.callbacks;
    this.callbacks = [];

    for (const callback of callbacks) {
      callback(this.time);
    }
  }
}

describe('change-set wire format', () => {
  test('replicates property removal through a JSON round trip', () => {
    const source = createEditor({ idGenerator: createIdGenerator('source') });
    const target = createEditor({ idGenerator: createIdGenerator('target') });
    target.document.load(source.document.serialize());
    const id = source.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      name: 'Named',
    });
    const changes: unknown[] = [];
    source.document.onChange((changeSet) => changes.push(JSON.parse(JSON.stringify(changeSet))));

    source.elements.update(id, { name: undefined });

    for (const change of [...source.sync.changesSince(0).slice(0, 1), ...changes]) {
      expect(target.sync.applyChanges(change, { origin: { kind: 'remote' } }).status).toBe(
        'applied',
      );
    }

    expect(target.elements.get(id)).toEqual(source.elements.get(id));
    expect(target.elements.get(id)?.name).toBeUndefined();
  });

  test('rejects a path that is both set and unset', () => {
    const editor = createEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    const result = editor.sync.validate({
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'conflicting',
      origin: { kind: 'remote' },
      ops: [{ op: 'patch', kind: 'element', id, set: { name: 'a' }, unset: ['name'] }],
    });

    expect(result.valid).toBe(false);
  });

  test('reports one result per operation when reference validation fails', () => {
    const editor = createEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    const result = editor.sync.applyChanges({
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'broken-reference',
      origin: { kind: 'remote' },
      ops: [{ op: 'patch', kind: 'element', id, set: { layerId: 'missing-layer' } }],
    });

    expect(result.status).toBe('rejected');
    expect(result.results.map((entry) => entry.index)).toEqual([0]);
    expect(result.results[0]?.status).toBe('rejected');
  });
});

describe('transactions', () => {
  test('rolls back a nested transaction whose error is caught by the outer transaction', () => {
    const editor = createEditor();

    editor.transact((transaction) => {
      transaction.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });

      try {
        editor.transact((nested) => {
          nested.elements.create({ type: 'core.rectangle', x: 5, y: 5, w: 1, h: 1 });
          nested.elements.update(asElementId('missing'), { x: 1 });
        });
      } catch {
        return;
      }
    });

    expect(editor.elements.query()).toHaveLength(1);
  });

  test('creates a default layer when the document has none', () => {
    const editor = createEditor();
    const layer = editor.layers.list()[0];

    if (layer === undefined) {
      throw new Error('Expected a default layer.');
    }

    editor.sync.applyChanges({
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'remove-layer',
      origin: { kind: 'remote' },
      ops: [{ op: 'delete', kind: 'layer', id: layer.id }],
    });
    expect(editor.layers.list()).toHaveLength(0);

    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });

    expect(editor.layers.list()).toHaveLength(1);
    expect(editor.elements.get(id)?.layerId).toBe(editor.layers.list()[0]?.id);
  });

  test('appends many created elements in creation order', () => {
    const editor = createEditor();
    const ids = editor.elements.createMany(
      Array.from({ length: 200 }, (_, index) => ({
        type: 'core.rectangle',
        x: index,
        y: 0,
        w: 1,
        h: 1,
      })),
    );

    expect(editor.elements.inRenderOrder().map((element) => element.id)).toEqual([...ids]);
  });
});

describe('element type registration', () => {
  test('treats a recreated element as known after its unknown predecessor was deleted', () => {
    const editor = createEditor({ elements: [tokenElement] });
    const input = {
      type: 'test.token',
      id: asElementId('token'),
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      props: { characterId: 'a', health: 2 },
    };
    editor.elements.create(input);
    editor.elements.unregisterType('test.token');
    editor.elements.delete(asElementId('token'));
    editor.elements.registerType(tokenElement);
    editor.elements.create(input);

    expect(editor.elements.unknown()).toHaveLength(0);
  });

  test('publishes element.type events instead of runtime invalidations', () => {
    const editor = createEditor({ elements: [tokenElement] });
    const id = editor.elements.create({
      type: 'test.token',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      props: { characterId: 'a', health: 1 },
    });
    const typeEvents: ElementTypeChangeEvent[] = [];
    let runtimeEvents = 0;
    editor.events.on('element.type', (event) => typeEvents.push(event));
    editor.events.on('element.runtime', () => {
      runtimeEvents += 1;
    });

    editor.elements.unregisterType('test.token');
    editor.elements.registerType(tokenElement);

    expect(typeEvents.map((event) => [event.type, event.change, event.ids])).toEqual([
      ['test.token', 'unregister', [id]],
      ['test.token', 'register', [id]],
    ]);
    expect(runtimeEvents).toBe(0);
  });
});

describe('scene robustness', () => {
  test('falls back to box geometry when a custom geometry throws', () => {
    const brokenElement = defineElement({
      type: 'test.broken',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      geometry: {
        shape: () => {
          throw new Error('geometry failure');
        },
      },
    });
    const editor = createEditor({ elements: [brokenElement] });
    const errors: EditorErrorEvent[] = [];
    editor.events.onError((event) => errors.push(event));

    const id = editor.elements.create({ type: 'test.broken', x: 10, y: 10, w: 20, h: 20 });

    expect(editor.document.revision).toBe(1);
    expect(editor.elements.bounds(id)).toEqual({ minX: 10, minY: 10, maxX: 30, maxY: 30 });
    expect(errors.some((event) => event.context === 'geometry:test.broken')).toBe(true);
  });

  test('includes visual padding when intersecting by bounds', () => {
    const paddedElement = defineElement({
      type: 'test.padded',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      geometry: {
        shape: (element) => ({ kind: 'rect', x: 0, y: 0, width: element.w, height: element.h }),
        visualPadding: () => 50,
      },
    });
    const editor = createEditor({ elements: [paddedElement] });
    const id = editor.elements.create({ type: 'test.padded', x: 0, y: 0, w: 10, h: 10 });
    const box = { minX: 40, minY: 0, maxX: 50, maxY: 10 };

    expect(editor.elements.intersecting(box).map((element) => element.id)).toEqual([]);
    expect(
      editor.elements.intersecting(box, { test: 'bounds' }).map((element) => element.id),
    ).toEqual([id]);
  });
});

describe('viewport', () => {
  test('reports programmatic pans with the api reason', () => {
    const editor = createEditor();
    const reasons: ViewportChangeEvent['reason'][] = [];
    editor.viewport.setSize({ width: 100, height: 100 });
    editor.viewport.subscribe((event) => reasons.push(event.reason));

    editor.viewport.panBy(10, 0);
    editor.viewport.panBy(10, 0, { reason: 'gesture' });

    expect(reasons).toEqual(['api', 'gesture']);
  });

  test('keeps the zoom anchor fixed throughout an animated zoom', async () => {
    const scheduler = new ManualFrameScheduler();
    const editor = createEditor({ frameScheduler: scheduler });
    editor.viewport.setSize({ width: 800, height: 600 });
    const anchor = { x: 200, y: 150 };
    const world = editor.viewport.screenToWorld(anchor);
    const animation = editor.viewport.zoomTo(8, { around: anchor, animate: { duration: 100 } });

    for (let step = 0; step < 4; step += 1) {
      scheduler.advance(25);
      const current = editor.viewport.worldToScreen(world);
      expect(current.x).toBeCloseTo(anchor.x, 6);
      expect(current.y).toBeCloseTo(anchor.y, 6);
    }

    await animation;
    expect(editor.viewport.get().zoom).toBeCloseTo(8, 9);
  });
});
