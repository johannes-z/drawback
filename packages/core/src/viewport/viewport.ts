import { AnimationCancelledError, NotFoundError, ValidationError, toError } from '../errors.js';
import { boxIntersects } from '../geometry/boxes.js';
import { applyMatrix, invertMatrix, viewportMatrix } from '../geometry/matrix.js';
import { isBoxValid } from '../scene/scene.js';
import { asElementId, type ElementId } from '../model/ids.js';
import type { Box, Point } from '../geometry/types.js';
import type {
  AnimationOptions,
  FrameScheduler,
  NavigationOptions,
  ViewportApi,
  ViewportChangeEvent,
  ViewportConstraints,
  ViewportSetOptions,
  ViewportSize,
  ViewportState,
  ZoomToBoundsOptions,
} from './types.js';

const ZOOM_STEPS = [
  0.1, 0.125, 0.15, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 30,
];

const DEFAULT_NAVIGATION: NavigationOptions = Object.freeze({
  wheel: 'pan',
  zoomModifier: 'mod',
  horizontalPanModifier: 'shift',
  middleButtonPan: true,
  spacePan: true,
  touchPan: true,
  pinchZoom: true,
});

interface ViewportControllerOptions {
  readonly frameScheduler?: FrameScheduler;
  readonly getContentBounds: () => Box | undefined;
  readonly getElementBounds: (id: ElementId) => Box | undefined;
  readonly emit: (event: ViewportChangeEvent) => void;
  readonly subscribe: (listener: (event: ViewportChangeEvent) => void) => () => void;
}

interface ActiveAnimation {
  readonly handle: { current: unknown };
  readonly reject: (error: Error) => void;
}

type ViewportConstraintsState = Required<
  Pick<ViewportConstraints, 'minZoom' | 'maxZoom' | 'allowPan' | 'allowZoom'>
> & {
  readonly bounds?: Box;
};

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sameState(left: ViewportState, right: ViewportState): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom;
}

function unionBoxes(boxes: readonly Box[]): Box | undefined {
  let result: Box | undefined;

  for (const box of boxes) {
    result =
      result === undefined
        ? box
        : {
            minX: Math.min(result.minX, box.minX),
            minY: Math.min(result.minY, box.minY),
            maxX: Math.max(result.maxX, box.maxX),
            maxY: Math.max(result.maxY, box.maxY),
          };
  }

  return result;
}

export function interpolateViewport(
  from: ViewportState,
  to: ViewportState,
  progress: number,
): ViewportState {
  if (progress <= 0) {
    return from;
  }

  if (progress >= 1) {
    return to;
  }

  const inverseFrom = 1 / from.zoom;
  const inverseTo = 1 / to.zoom;

  if (Math.abs(inverseFrom - inverseTo) <= Number.EPSILON * Math.max(inverseFrom, inverseTo)) {
    return {
      x: from.x + (to.x - from.x) * progress,
      y: from.y + (to.y - from.y) * progress,
      zoom: from.zoom + (to.zoom - from.zoom) * progress,
    };
  }

  const zoom = from.zoom * Math.pow(to.zoom / from.zoom, progress);
  const anchorX = (to.x - from.x) / (inverseFrom - inverseTo);
  const anchorY = (to.y - from.y) / (inverseFrom - inverseTo);
  const worldX = from.x + anchorX * inverseFrom;
  const worldY = from.y + anchorY * inverseFrom;
  return { x: worldX - anchorX / zoom, y: worldY - anchorY / zoom, zoom };
}

function defaultFrameScheduler(): FrameScheduler {
  const requestFrame = Reflect.get(globalThis, 'requestAnimationFrame');
  const cancelFrame = Reflect.get(globalThis, 'cancelAnimationFrame');
  const setTimeoutFunction = Reflect.get(globalThis, 'setTimeout');
  const clearTimeoutFunction = Reflect.get(globalThis, 'clearTimeout');
  const performanceObject = Reflect.get(globalThis, 'performance');
  const performanceNow =
    performanceObject !== null && typeof performanceObject === 'object'
      ? Reflect.get(performanceObject, 'now')
      : undefined;

  const now = (): number => {
    if (typeof performanceNow === 'function') {
      const value: unknown = Reflect.apply(performanceNow, performanceObject, []);

      if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
      }
    }

    return Date.now();
  };

  return {
    request(callback) {
      if (typeof requestFrame === 'function') {
        const handle: unknown = Reflect.apply(requestFrame, globalThis, [callback]);
        return { kind: 'frame', handle };
      }

      if (typeof setTimeoutFunction !== 'function') {
        throw new ValidationError('No frame scheduler or timer is available.');
      }

      const handle: unknown = Reflect.apply(setTimeoutFunction, globalThis, [
        () => callback(now()),
        16,
      ]);
      return { kind: 'timer', handle };
    },
    ...(typeof setTimeoutFunction === 'function'
      ? {
          delay(callback: () => void, ms: number) {
            const handle: unknown = Reflect.apply(setTimeoutFunction, globalThis, [callback, ms]);
            return { kind: 'timer', handle };
          },
        }
      : {}),
    cancel(handle) {
      if (handle === null || typeof handle !== 'object') {
        return;
      }

      const kind = Reflect.get(handle, 'kind');
      const value = Reflect.get(handle, 'handle');

      if (kind === 'frame' && typeof cancelFrame === 'function') {
        Reflect.apply(cancelFrame, globalThis, [value]);
      } else if (kind === 'timer' && typeof clearTimeoutFunction === 'function') {
        Reflect.apply(clearTimeoutFunction, globalThis, [value]);
      }
    },
    now,
  };
}

export class ViewportController {
  readonly api: ViewportApi;

  readonly #scheduler: FrameScheduler;
  readonly #getContentBounds: ViewportControllerOptions['getContentBounds'];
  readonly #getElementBounds: ViewportControllerOptions['getElementBounds'];
  readonly #publish: ViewportControllerOptions['emit'];
  readonly #subscribeToChanges: ViewportControllerOptions['subscribe'];
  #state: ViewportState = Object.freeze({ x: 0, y: 0, zoom: 1 });
  #dimensions: ViewportSize = Object.freeze({ width: 0, height: 0 });
  #constraints: ViewportConstraintsState = Object.freeze({
    minZoom: 0.1,
    maxZoom: 30,
    allowPan: true,
    allowZoom: true,
  });
  #navigationOptions: NavigationOptions = DEFAULT_NAVIGATION;
  #animation: ActiveAnimation | undefined;
  #disposed = false;

  constructor(options: ViewportControllerOptions) {
    this.#scheduler = options.frameScheduler ?? defaultFrameScheduler();
    this.#getContentBounds = options.getContentBounds;
    this.#getElementBounds = options.getElementBounds;
    this.#publish = options.emit;
    this.#subscribeToChanges = options.subscribe;
    this.api = this.#createApi();
  }

  dispose(): void {
    this.#disposed = true;
    this.#cancelAnimation(new AnimationCancelledError('The editor was disposed.'));
  }

  #createApi(): ViewportApi {
    const navigation = {
      get: () => this.#getNavigation(),
      set: (options: Partial<NavigationOptions>) => this.#setNavigation(options),
    };

    return {
      navigation,
      get: () => this.#get(),
      size: () => this.#size(),
      setSize: (size) => this.#setSize(size),
      set: (partial, options) => this.#set(partial, options),
      panBy: (dx, dy, options) => this.#panBy(dx, dy, options),
      zoomTo: (zoom, options) => this.#zoomTo(zoom, options),
      zoomBy: (factor, options) => this.#zoomBy(factor, options),
      zoomIn: (options) => this.#zoomStep(1, options),
      zoomOut: (options) => this.#zoomStep(-1, options),
      zoomToBounds: (bounds, options) => this.#zoomToBounds(bounds, options),
      zoomToFit: (options) => this.#zoomToFit(options),
      zoomToElements: (ids, options) => this.#zoomToElements(ids, options),
      centerOn: (target, options) => this.#centerOn(target, options),
      resetZoom: (options) => this.#zoomTo(1, options),
      screenToWorld: (point) => this.#screenToWorld(point),
      worldToScreen: (point) => this.#worldToScreen(point),
      visibleBounds: () => this.#visibleBounds(),
      isContentVisible: () => this.#isContentVisible(),
      setConstraints: (constraints) => this.#setConstraints(constraints),
      subscribe: (listener) => this.#subscribe(listener),
    };
  }

  #get(): ViewportState {
    this.#assertActive();
    return this.#state;
  }

  #size(): ViewportSize {
    this.#assertActive();
    return this.#dimensions;
  }

  #getNavigation(): NavigationOptions {
    this.#assertActive();
    return this.#navigationOptions;
  }

  #setSize(size: ViewportSize): void {
    this.#assertActive();

    if (
      !isFiniteNumber(size.width) ||
      !isFiniteNumber(size.height) ||
      size.width < 0 ||
      size.height < 0
    ) {
      throw new ValidationError('Viewport size must contain non-negative finite dimensions.');
    }

    if (this.#dimensions.width === size.width && this.#dimensions.height === size.height) {
      return;
    }

    this.#dimensions = Object.freeze({
      width: size.width,
      height: size.height,
    });
    const constrained = this.#constrain(this.#state, true);
    this.#applyState(constrained.state, 'resize', true);
  }

  #set(partial: Partial<ViewportState>, options: ViewportSetOptions = {}): Promise<void> {
    this.#assertActive();
    this.#cancelAnimation();
    const requested: ViewportState = {
      x: partial.x ?? this.#state.x,
      y: partial.y ?? this.#state.y,
      zoom: partial.zoom ?? this.#state.zoom,
    };
    this.#validateState(requested);
    const constrained = this.#constrain(requested, options.force ?? false);
    const reason = constrained.changed ? 'constraint' : (options.reason ?? 'api');

    if (options.animate !== undefined) {
      return this.#animateTo(constrained.state, options.animate, reason);
    }

    this.#applyState(constrained.state, reason);
    return Promise.resolve();
  }

  #panBy(
    dxScreen: number,
    dyScreen: number,
    options: {
      readonly force?: boolean;
      readonly reason?: 'api' | 'gesture';
    } = {},
  ): void {
    this.#assertActive();
    this.#cancelAnimation();
    this.#validateDelta(dxScreen, dyScreen);

    if (!this.#constraints.allowPan && !options.force) {
      return;
    }

    const zoom = this.#state.zoom;
    const requested = {
      x: this.#state.x - dxScreen / zoom,
      y: this.#state.y - dyScreen / zoom,
      zoom,
    };
    const constrained = this.#constrain(requested, options.force ?? false);
    this.#applyState(
      constrained.state,
      constrained.changed ? 'constraint' : (options.reason ?? 'api'),
    );
  }

  #zoomTo(
    zoom: number,
    options: ViewportSetOptions & { readonly around?: Point } = {},
  ): Promise<void> {
    this.#assertActive();
    this.#cancelAnimation();

    if (!isFiniteNumber(zoom) || zoom <= 0) {
      throw new ValidationError('Viewport zoom must be a positive finite number.');
    }

    if (!this.#constraints.allowZoom && !options.force) {
      return Promise.resolve();
    }

    const anchor = options.around ?? {
      x: this.#dimensions.width / 2,
      y: this.#dimensions.height / 2,
    };
    const worldAnchor = this.#screenToWorld(anchor);
    const clamped = clamp(zoom, this.#constraints.minZoom, this.#constraints.maxZoom);
    const requested = {
      x: worldAnchor.x - anchor.x / clamped,
      y: worldAnchor.y - anchor.y / clamped,
      zoom: clamped,
    };
    const constrained = this.#constrain(requested, options.force ?? false);
    const reason =
      constrained.changed || clamped !== zoom ? 'constraint' : (options.reason ?? 'api');

    if (options.animate !== undefined) {
      return this.#animateTo(constrained.state, options.animate, reason);
    }

    this.#applyState(constrained.state, reason);
    return Promise.resolve();
  }

  #zoomBy(
    factor: number,
    options: ViewportSetOptions & { readonly around?: Point } = {},
  ): Promise<void> {
    if (!isFiniteNumber(factor) || factor <= 0) {
      throw new ValidationError('Zoom factor must be a positive finite number.');
    }

    return this.#zoomTo(this.#state.zoom * factor, options);
  }

  #zoomStep(
    direction: -1 | 1,
    options: ViewportSetOptions & { readonly around?: Point } = {},
  ): Promise<void> {
    const currentIndex = ZOOM_STEPS.reduce(
      (nearest, value, index) =>
        Math.abs(Math.log(value / this.#state.zoom)) <
        Math.abs(Math.log((ZOOM_STEPS[nearest] ?? 1) / this.#state.zoom))
          ? index
          : nearest,
      0,
    );
    const nextIndex = clamp(currentIndex + direction, 0, ZOOM_STEPS.length - 1);
    return this.#zoomTo(ZOOM_STEPS[nextIndex] ?? 1, options);
  }

  #zoomToBounds(bounds: Box, options: ZoomToBoundsOptions = {}): Promise<void> {
    this.#assertActive();

    if (!isBoxValid(bounds)) {
      throw new ValidationError('Cannot fit an invalid world-space box.');
    }

    const padding = options.padding ?? 40;

    if (!isFiniteNumber(padding) || padding < 0) {
      throw new ValidationError('Viewport padding must be a non-negative finite number.');
    }

    const width = Math.max(0, bounds.maxX - bounds.minX);
    const height = Math.max(0, bounds.maxY - bounds.minY);
    const availableWidth = Math.max(1, this.#dimensions.width - 2 * padding);
    const availableHeight = Math.max(1, this.#dimensions.height - 2 * padding);
    const fitZoom = Math.min(
      width === 0 ? this.#constraints.maxZoom : availableWidth / width,
      height === 0 ? this.#constraints.maxZoom : availableHeight / height,
      options.maxZoom ?? this.#constraints.maxZoom,
    );
    const zoom = clamp(fitZoom, this.#constraints.minZoom, this.#constraints.maxZoom);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;

    return this.#set(
      {
        x: centerX - this.#dimensions.width / (2 * zoom),
        y: centerY - this.#dimensions.height / (2 * zoom),
        zoom,
      },
      options,
    );
  }

  #zoomToFit(options: ZoomToBoundsOptions = {}): Promise<void> {
    this.#assertActive();
    const bounds = this.#getContentBounds();
    return bounds === undefined ? Promise.resolve() : this.#zoomToBounds(bounds, options);
  }

  #zoomToElements(ids: readonly ElementId[], options: ZoomToBoundsOptions = {}): Promise<void> {
    this.#assertActive();
    const boxes = ids
      .map((id) => this.#getElementBounds(id))
      .filter((bounds): bounds is Box => bounds !== undefined);
    const bounds = unionBoxes(boxes);
    return bounds === undefined ? Promise.resolve() : this.#zoomToBounds(bounds, options);
  }

  #centerOn(target: Point | ElementId, options: ViewportSetOptions = {}): Promise<void> {
    let point: Point;

    if (typeof target === 'string') {
      const bounds = this.#getElementBounds(asElementId(target));

      if (bounds === undefined) {
        return Promise.reject(new NotFoundError(`Element "${target}" does not exist.`));
      }

      point = {
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
      };
    } else {
      point = target;
    }

    return this.#set(
      {
        x: point.x - this.#dimensions.width / (2 * this.#state.zoom),
        y: point.y - this.#dimensions.height / (2 * this.#state.zoom),
      },
      options,
    );
  }

  #screenToWorld(point: Point): Point {
    this.#assertActive();
    return applyMatrix(invertMatrix(viewportMatrix(this.#state)), point);
  }

  #worldToScreen(point: Point): Point {
    this.#assertActive();
    return applyMatrix(viewportMatrix(this.#state), point);
  }

  #visibleBounds(): Box {
    this.#assertActive();
    return {
      minX: this.#state.x,
      minY: this.#state.y,
      maxX: this.#state.x + this.#dimensions.width / this.#state.zoom,
      maxY: this.#state.y + this.#dimensions.height / this.#state.zoom,
    };
  }

  #isContentVisible(): boolean {
    this.#assertActive();
    const content = this.#getContentBounds();
    return content !== undefined && boxIntersects(content, this.#visibleBounds());
  }

  #setConstraints(constraints: ViewportConstraints): void {
    this.#assertActive();
    const bounds = Object.hasOwn(constraints, 'bounds')
      ? constraints.bounds
      : this.#constraints.bounds;
    const next: ViewportConstraintsState = {
      minZoom: constraints.minZoom ?? this.#constraints.minZoom,
      maxZoom: constraints.maxZoom ?? this.#constraints.maxZoom,
      allowPan: constraints.allowPan ?? this.#constraints.allowPan,
      allowZoom: constraints.allowZoom ?? this.#constraints.allowZoom,
      ...(bounds === undefined ? {} : { bounds }),
    };

    if (
      !isFiniteNumber(next.minZoom) ||
      !isFiniteNumber(next.maxZoom) ||
      next.minZoom <= 0 ||
      next.maxZoom < next.minZoom ||
      (next.bounds !== undefined && !isBoxValid(next.bounds))
    ) {
      throw new ValidationError('Viewport constraints are invalid.');
    }

    this.#constraints = Object.freeze(next);
    const constrained = this.#constrain(this.#state, true);
    this.#applyState(constrained.state, 'constraint');
  }

  #setNavigation(options: Partial<NavigationOptions>): NavigationOptions {
    this.#assertActive();
    const next = { ...this.#navigationOptions, ...options };

    if (
      !['pan', 'zoom'].includes(next.wheel) ||
      !['mod', 'ctrl', 'meta', 'none'].includes(next.zoomModifier) ||
      !['shift', 'alt', 'none'].includes(next.horizontalPanModifier) ||
      typeof next.middleButtonPan !== 'boolean' ||
      typeof next.spacePan !== 'boolean' ||
      typeof next.touchPan !== 'boolean' ||
      typeof next.pinchZoom !== 'boolean'
    ) {
      throw new ValidationError('Navigation options are invalid.');
    }

    this.#navigationOptions = Object.freeze(next);
    return this.#navigationOptions;
  }

  #subscribe(listener: (event: ViewportChangeEvent) => void): () => void {
    this.#assertActive();
    return this.#subscribeToChanges(listener);
  }

  #constrain(
    requested: ViewportState,
    force: boolean,
  ): { readonly state: ViewportState; readonly changed: boolean } {
    let x = requested.x;
    let y = requested.y;
    let zoom = requested.zoom;

    if (!force && !this.#constraints.allowPan) {
      x = this.#state.x;
      y = this.#state.y;
    }

    if (!force && !this.#constraints.allowZoom) {
      zoom = this.#state.zoom;
    }

    zoom = clamp(zoom, this.#constraints.minZoom, this.#constraints.maxZoom);

    const bounds = this.#constraints.bounds;

    if (bounds !== undefined) {
      const worldWidth = this.#dimensions.width / zoom;
      const worldHeight = this.#dimensions.height / zoom;
      x =
        worldWidth >= bounds.maxX - bounds.minX
          ? (bounds.minX + bounds.maxX - worldWidth) / 2
          : clamp(x, bounds.minX, bounds.maxX - worldWidth);
      y =
        worldHeight >= bounds.maxY - bounds.minY
          ? (bounds.minY + bounds.maxY - worldHeight) / 2
          : clamp(y, bounds.minY, bounds.maxY - worldHeight);
    }

    const state = Object.freeze({ x, y, zoom });
    return { state, changed: !sameState(state, requested) };
  }

  #applyState(
    state: ViewportState,
    reason: ViewportChangeEvent['reason'],
    forceNotify = false,
  ): void {
    if (sameState(this.#state, state) && !forceNotify) {
      return;
    }

    const previous = this.#state;
    this.#state = Object.freeze({ ...state });
    this.#publish(Object.freeze({ viewport: this.#state, previous, reason }));
  }

  #animateTo(
    target: ViewportState,
    options: AnimationOptions,
    reason: ViewportChangeEvent['reason'],
  ): Promise<void> {
    this.#cancelAnimation();
    const duration = options.duration ?? 250;

    if (!isFiniteNumber(duration) || duration < 0) {
      throw new ValidationError('Viewport animation duration must be non-negative.');
    }

    if (duration === 0 || sameState(this.#state, target)) {
      this.#applyState(target, reason);
      return Promise.resolve();
    }

    const from = this.#state;
    const start = this.#scheduler.now();

    return new Promise<void>((resolve, reject) => {
      const animation: ActiveAnimation = {
        handle: { current: undefined },
        reject,
      };
      this.#animation = animation;
      const fail = (error: unknown): void => {
        if (this.#animation === animation) {
          this.#animation = undefined;
        }

        reject(toError(error));
      };

      const tick = (): void => {
        if (this.#animation !== animation || this.#disposed) {
          return;
        }

        try {
          const progress = clamp((this.#scheduler.now() - start) / duration, 0, 1);
          const easedValue = options.easing?.(progress) ?? progress;
          const eased = Number.isFinite(easedValue) ? clamp(easedValue, 0, 1) : progress;
          const state = interpolateViewport(from, target, eased);
          this.#applyState(this.#constrain(state, true).state, reason);

          if (progress >= 1) {
            this.#animation = undefined;
            resolve();
            return;
          }

          animation.handle.current = this.#scheduler.request(tick);
        } catch (error) {
          fail(error);
        }
      };

      try {
        animation.handle.current = this.#scheduler.request(tick);
      } catch (error) {
        fail(error);
      }
    });
  }

  #cancelAnimation(error = new AnimationCancelledError()): void {
    const animation = this.#animation;

    if (animation === undefined) {
      return;
    }

    this.#animation = undefined;
    if (animation.handle.current !== undefined) {
      this.#scheduler.cancel(animation.handle.current);
    }

    animation.reject(error);
  }

  #validateState(state: ViewportState): void {
    if (
      !isFiniteNumber(state.x) ||
      !isFiniteNumber(state.y) ||
      !isFiniteNumber(state.zoom) ||
      state.zoom <= 0
    ) {
      throw new ValidationError(
        'Viewport state must contain finite coordinates and positive zoom.',
      );
    }
  }

  #validateDelta(dx: number, dy: number): void {
    if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) {
      throw new ValidationError('Viewport pan deltas must be finite.');
    }
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new ValidationError('The viewport has been disposed.');
    }
  }
}

export function createDefaultFrameScheduler(): FrameScheduler {
  return defaultFrameScheduler();
}
