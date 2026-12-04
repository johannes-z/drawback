import { describe, expect, test } from 'bun:test';
import {
  cursorAt,
  PermissionDeniedError,
  type EditorErrorEvent,
  type LaserChangeEvent,
  type OverlayChangeEvent,
  type PresenceChangeEvent,
} from '../src/index.js';
import { ManualScheduler, Pointer, key, setupEditor } from './helpers.js';

describe('overlays', () => {
  test('adds, updates, expires and clears overlays without touching the document', () => {
    const { editor, scheduler } = setupEditor();
    const changes: OverlayChangeEvent[] = [];
    editor.overlays.subscribe((event) => changes.push(event));
    const revision = editor.document.revision;

    const ping = editor.overlays.add({ kind: 'app.ping', data: { x: 1 }, owner: 'peer-1' });
    editor.overlays.add({
      kind: 'app.ping',
      data: { x: 2 },
      owner: 'peer-2',
      space: 'screen',
      band: 'top',
    });
    const temporary = editor.overlays.add({
      kind: 'app.flash',
      data: {},
      expiresAt: scheduler.now() + 50,
    });
    ping.update({ data: { x: 3 } });

    expect(editor.overlays.get(ping.id)?.data).toEqual({ x: 3 });
    expect(editor.overlays.list({ owner: 'peer-2' })[0]).toMatchObject({
      space: 'screen',
      band: 'top',
    });
    scheduler.advance(60);
    expect(editor.overlays.get(temporary.id)).toBeUndefined();
    expect(editor.overlays.clear({ owner: 'peer-1' })).toBe(1);
    expect(editor.overlays.list()).toHaveLength(1);
    expect(changes.length).toBeGreaterThanOrEqual(5);
    expect(editor.document.revision).toBe(revision);
    expect(JSON.stringify(editor.document.serialize())).not.toContain('app.ping');
    expect(() => editor.overlays.add({ kind: 'nonamespace', data: {} })).toThrow();
  });
});

describe('presence', () => {
  test('tracks local cursor (sent in the pointer frame), selection and viewport and throttles emissions', () => {
    const { editor, scheduler } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const local: string[][] = [];
    editor.presence.onLocalChange(({ changed }) => local.push([...changed].sort()));
    editor.presence.setLocal({ name: 'Ada', color: '#ff0000' });

    const pointer = new Pointer(editor);
    pointer.move(10, 20);
    scheduler.advance(16);
    pointer.move(30, 40);
    editor.selection.set([id]);
    void editor.viewport.set({ x: 5 });
    scheduler.advance(16);

    expect(editor.presence.local()).toMatchObject({
      name: 'Ada',
      cursor: { x: 30, y: 40 },
      selection: [id],
      viewport: { x: 5, y: 0, zoom: 1, width: 1000, height: 800 },
    });
    expect(local).toEqual([
      ['color', 'name', 'viewport'],
      ['cursor'],
      ['cursor', 'selection', 'viewport'],
    ]);

    editor.presence.configure({ throttle: 100, track: { cursor: false } });
    pointer.move(50, 50);
    editor.presence.setLocal({ name: 'Ada L.' });
    scheduler.advance(16);
    expect(local.length).toBe(3);
    scheduler.advance(100);
    expect(local.length).toBe(4);
    expect(editor.presence.local().cursor).toEqual({ x: 30, y: 40 });
  });

  test('renders remote presence through overlays, validates payloads and removes peers', () => {
    const { editor, scheduler } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const errors: EditorErrorEvent[] = [];
    const events: PresenceChangeEvent[] = [];
    editor.events.onError((event) => errors.push(event));
    editor.presence.subscribe((event) => events.push(event));

    editor.presence.update('peer-1', {
      name: 'Bob',
      color: '#00ff00',
      cursor: { x: 5, y: 5 },
      selection: [id],
    });
    expect(
      editor.overlays
        .list({ owner: 'presence:peer-1' })
        .map((overlay) => overlay.kind)
        .sort(),
    ).toEqual(['core.cursor', 'core.remote-selection']);
    editor.presence.update('peer-1', { cursor: null });
    expect(editor.overlays.list({ kind: 'core.cursor' })).toHaveLength(0);

    editor.presence.update('peer-1', { name: 'x'.repeat(100) } as never);
    editor.presence.update('peer-1', { __proto__: { evil: true } } as never);
    expect(errors.length).toBe(1);
    expect(editor.presence.get('peer-1')?.state.name).toBe('Bob');
    expect(() => editor.presence.update('local', {})).toThrow();

    editor.interactions.applyRemotePreview('peer-1', {
      previewId: 'p1',
      kind: 'translate',
      patches: { [id]: { x: 50, y: 0 } },
      creations: [],
      done: false,
    });
    expect(editor.interactions.remotePreviews()).toHaveLength(1);
    editor.presence.remove('peer-1');
    expect(editor.presence.list()).toHaveLength(0);
    expect(editor.overlays.list()).toHaveLength(0);
    expect(editor.interactions.remotePreviews()).toHaveLength(0);
    expect(events.at(-1)?.state).toBeUndefined();

    editor.presence.configureRemote({ timeout: 100 });
    editor.presence.update('peer-2', { name: 'Stale' });
    scheduler.advance(50);
    expect(editor.presence.get('peer-2')).toBeDefined();
    scheduler.advance(80);
    expect(editor.presence.get('peer-2')).toBeUndefined();
  });
});

describe('remote previews', () => {
  test('render-only previews expire, interpolate and respect view permissions', () => {
    const { editor, scheduler } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const hidden = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      permissions: { deny: ['core.view'] },
    });
    const revision = editor.document.revision;
    const apply = (x: number, done = false) =>
      editor.interactions.applyRemotePreview('peer', {
        previewId: 'drag',
        kind: 'translate',
        patches: done ? {} : { [id]: { x, y: 0 }, [hidden]: { x, y: 0 } },
        creations: done ? [] : [{ ...editor.elements.get(id), id: 'ghost', x: 500 }],
        done,
      });

    apply(100);
    expect(editor.interactions.effective(id)?.x).toBe(100);
    expect(editor.interactions.effective(hidden)?.x).toBe(0);
    expect(
      editor.interactions
        .rendered()
        .map((record): string => record.id)
        .sort(),
    ).toEqual(['ghost', id as string].sort());

    apply(200);
    scheduler.advance(40);
    const midway = editor.interactions.effective(id)?.x ?? 0;
    expect(midway).toBeGreaterThan(100);
    expect(midway).toBeLessThan(200);
    scheduler.advance(100);
    expect(editor.interactions.effective(id)?.x).toBe(200);

    apply(0, true);
    scheduler.advance(2_100);
    expect(editor.interactions.remotePreviews()).toHaveLength(0);

    apply(300);
    scheduler.advance(5_100);
    expect(editor.interactions.remotePreviews()).toHaveLength(0);
    expect(editor.document.revision).toBe(revision);
    expect(editor.history.canUndo()).toBe(true);
    expect(editor.history.entries()).toHaveLength(2);
  });

  test('rejects malformed previews', () => {
    const { editor } = setupEditor();
    const errors: EditorErrorEvent[] = [];
    editor.events.onError((event) => errors.push(event));
    editor.interactions.applyRemotePreview('peer', { previewId: 1 });
    editor.interactions.applyRemotePreview('peer', {
      previewId: 'x',
      kind: 'k',
      patches: { a: { x: 'NaN' } },
      creations: [],
      done: false,
    });
    expect(errors).toHaveLength(2);
    expect(editor.interactions.remotePreviews()).toHaveLength(0);
  });
});

describe('laser pointer', () => {
  test('draws fading trails on overlays, updates presence and never mutates the document', () => {
    const { editor, scheduler } = setupEditor();
    const revision = editor.document.revision;
    const lasers: LaserChangeEvent[] = [];
    editor.events.on('laser.change', (event) => lasers.push(event));

    key(editor, 'k');
    expect(editor.tools.active()).toBe('core.laser');
    const pointer = new Pointer(editor);
    pointer.down(10, 10);
    pointer.move(40, 10);
    pointer.move(80, 30);
    const overlay = editor.overlays.list({ kind: 'core.laser' })[0];
    expect(overlay?.owner).toBe('local');
    expect(overlay?.data.points).toHaveLength(3);
    scheduler.advance(16);
    expect(editor.presence.local().laser?.points).toHaveLength(3);

    pointer.up(80, 30);
    expect(editor.presence.local().laser?.done).toBe(true);
    scheduler.advance(1_500);
    expect(editor.overlays.list({ kind: 'core.laser' })).toHaveLength(0);
    expect(editor.document.revision).toBe(revision);
    expect(editor.history.canUndo()).toBe(false);
    expect(editor.selection.get()).toEqual([]);
    expect(lasers.length).toBeGreaterThanOrEqual(4);
  });

  test('works in view mode, honours its permission and renders remote strokes', () => {
    const { editor } = setupEditor();
    editor.modes.set('view');
    expect(editor.tools.isAvailable('core.laser')).toBe(true);
    editor.laser.draw(
      [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
      { color: '#00ff00' },
    );
    expect(editor.overlays.list({ kind: 'core.laser' })[0]?.data.color).toBe('#00ff00');

    editor.presence.update('peer', {
      laser: {
        id: 'r',
        points: [{ x: 1, y: 1, t: 5 }],
        color: '#0000ff',
        width: 4,
        opacity: 1,
        trailDuration: 1000,
        fadeDuration: 400,
        done: false,
      },
    });
    expect(editor.overlays.list({ owner: 'presence:peer', kind: 'core.laser' })).toHaveLength(1);

    editor.modes.restrictions.add('host.no-laser', ['core.transient.laser']);
    expect(() => editor.laser.draw([{ x: 0, y: 0 }])).toThrow(PermissionDeniedError);
  });
});

describe('remote cursor interpolation', () => {
  test('glides to each new position over cursorInterpolation, or jumps at 0', () => {
    const { editor, scheduler } = setupEditor();
    editor.presence.update('peer-1', { cursor: { x: 0, y: 0 } });
    editor.presence.update('peer-1', { cursor: { x: 100, y: 0 } });
    const data = () => editor.overlays.get('presence:peer-1:cursor')?.data ?? {};
    expect(cursorAt(data(), editor.overlays.now())).toEqual({ x: 0, y: 0 });
    scheduler.advance(40);
    expect(cursorAt(data(), editor.overlays.now())?.x).toBeCloseTo(50);
    scheduler.advance(40);
    expect(cursorAt(data(), editor.overlays.now())).toEqual({ x: 100, y: 0 });

    editor.presence.configureRemote({ cursorInterpolation: 0 });
    editor.presence.update('peer-1', { cursor: { x: 300, y: 0 } });
    expect(cursorAt(data(), editor.overlays.now())).toEqual({ x: 300, y: 0 });
    expect(() => editor.presence.configureRemote({ cursorInterpolation: -1 })).toThrow();
  });
});

describe('stale peers with a timer scheduler', () => {
  /** A scheduler with `delay`, counting frame requests. */
  class TimerScheduler extends ManualScheduler {
    frames = 0;
    readonly timers = new Map<object, { at: number; callback: () => void }>();

    override request(callback: (timestamp: number) => void): unknown {
      this.frames += 1;
      return super.request(callback);
    }

    delay(callback: () => void, ms: number): unknown {
      const handle = {};
      this.timers.set(handle, { at: this.now() + ms, callback });
      return handle;
    }

    override cancel(handle: unknown): void {
      if (typeof handle === 'object' && handle !== null) {
        this.timers.delete(handle);
      }

      super.cancel(handle);
    }

    override advance(milliseconds = 16): void {
      super.advance(milliseconds);

      for (const [handle, timer] of [...this.timers]) {
        if (timer.at <= this.now()) {
          this.timers.delete(handle);
          timer.callback();
        }
      }
    }
  }

  test('removes stale peers on a timer instead of polling every frame', () => {
    const scheduler = new TimerScheduler();
    const { editor } = setupEditor({ frameScheduler: scheduler });
    editor.presence.configureRemote({ timeout: 1_000 });
    editor.presence.update('peer-1', { name: 'Stale' });
    const frames = scheduler.frames;

    for (let elapsed = 0; elapsed < 960; elapsed += 16) {
      scheduler.advance(16);
    }

    expect(editor.presence.get('peer-1')).toBeDefined();
    expect(scheduler.frames).toBe(frames);
    scheduler.advance(100);
    expect(editor.presence.get('peer-1')).toBeUndefined();
  });

  test('a shorter timeout applies to the pending check', () => {
    const scheduler = new TimerScheduler();
    const { editor } = setupEditor({ frameScheduler: scheduler });
    editor.presence.configureRemote({ timeout: 60_000 });
    editor.presence.update('peer-1', { name: 'Stale' });
    editor.presence.configureRemote({ timeout: 100 });
    scheduler.advance(150);
    expect(editor.presence.get('peer-1')).toBeUndefined();
  });
});

describe('remote cursor idle timeout', () => {
  test('hides a cursor that has not moved, until it moves again', () => {
    const { editor, scheduler } = setupEditor();
    const cursor = () => editor.overlays.get('presence:peer-1:cursor');
    editor.presence.update('peer-1', { cursor: { x: 10, y: 10 } });
    scheduler.advance(9_000);
    expect(cursor()).toBeDefined();
    scheduler.advance(1_016);
    expect(cursor()).toBeUndefined();

    editor.presence.update('peer-1', { selection: [] });
    expect(cursor()).toBeUndefined();

    editor.presence.update('peer-1', { cursor: { x: 20, y: 10 } });
    expect(cursor()).toBeDefined();

    editor.presence.configureRemote({ cursorIdleTimeout: undefined });
    scheduler.advance(60_000);
    expect(cursor()).toBeDefined();
    expect(() => editor.presence.configureRemote({ cursorIdleTimeout: 0 })).toThrow();
  });

  test('waits on one timer instead of polling frames when the scheduler has delay', () => {
    const timers: { callback: () => void; ms: number }[] = [];
    const scheduler = new ManualScheduler();
    let frames = 0;
    const request = scheduler.request.bind(scheduler);
    const delaying = Object.assign(scheduler, {
      request: (callback: (timestamp: number) => void) => {
        frames += 1;
        return request(callback);
      },
      delay: (callback: () => void, ms: number) => {
        const timer = { callback, ms };
        timers.push(timer);
        return timer;
      },
    });
    const { editor } = setupEditor({ frameScheduler: delaying });
    frames = 0;
    editor.presence.update('peer-1', { cursor: { x: 10, y: 10 } });
    expect(timers.map((timer) => timer.ms)).toEqual([10_000]);
    expect(frames).toBe(0);
  });
});
