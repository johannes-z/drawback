import { NotFoundError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import { cloneJsonObject, deepFreeze } from '../model/json.js';
import type { JsonObject } from '../model/types.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  events: 'on';
}>;

export type OverlaySpace = 'world' | 'screen';
export type OverlayBand = 'below-selection' | 'selection' | 'above' | 'top';

export interface OverlayInput {
  readonly id?: string;
  readonly kind: string;
  readonly space?: OverlaySpace;
  readonly band?: OverlayBand;
  readonly data?: JsonObject;
  readonly owner?: string;
  readonly expiresAt?: number;
}

export interface OverlayUpdate {
  readonly space?: OverlaySpace;
  readonly band?: OverlayBand;
  readonly data?: JsonObject;
  readonly expiresAt?: number | undefined;
}

export interface Overlay {
  readonly id: string;
  readonly kind: string;
  readonly space: OverlaySpace;
  readonly band: OverlayBand;
  readonly data: JsonObject;
  readonly owner?: string;
  readonly expiresAt?: number;
  readonly sequence: number;
}

export interface OverlayHandle {
  readonly id: string;
  update(update: OverlayUpdate): void;
  remove(): void;
}

export interface OverlayFilter {
  readonly kind?: string;
  readonly owner?: string;
}

export interface OverlayChangeEvent {
  readonly ids: readonly string[];
}

export interface OverlaysApi {
  add(input: OverlayInput): OverlayHandle;
  update(id: string, update: OverlayUpdate): void;
  get(id: string): Overlay | undefined;
  list(filter?: OverlayFilter): readonly Overlay[];
  remove(id: string): boolean;
  clear(filter?: OverlayFilter): number;
  now(): number;
  subscribe(listener: (event: OverlayChangeEvent) => void): () => void;
}

const BANDS = new Set<OverlayBand>(['below-selection', 'selection', 'above', 'top']);
const MAX_OVERLAYS = 10_000;
/** Expiries further off than this wait on a timer instead of polling every frame. */
const EXPIRY_TIMER_MIN = 50;
const KIND_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

function matches(overlay: Overlay, filter: OverlayFilter | undefined): boolean {
  return (
    (filter?.kind === undefined || overlay.kind === filter.kind) &&
    (filter?.owner === undefined || overlay.owner === filter.owner)
  );
}

export class OverlayController {
  readonly api: OverlaysApi;
  readonly #overlays = new Map<string, Overlay>();
  #sequence = 0;
  #expiryFrame: unknown;
  #expiryAt = Number.NEGATIVE_INFINITY;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.api = {
      add: (input) => this.#add(input),
      update: (id, update) => this.#update(id, update),
      get: (id) => this.#overlays.get(id),
      list: (filter) => [...this.#overlays.values()].filter((overlay) => matches(overlay, filter)),
      remove: (id) => this.#remove([id]) > 0,
      clear: (filter) =>
        this.#remove(
          [...this.#overlays.values()]
            .filter((overlay) => matches(overlay, filter))
            .map((overlay) => overlay.id),
        ),
      now: () => this.#host.scheduler.now(),
      subscribe: (listener) => this.#host.editor.events.on('overlay.change', listener),
    };
  }

  dispose(): void {
    if (this.#expiryFrame !== undefined) {
      this.#host.scheduler.cancel(this.#expiryFrame);
      this.#expiryFrame = undefined;
    }

    this.#overlays.clear();
  }

  #add(input: OverlayInput): OverlayHandle {
    if (!KIND_PATTERN.test(input.kind)) {
      throw new ValidationError(`Overlay kind "${input.kind}" must be namespaced.`);
    }

    if (this.#overlays.size >= MAX_OVERLAYS) {
      throw new ValidationError(`At most ${MAX_OVERLAYS} overlays can exist at once.`);
    }

    const id = input.id ?? this.#host.nextId();

    if (this.#overlays.has(id)) {
      throw new ValidationError(`Overlay "${id}" already exists.`);
    }

    this.#sequence += 1;
    const overlay = this.#build(
      {
        id,
        kind: input.kind,
        space: input.space ?? 'world',
        band: input.band ?? 'above',
        data: {},
        sequence: this.#sequence,
        ...(input.owner === undefined ? {} : { owner: input.owner }),
      },
      {
        data: input.data ?? {},
        ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
      },
    );
    this.#overlays.set(id, overlay);
    this.#changed([id]);
    return {
      id,
      update: (update) => this.#update(id, update),
      remove: () => {
        this.#remove([id]);
      },
    };
  }

  #build(base: Overlay, update: OverlayUpdate): Overlay {
    const band = update.band ?? base.band;
    const space = update.space ?? base.space;

    if (!BANDS.has(band) || (space !== 'world' && space !== 'screen')) {
      throw new ValidationError('Overlay band or space is invalid.');
    }

    const expiresAt = Object.hasOwn(update, 'expiresAt') ? update.expiresAt : base.expiresAt;

    if (expiresAt !== undefined && !Number.isFinite(expiresAt)) {
      throw new ValidationError('Overlay expiresAt must be a finite timestamp.');
    }

    const { expiresAt: _previous, ...rest } = base;
    return deepFreeze({
      ...rest,
      band,
      space,
      data: update.data === undefined ? base.data : cloneJsonObject(update.data, 'overlay.data'),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    });
  }

  #update(id: string, update: OverlayUpdate): void {
    const current = this.#overlays.get(id);

    if (current === undefined) {
      throw new NotFoundError(`Overlay "${id}" does not exist.`);
    }

    this.#overlays.set(id, this.#build(current, update));
    this.#changed([id]);
  }

  #remove(ids: readonly string[]): number {
    const removed = ids.filter((id) => this.#overlays.delete(id));

    if (removed.length > 0) {
      this.#host.emit('overlay.change', { ids: removed });
    }

    return removed.length;
  }

  #changed(ids: readonly string[]): void {
    this.#host.emit('overlay.change', { ids });
    this.#scheduleExpiry();
  }

  /** Wakes at the earliest expiry: a timer when far off, otherwise the next frame. */
  #scheduleExpiry(): void {
    let earliest = Number.POSITIVE_INFINITY;

    for (const overlay of this.#overlays.values()) {
      if (overlay.expiresAt !== undefined && overlay.expiresAt < earliest) {
        earliest = overlay.expiresAt;
      }
    }

    if (this.#expiryFrame !== undefined && this.#expiryAt <= earliest) {
      return;
    }

    if (this.#expiryFrame !== undefined) {
      this.#host.scheduler.cancel(this.#expiryFrame);
      this.#expiryFrame = undefined;
    }

    if (earliest === Number.POSITIVE_INFINITY) {
      return;
    }

    const run = (): void => {
      this.#expiryFrame = undefined;
      const now = this.#host.scheduler.now();
      this.#remove(
        [...this.#overlays.values()]
          .filter((overlay) => overlay.expiresAt !== undefined && overlay.expiresAt <= now)
          .map((overlay) => overlay.id),
      );
      this.#scheduleExpiry();
    };
    const now = this.#host.scheduler.now();
    const delay = this.#host.scheduler.delay;

    if (delay !== undefined && earliest - now > EXPIRY_TIMER_MIN) {
      this.#expiryAt = earliest;
      this.#expiryFrame = delay.call(this.#host.scheduler, run, earliest - now);
    } else {
      this.#expiryAt = now;
      this.#expiryFrame = this.#host.scheduler.request(run);
    }
  }
}
