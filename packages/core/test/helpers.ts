import {
  createEditor,
  type AnyEditor,
  type CreateEditorOptions,
  type ElementDefinition,
  type ElementId,
  type ElementRecord,
  type FrameScheduler,
  type LayerId,
  type Modifiers,
} from '../src/index.js';

export class ManualScheduler implements FrameScheduler {
  private time = 0;
  private callbacks = new Map<number, (timestamp: number) => void>();
  private next = 0;

  request(callback: (timestamp: number) => void): unknown {
    this.next += 1;
    this.callbacks.set(this.next, callback);
    return this.next;
  }

  cancel(handle: unknown): void {
    if (typeof handle === 'number') {
      this.callbacks.delete(handle);
    }
  }

  now(): number {
    return this.time;
  }

  advance(milliseconds = 16): void {
    this.time += milliseconds;
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();

    for (const callback of callbacks) {
      callback(this.time);
    }
  }
}

export function idGenerator(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}-${++next}`;
}

export function setupEditor<const Definitions extends readonly ElementDefinition[] = readonly []>(
  options: CreateEditorOptions<Definitions> = {},
): { editor: AnyEditor; scheduler: ManualScheduler } {
  const scheduler = new ManualScheduler();
  const editor = createEditor({
    idGenerator: idGenerator('id'),
    frameScheduler: scheduler,
    ...options,
  });
  editor.viewport.setSize({ width: 1000, height: 800 });
  return { editor, scheduler };
}

export class Pointer {
  private time = 1_000;

  constructor(
    private readonly editor: AnyEditor,
    private readonly pointerType: 'mouse' | 'touch' | 'pen' = 'mouse',
    private readonly pointerId = 1,
  ) {}

  down(x: number, y: number, modifiers: Partial<Modifiers> = {}, button = 0) {
    return this.send('pointerdown', x, y, modifiers, button);
  }

  move(x: number, y: number, modifiers: Partial<Modifiers> = {}) {
    return this.send('pointermove', x, y, modifiers, 0);
  }

  up(x: number, y: number, modifiers: Partial<Modifiers> = {}, button = 0) {
    return this.send('pointerup', x, y, modifiers, button);
  }

  cancel(x: number, y: number) {
    return this.send('pointercancel', x, y, {}, 0);
  }

  drag(
    from: readonly [number, number],
    to: readonly [number, number],
    modifiers: Partial<Modifiers> = {},
  ) {
    this.down(from[0], from[1], modifiers);
    this.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, modifiers);
    this.move(to[0], to[1], modifiers);
    return this.up(to[0], to[1], modifiers);
  }

  click(x: number, y: number, modifiers: Partial<Modifiers> = {}) {
    this.down(x, y, modifiers);
    return this.up(x, y, modifiers);
  }

  wait(milliseconds: number): void {
    this.time += milliseconds;
  }

  private send(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    x: number,
    y: number,
    modifiers: Partial<Modifiers>,
    button: number,
  ) {
    this.time += 10;
    return this.editor.input.dispatch({
      type,
      pointerId: this.pointerId,
      pointerType: this.pointerType,
      button,
      screen: { x, y },
      modifiers,
      timestamp: this.time,
    });
  }
}

export function key(
  editor: AnyEditor,
  keyValue: string,
  modifiers: Partial<Modifiers> = {},
  code?: string,
) {
  return editor.input.dispatch({
    type: 'keydown',
    key: keyValue,
    ...(code === undefined ? {} : { code }),
    modifiers,
  });
}

export function defined<T>(value: T | null | undefined, what = 'value'): T {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${what} to be defined`);
  }
  return value;
}

export function baseLayer(editor: AnyEditor): LayerId {
  return defined(editor.layers.list()[0], 'base layer').id;
}

export function elementOf(editor: AnyEditor, id: ElementId): ElementRecord {
  return defined(editor.elements.get(id), `element ${id}`);
}
