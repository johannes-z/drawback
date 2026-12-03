import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { cloneJsonObject } from '../model/json.js';
import type { JsonObject } from '../model/types.js';
import type { OverlaysApi } from '../overlays/overlays.js';
import { LASER_OVERLAY_KIND, laserOverlayData, type LaserStroke } from '../laser/laser.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  events: true;
  viewport: 'size';
}>;

export interface PresenceViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
}

export interface PresenceState {
  readonly name?: string;
  readonly color?: string;
  readonly cursor?: { readonly x: number; readonly y: number } | null;
  readonly selection?: readonly ElementId[];
  readonly viewport?: PresenceViewport | null;
  readonly laser?: LaserStroke | null;
  readonly data?: JsonObject;
}

export type PresenceKey = keyof PresenceState;

const numeric = (data: JsonObject, key: string): number | undefined => {
  const value = data[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

/** Where an interpolated remote cursor overlay is drawn at `now`. */
export function cursorAt(
  data: JsonObject,
  now: number,
): { readonly x: number; readonly y: number } | undefined {
  const x = numeric(data, 'x');
  const y = numeric(data, 'y');

  if (x === undefined || y === undefined) {
    return undefined;
  }

  const fromX = numeric(data, 'fromX');
  const fromY = numeric(data, 'fromY');
  const start = numeric(data, 'start');
  const duration = numeric(data, 'duration');

  if (
    fromX === undefined ||
    fromY === undefined ||
    start === undefined ||
    duration === undefined ||
    duration <= 0
  ) {
    return { x, y };
  }

  const progress = Math.min(1, Math.max(0, (now - start) / duration));
  return {
    x: fromX + (x - fromX) * progress,
    y: fromY + (y - fromY) * progress,
  };
}

export interface PresenceChangeEvent {
  readonly peerId: string;
  readonly state: PresenceState | undefined;
  readonly local: boolean;
  readonly changed: readonly PresenceKey[];
}

export interface PresenceEntry {
  readonly peerId: string;
  readonly state: PresenceState;
  readonly updatedAt: number;
}

export interface PresenceTracking {
  readonly cursor: boolean;
  readonly selection: boolean;
  readonly viewport: boolean;
  readonly laser: boolean;
}

export interface PresenceRemoteOptions {
  readonly timeout: number | undefined;
  readonly showCursors: boolean;
  readonly showSelections: boolean;
  readonly showViewports: boolean;
  readonly showLasers: boolean;
  /** Ms remote cursors glide to a new position (0 jumps); matches remote preview easing. */
  readonly cursorInterpolation: number;
  /** Milliseconds after its last move a remote cursor hides (`undefined` keeps it shown). */
  readonly cursorIdleTimeout: number | undefined;
}

export interface PresenceApi {
  setLocal(partial: Partial<PresenceState>): void;
  local(): PresenceState;
  onLocalChange(
    listener: (change: {
      readonly state: PresenceState;
      readonly changed: readonly PresenceKey[];
    }) => void,
  ): () => void;
  configure(options: {
    readonly track?: Partial<PresenceTracking>;
    readonly throttle?: number;
  }): void;
  update(peerId: string, partial: Partial<PresenceState>): void;
  remove(peerId: string): boolean;
  clear(): void;
  get(peerId: string): PresenceEntry | undefined;
  list(): readonly PresenceEntry[];
  configureRemote(options: Partial<PresenceRemoteOptions>): PresenceRemoteOptions;
  subscribe(listener: (event: PresenceChangeEvent) => void): () => void;
}

const KEYS: readonly PresenceKey[] = [
  'name',
  'color',
  'cursor',
  'selection',
  'viewport',
  'laser',
  'data',
];
const PEER_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const COLOR_PATTERN = /^[#a-zA-Z0-9(),.%\s-]{1,32}$/;
const DEFAULT_COLOR = '#4a6ee0';

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateLaser(value: unknown): LaserStroke | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== 'object') {
    throw new ValidationError('Presence laser must be an object or null.');
  }

  const read = (key: string): unknown => Reflect.get(value, key);
  const points = read('points');

  if (!Array.isArray(points) || points.length > 512) {
    throw new ValidationError('Presence laser points must be an array of at most 512 points.');
  }

  const id = read('id');
  const color = read('color');
  const width = read('width');
  const opacity = read('opacity');
  const trailDuration = read('trailDuration');
  const fadeDuration = read('fadeDuration');
  const done = read('done');

  if (
    typeof id !== 'string' ||
    id.length > 128 ||
    typeof color !== 'string' ||
    !COLOR_PATTERN.test(color) ||
    !finite(width) ||
    width <= 0 ||
    width > 100 ||
    !finite(opacity) ||
    opacity < 0 ||
    opacity > 1 ||
    !finite(trailDuration) ||
    trailDuration <= 0 ||
    trailDuration > 10_000 ||
    !finite(fadeDuration) ||
    fadeDuration < 0 ||
    fadeDuration > 10_000 ||
    typeof done !== 'boolean'
  ) {
    throw new ValidationError('Presence laser is invalid.');
  }

  return Object.freeze({
    id,
    color,
    width,
    opacity,
    trailDuration,
    fadeDuration,
    done,
    points: Object.freeze(
      points.map((point: unknown) => {
        const x: unknown =
          point !== null && typeof point === 'object' ? Reflect.get(point, 'x') : undefined;
        const y: unknown =
          point !== null && typeof point === 'object' ? Reflect.get(point, 'y') : undefined;
        const t: unknown =
          point !== null && typeof point === 'object' ? Reflect.get(point, 't') : undefined;

        if (!finite(x) || !finite(y) || !finite(t)) {
          throw new ValidationError('Presence laser points must contain finite x, y and t.');
        }

        return Object.freeze({ x, y, t });
      }),
    ),
  });
}

export function validatePresence(partial: unknown): Partial<PresenceState> {
  if (partial === null || typeof partial !== 'object' || Array.isArray(partial)) {
    throw new ValidationError('Presence updates must be objects.');
  }

  const result: Record<string, unknown> = {};

  for (const key of Object.keys(partial)) {
    if (!KEYS.includes(key as PresenceKey)) {
      throw new ValidationError(`Unknown presence property "${key}".`);
    }

    const value: unknown = Reflect.get(partial, key);

    switch (key) {
      case 'name':
        if (typeof value !== 'string' || value.length > 64) {
          throw new ValidationError('Presence name must be a string of at most 64 characters.');
        }

        result.name = value;
        break;
      case 'color':
        if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) {
          throw new ValidationError('Presence color is invalid.');
        }

        result.color = value;
        break;
      case 'cursor':
        if (value === null) {
          result.cursor = null;
        } else if (
          value !== undefined &&
          typeof value === 'object' &&
          finite(Reflect.get(value, 'x')) &&
          finite(Reflect.get(value, 'y'))
        ) {
          result.cursor = Object.freeze({
            x: Reflect.get(value, 'x'),
            y: Reflect.get(value, 'y'),
          });
        } else {
          throw new ValidationError('Presence cursor must contain finite x and y.');
        }

        break;
      case 'selection':
        if (
          !Array.isArray(value) ||
          value.length > 10_000 ||
          !value.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 256)
        ) {
          throw new ValidationError('Presence selection must be an array of element ids.');
        }

        result.selection = Object.freeze(value.map((id: string) => asElementId(id)));
        break;
      case 'viewport':
        if (value === null) {
          result.viewport = null;
        } else if (
          value !== undefined &&
          typeof value === 'object' &&
          ['x', 'y', 'zoom', 'width', 'height'].every((field) =>
            finite(Reflect.get(value, field)),
          ) &&
          (Reflect.get(value, 'zoom') as number) > 0
        ) {
          result.viewport = Object.freeze({
            x: Reflect.get(value, 'x'),
            y: Reflect.get(value, 'y'),
            zoom: Reflect.get(value, 'zoom'),
            width: Reflect.get(value, 'width'),
            height: Reflect.get(value, 'height'),
          });
        } else {
          throw new ValidationError('Presence viewport is invalid.');
        }

        break;
      case 'laser':
        result.laser = validateLaser(value);
        break;
      case 'data': {
        const data = cloneJsonObject(value, 'presence.data');

        if (JSON.stringify(data).length > 16_384) {
          throw new ValidationError('Presence data must be at most 16 KB.');
        }

        result.data = data;
        break;
      }
    }
  }

  return Object.freeze(result) as Partial<PresenceState>;
}

export class PresenceController {
  readonly api: PresenceApi;
  #localState: PresenceState = Object.freeze({});
  readonly #peers = new Map<string, PresenceEntry>();
  #tracking: PresenceTracking = Object.freeze({
    cursor: true,
    selection: true,
    viewport: true,
    laser: true,
  });
  #throttle = 0;
  #pendingChanged = new Set<PresenceKey>();
  #frame: unknown;
  #lastEmit = Number.NEGATIVE_INFINITY;
  #remoteOptions: PresenceRemoteOptions = Object.freeze({
    timeout: undefined,
    showCursors: true,
    showSelections: true,
    showViewports: false,
    showLasers: true,
    cursorInterpolation: 80,
    cursorIdleTimeout: 10_000,
  });
  readonly #cursorMovedAt = new Map<string, number>();
  #staleFrame: unknown;

  readonly #host: EditingHost<HostEditor>;
  readonly #overlays: OverlaysApi;
  readonly #clearRemotePreviews: (peerId: string) => void;

  constructor(
    host: EditingHost<HostEditor>,
    overlays: OverlaysApi,
    clearRemotePreviews: (peerId: string) => void,
  ) {
    this.#host = host;
    this.#overlays = overlays;
    this.#clearRemotePreviews = clearRemotePreviews;
    this.api = {
      setLocal: (partial) => this.#setLocal(validatePresence(partial)),
      local: () => this.#localState,
      onLocalChange: (listener) =>
        this.#host.editor.events.on('presence.change', (event) => {
          if (event.local && event.state !== undefined) {
            listener({ state: event.state, changed: event.changed });
          }
        }),
      configure: (options) => {
        if (options.track !== undefined) {
          this.#tracking = Object.freeze({
            ...this.#tracking,
            ...options.track,
          });
        }

        if (options.throttle !== undefined) {
          if (!finite(options.throttle) || options.throttle < 0) {
            throw new ValidationError('Presence throttle must be a non-negative number.');
          }

          this.#throttle = options.throttle;
        }
      },
      update: (peerId, partial) => this.#update(peerId, partial),
      remove: (peerId) => this.#remove(peerId),
      clear: () => {
        for (const peerId of [...this.#peers.keys()]) {
          this.#remove(peerId);
        }
      },
      get: (peerId) => this.#peers.get(peerId),
      list: () => [...this.#peers.values()],
      configureRemote: (options) => {
        if (
          options.cursorInterpolation !== undefined &&
          (!finite(options.cursorInterpolation) || options.cursorInterpolation < 0)
        ) {
          throw new ValidationError('Cursor interpolation must be a non-negative number.');
        }

        if (
          options.cursorIdleTimeout !== undefined &&
          (!finite(options.cursorIdleTimeout) || options.cursorIdleTimeout <= 0)
        ) {
          throw new ValidationError('Cursor idle timeout must be a positive number.');
        }

        this.#remoteOptions = Object.freeze({
          ...this.#remoteOptions,
          ...options,
        });

        for (const peerId of this.#peers.keys()) {
          this.#syncOverlays(peerId);
        }

        // The pending check was timed for the old timeout.
        if (this.#staleFrame !== undefined) {
          this.#host.scheduler.cancel(this.#staleFrame);
          this.#staleFrame = undefined;
        }

        this.#scheduleStaleCheck();
        return this.#remoteOptions;
      },
      subscribe: (listener) => this.#host.editor.events.on('presence.change', listener),
    };

    const events = this.#host.editor.events;
    events.on('pointer.move', (event) => {
      if (this.#tracking.cursor) {
        this.#setLocal({ cursor: { x: event.world.x, y: event.world.y } }, true);
      }
    });
    events.on('selection.change', (event) => {
      if (this.#tracking.selection) {
        this.#setLocal({ selection: event.selection });
      }
    });
    events.on('viewport.change', (event) => {
      if (this.#tracking.viewport) {
        const size = this.#host.editor.viewport.size();
        this.#setLocal({
          viewport: {
            ...event.viewport,
            width: size.width,
            height: size.height,
          },
        });
      }
    });
  }

  publishLaser(stroke: LaserStroke | null): void {
    if (this.#tracking.laser) {
      this.#setLocal({ laser: stroke });
    }
  }

  dispose(): void {
    for (const frame of [this.#frame, this.#staleFrame]) {
      if (frame !== undefined) {
        this.#host.scheduler.cancel(frame);
      }
    }

    this.#frame = undefined;
    this.#staleFrame = undefined;
    this.#peers.clear();
  }

  /** `immediate` emits in the current frame (pointer moves arrive inside one), like previews. */
  #setLocal(partial: Partial<PresenceState>, immediate = false): void {
    const keys = Object.keys(partial) as PresenceKey[];

    if (keys.length === 0) {
      return;
    }

    this.#localState = Object.freeze({ ...this.#localState, ...partial });
    keys.forEach((key) => this.#pendingChanged.add(key));

    if (immediate && this.#host.scheduler.now() - this.#lastEmit >= this.#throttle) {
      if (this.#frame !== undefined) {
        this.#host.scheduler.cancel(this.#frame);
        this.#frame = undefined;
      }

      this.#emitLocal();
      return;
    }

    this.#scheduleLocalEmit();
  }

  #emitLocal(): void {
    this.#lastEmit = this.#host.scheduler.now();
    const changed = [...this.#pendingChanged];
    this.#pendingChanged.clear();

    if (changed.length > 0) {
      this.#host.emit('presence.change', {
        peerId: 'local',
        state: this.#localState,
        local: true,
        changed,
      });
    }
  }

  #scheduleLocalEmit(): void {
    if (this.#frame !== undefined) {
      return;
    }

    this.#frame = this.#host.scheduler.request(() => {
      this.#frame = undefined;
      const now = this.#host.scheduler.now();

      if (now - this.#lastEmit < this.#throttle) {
        this.#scheduleLocalEmit();
        return;
      }

      this.#emitLocal();
    });
  }

  #update(peerId: string, partial: Partial<PresenceState>): void {
    if (!PEER_PATTERN.test(peerId) || peerId === 'local') {
      throw new ValidationError(`Invalid peer id "${peerId}".`);
    }

    let validated: Partial<PresenceState>;

    try {
      validated = validatePresence(partial);
    } catch (error) {
      this.#host.report(error, `presence:${peerId}`);
      return;
    }

    const previous = this.#peers.get(peerId)?.state ?? {};
    const laser = validated.laser === undefined ? undefined : this.#rebaseLaser(validated.laser);
    const state: PresenceState = Object.freeze({
      ...previous,
      ...validated,
      ...(laser === undefined ? {} : { laser }),
    });
    this.#peers.set(
      peerId,
      Object.freeze({ peerId, state, updatedAt: this.#host.scheduler.now() }),
    );

    if (validated.cursor !== undefined) {
      this.#cursorMovedAt.set(peerId, this.#overlays.now());
    }

    this.#syncOverlays(peerId);

    if (validated.laser !== undefined) {
      this.#host.emit('laser.change', {
        stroke: state.laser ?? undefined,
        local: false,
        peerId,
      });
    }

    this.#host.emit('presence.change', {
      peerId,
      state,
      local: false,
      changed: Object.keys(validated) as PresenceKey[],
    });
    this.#scheduleStaleCheck();
  }

  #rebaseLaser(stroke: LaserStroke | null): LaserStroke | null {
    if (stroke === null) {
      return null;
    }

    const last = stroke.points.at(-1);

    if (last === undefined) {
      return stroke;
    }

    const offset = this.#host.scheduler.now() - last.t;
    return Object.freeze({
      ...stroke,
      points: Object.freeze(
        stroke.points.map((point) => Object.freeze({ ...point, t: point.t + offset })),
      ),
    });
  }

  #remove(peerId: string): boolean {
    const existed = this.#peers.delete(peerId);
    this.#cursorMovedAt.delete(peerId);
    this.#overlays.clear({ owner: `presence:${peerId}` });
    this.#clearRemotePreviews(peerId);

    if (existed) {
      this.#host.emit('presence.change', {
        peerId,
        state: undefined,
        local: false,
        changed: [...KEYS],
      });
    }

    return existed;
  }

  #overlay(
    peerId: string,
    slot: string,
    kind: string,
    data: JsonObject | undefined,
    expiresAt?: number,
  ): void {
    const id = `presence:${peerId}:${slot}`;

    if (data === undefined) {
      this.#overlays.remove(id);
      return;
    }

    if (this.#overlays.get(id) === undefined) {
      this.#overlays.add({
        id,
        kind,
        owner: `presence:${peerId}`,
        band: kind === LASER_OVERLAY_KIND ? 'top' : 'above',
        data,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      });
    } else {
      this.#overlays.update(id, { data, expiresAt });
    }
  }

  /** The cursor glides from where it is drawn now to the new position. */
  #cursorData(
    peerId: string,
    cursor: { readonly x: number; readonly y: number },
    name: string,
    color: string,
  ): JsonObject {
    const duration = this.#remoteOptions.cursorInterpolation;
    const now = this.#overlays.now();
    const previous = this.#overlays.get(`presence:${peerId}:cursor`)?.data;
    const from = previous === undefined || duration === 0 ? undefined : cursorAt(previous, now);

    if (from === undefined || (from.x === cursor.x && from.y === cursor.y)) {
      return { x: cursor.x, y: cursor.y, name, color };
    }

    return {
      x: cursor.x,
      y: cursor.y,
      name,
      color,
      fromX: from.x,
      fromY: from.y,
      start: now,
      duration,
    };
  }

  #syncOverlays(peerId: string): void {
    const entry = this.#peers.get(peerId);

    if (entry === undefined) {
      return;
    }

    const { state } = entry;
    const name = state.name ?? peerId;
    const color = state.color ?? DEFAULT_COLOR;
    // An idle cursor expires; other presence updates must not bring it back.
    const idle = this.#remoteOptions.cursorIdleTimeout;
    const hidesAt =
      idle === undefined ? undefined : (this.#cursorMovedAt.get(peerId) ?? -Infinity) + idle;
    this.#overlay(
      peerId,
      'cursor',
      'core.cursor',
      this.#remoteOptions.showCursors &&
        state.cursor !== undefined &&
        state.cursor !== null &&
        (hidesAt === undefined || hidesAt > this.#overlays.now())
        ? this.#cursorData(peerId, state.cursor, name, color)
        : undefined,
      hidesAt,
    );
    this.#overlay(
      peerId,
      'selection',
      'core.remote-selection',
      this.#remoteOptions.showSelections &&
        state.selection !== undefined &&
        state.selection.length > 0
        ? { ids: [...state.selection], color }
        : undefined,
    );
    this.#overlay(
      peerId,
      'viewport',
      'core.remote-viewport',
      this.#remoteOptions.showViewports && state.viewport !== undefined && state.viewport !== null
        ? { ...state.viewport, color, name }
        : undefined,
    );
    const laser = state.laser;
    this.#overlay(
      peerId,
      'laser',
      LASER_OVERLAY_KIND,
      this.#remoteOptions.showLasers && laser !== undefined && laser !== null
        ? laserOverlayData(laser)
        : undefined,
      laser !== undefined && laser !== null && laser.done
        ? this.#host.scheduler.now() + laser.trailDuration + laser.fadeDuration
        : undefined,
    );
  }

  #scheduleStaleCheck(): void {
    const timeout = this.#remoteOptions.timeout;

    if (this.#staleFrame !== undefined || timeout === undefined || this.#peers.size === 0) {
      return;
    }

    const run = (): void => {
      this.#staleFrame = undefined;
      const now = this.#host.scheduler.now();

      for (const entry of [...this.#peers.values()]) {
        if (now - entry.updatedAt > timeout) {
          this.#remove(entry.peerId);
        }
      }

      this.#scheduleStaleCheck();
    };
    const delay = this.#host.scheduler.delay;

    if (delay === undefined) {
      this.#staleFrame = this.#host.scheduler.request(run);
      return;
    }

    // Wake when the oldest peer could go stale instead of polling every frame.
    let oldest = Number.POSITIVE_INFINITY;

    for (const entry of this.#peers.values()) {
      oldest = Math.min(oldest, entry.updatedAt);
    }

    const wait = oldest + timeout - this.#host.scheduler.now();
    this.#staleFrame = delay.call(this.#host.scheduler, run, Math.max(0, wait) + 1);
  }
}
