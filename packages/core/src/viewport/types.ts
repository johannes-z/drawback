import type { ElementId } from '../model/ids.js';
import type { Box, Point } from '../geometry/types.js';

export interface ViewportState {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface ViewportChangeEvent {
  readonly viewport: ViewportState;
  readonly previous: ViewportState;
  readonly reason: 'api' | 'gesture' | 'resize' | 'constraint';
}

export interface AnimationOptions {
  readonly duration?: number;
  readonly easing?: (progress: number) => number;
}

export interface ViewportConstraints {
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly bounds?: Box | undefined;
  readonly allowPan?: boolean;
  readonly allowZoom?: boolean;
}

export interface NavigationOptions {
  readonly wheel: 'pan' | 'zoom';
  readonly zoomModifier: 'mod' | 'ctrl' | 'meta' | 'none';
  readonly horizontalPanModifier: 'shift' | 'alt' | 'none';
  readonly middleButtonPan: boolean;
  readonly spacePan: boolean;
  readonly touchPan: boolean;
  readonly pinchZoom: boolean;
}

export interface ViewportActionOptions {
  readonly animate?: AnimationOptions;
  readonly force?: boolean;
}

export interface ViewportSetOptions extends ViewportActionOptions {
  readonly reason?: 'api' | 'gesture';
}

export interface ZoomToBoundsOptions extends ViewportActionOptions {
  readonly padding?: number;
  readonly maxZoom?: number;
}

export interface ViewportNavigationApi {
  get(): NavigationOptions;
  set(options: Partial<NavigationOptions>): NavigationOptions;
}

export interface ViewportApi {
  readonly navigation: ViewportNavigationApi;
  get(): ViewportState;
  size(): ViewportSize;
  setSize(size: ViewportSize): void;
  set(partial: Partial<ViewportState>, options?: ViewportSetOptions): Promise<void>;
  panBy(
    dxScreen: number,
    dyScreen: number,
    options?: { readonly force?: boolean; readonly reason?: 'api' | 'gesture' },
  ): void;
  zoomTo(zoom: number, options?: ViewportSetOptions & { readonly around?: Point }): Promise<void>;
  zoomBy(factor: number, options?: ViewportSetOptions & { readonly around?: Point }): Promise<void>;
  zoomIn(options?: ViewportSetOptions & { readonly around?: Point }): Promise<void>;
  zoomOut(options?: ViewportSetOptions & { readonly around?: Point }): Promise<void>;
  zoomToBounds(bounds: Box, options?: ZoomToBoundsOptions): Promise<void>;
  zoomToFit(options?: ZoomToBoundsOptions): Promise<void>;
  zoomToElements(ids: readonly ElementId[], options?: ZoomToBoundsOptions): Promise<void>;
  centerOn(target: Point | ElementId, options?: ViewportSetOptions): Promise<void>;
  resetZoom(options?: ViewportSetOptions): Promise<void>;
  screenToWorld(point: Point): Point;
  worldToScreen(point: Point): Point;
  visibleBounds(): Box;
  isContentVisible(): boolean;
  setConstraints(constraints: ViewportConstraints): void;
  subscribe(listener: (event: ViewportChangeEvent) => void): () => void;
}

export interface FrameScheduler {
  request(callback: (timestamp: number) => void): unknown;
  /** Runs `callback` after `ms`; schedulers without it are polled every frame instead. */
  delay?(callback: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  now(): number;
}
