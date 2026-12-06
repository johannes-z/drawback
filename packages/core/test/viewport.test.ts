import { describe, expect, test } from 'bun:test';
import { createEditor, type FrameScheduler, type ViewportChangeEvent } from '../src/index.js';

class FakeFrameScheduler implements FrameScheduler {
  private currentTime = 0;
  private nextHandle = 0;
  private readonly callbacks = new Map<number, (timestamp: number) => void>();

  request(callback: (timestamp: number) => void): unknown {
    this.nextHandle += 1;
    this.callbacks.set(this.nextHandle, callback);
    return this.nextHandle;
  }

  cancel(handle: unknown): void {
    if (typeof handle === 'number') {
      this.callbacks.delete(handle);
    }
  }

  now(): number {
    return this.currentTime;
  }

  advance(milliseconds: number): void {
    this.currentTime += milliseconds;
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();

    for (const callback of callbacks) {
      callback(this.currentTime);
    }
  }
}

function createIdGenerator(): () => string {
  let next = 0;
  return () => `viewport-${++next}`;
}

describe('viewport', () => {
  test('round trips screen and world points at extreme zoom and coordinates', async () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    editor.viewport.setSize({ width: 1920, height: 1080 });

    for (const zoom of [0.1, 1, 30]) {
      for (const magnitude of [1e-4, 1, 1e7]) {
        await editor.viewport.set({ x: -magnitude, y: magnitude / 3, zoom });
        const world = { x: magnitude / 2, y: -magnitude / 4 };
        const screen = editor.viewport.worldToScreen(world);
        const roundTrip = editor.viewport.screenToWorld(screen);
        const tolerance = Math.max(1e-8, magnitude * 1e-12);

        expect(Math.abs(roundTrip.x - world.x)).toBeLessThanOrEqual(tolerance);
        expect(Math.abs(roundTrip.y - world.y)).toBeLessThanOrEqual(tolerance);
      }
    }

    editor.dispose();
  });

  test('keeps the world point under the cursor fixed while zooming', async () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    editor.viewport.setSize({ width: 800, height: 600 });
    await editor.viewport.set({ x: -120, y: 80, zoom: 0.75 });
    const screenPoint = { x: 123, y: 418 };
    const worldPoint = editor.viewport.screenToWorld(screenPoint);

    await editor.viewport.zoomTo(2.5, { around: screenPoint });

    const worldPointAfter = editor.viewport.screenToWorld(screenPoint);
    expect(worldPointAfter.x).toBeCloseTo(worldPoint.x, 10);
    expect(worldPointAfter.y).toBeCloseTo(worldPoint.y, 10);
    editor.dispose();
  });

  test('keeps the world point under the cursor fixed when zooming past a limit', async () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    editor.viewport.setSize({ width: 800, height: 600 });
    await editor.viewport.set({ x: -120, y: 80, zoom: 0.1 });
    const screenPoint = { x: 123, y: 418 };
    const worldPoint = editor.viewport.screenToWorld(screenPoint);

    await editor.viewport.zoomBy(0.8, { around: screenPoint });

    const worldPointAfter = editor.viewport.screenToWorld(screenPoint);
    expect(editor.viewport.get().zoom).toBe(0.1);
    expect(worldPointAfter.x).toBeCloseTo(worldPoint.x, 10);
    expect(worldPointAfter.y).toBeCloseTo(worldPoint.y, 10);
    editor.dispose();
  });

  test('applies zoom limits, pan restrictions, forced changes, and bounds', async () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    editor.viewport.setSize({ width: 200, height: 100 });
    editor.viewport.setConstraints({ minZoom: 0.5, maxZoom: 4, allowPan: false });
    await editor.viewport.set({ x: 50, y: -40, zoom: 10 });
    expect(editor.viewport.get()).toEqual({ x: 0, y: 0, zoom: 4 });

    await editor.viewport.set({ x: 20 }, { force: true });
    expect(editor.viewport.get().x).toBe(20);

    editor.viewport.setConstraints({
      minZoom: 1,
      maxZoom: 1,
      allowPan: true,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    });
    expect(editor.viewport.get()).toEqual({ x: -50, y: 0, zoom: 1 });
    editor.dispose();
  });

  test('emits resize and constraint reasons', () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    const reasons: ViewportChangeEvent['reason'][] = [];
    editor.viewport.subscribe((event) => reasons.push(event.reason));

    editor.viewport.setSize({ width: 640, height: 480 });
    editor.viewport.setConstraints({ minZoom: 0.5, maxZoom: 2 });
    void editor.viewport.set({ zoom: 5 });

    expect(reasons).toEqual(['resize', 'constraint']);
    expect(editor.viewport.get().zoom).toBe(2);
    editor.dispose();
  });

  test('supersedes in-flight animations and resolves the latest target', async () => {
    const scheduler = new FakeFrameScheduler();
    const editor = createEditor({
      frameScheduler: scheduler,
      idGenerator: createIdGenerator(),
    });
    const first = editor.viewport.zoomTo(2, { animate: { duration: 100 } });
    // Not awaited: `first` only settles once the second zoom supersedes it.
    const firstOutcome = first.then(
      () => undefined,
      (error: unknown) => error,
    );
    scheduler.advance(25);
    const second = editor.viewport.zoomTo(3, { animate: { duration: 100 } });

    scheduler.advance(100);
    await second;
    const firstError = await firstOutcome;

    expect(firstError).toBeInstanceOf(Error);
    expect((firstError as Error).message).toContain('superseded');
    expect(editor.viewport.get().zoom).toBe(3);
    editor.dispose();
  });

  test('centers and fits element geometry through the public element API', async () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    editor.viewport.setSize({ width: 600, height: 400 });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: -120,
      y: 35,
      w: 60,
      h: 40,
    });

    await editor.viewport.centerOn(id);
    const bounds = editor.elements.bounds(id);
    expect(bounds).toBeDefined();
    expect(editor.viewport.visibleBounds()).toEqual({
      minX: -390,
      minY: -145,
      maxX: 210,
      maxY: 255,
    });

    await editor.viewport.zoomToElements([id], { padding: 20 });
    expect(editor.viewport.get().zoom).toBeGreaterThan(1);
    editor.dispose();
  });
});
