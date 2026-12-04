import type { Point } from '../geometry/types.js';

export type Platform = 'mac' | 'windows' | 'linux' | 'other';

export interface Modifiers {
  readonly shift: boolean;
  readonly alt: boolean;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly mod: boolean;
}

export type PointerKind = 'mouse' | 'pen' | 'touch';

export interface PointerSample {
  readonly screen: Point;
  readonly pressure: number;
  readonly timestamp: number;
}

export interface CanvasPointerEvent {
  readonly type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';
  readonly pointerId: number;
  readonly pointerType: PointerKind;
  readonly isPrimary: boolean;
  readonly button: number;
  readonly buttons: number;
  readonly screen: Point;
  readonly world: Point;
  readonly pressure: number;
  readonly tiltX: number;
  readonly tiltY: number;
  readonly modifiers: Modifiers;
  readonly timestamp: number;
  readonly samples?: readonly PointerSample[];
}

export interface CanvasKeyEvent {
  readonly type: 'keydown' | 'keyup';
  readonly key: string;
  readonly code: string;
  readonly repeat: boolean;
  readonly modifiers: Modifiers;
  readonly timestamp: number;
}

export interface CanvasWheelEvent {
  readonly type: 'wheel';
  readonly screen: Point;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly modifiers: Modifiers;
  readonly timestamp: number;
}

export interface CanvasPinchEvent {
  readonly type: 'pinchstart' | 'pinchchange' | 'pinchend';
  readonly center: Point;
  readonly scale: number;
  readonly timestamp: number;
}

export interface CanvasBlurEvent {
  readonly type: 'blur';
  readonly timestamp: number;
}

export type PointerEventInput = Omit<
  CanvasPointerEvent,
  'world' | 'modifiers' | 'pressure' | 'tiltX' | 'tiltY' | 'isPrimary' | 'buttons' | 'timestamp'
> &
  Partial<
    Pick<
      CanvasPointerEvent,
      'world' | 'pressure' | 'tiltX' | 'tiltY' | 'isPrimary' | 'buttons' | 'timestamp'
    >
  > & { readonly modifiers?: Partial<Modifiers> };

export type KeyEventInput = Omit<CanvasKeyEvent, 'modifiers' | 'repeat' | 'timestamp' | 'code'> &
  Partial<Pick<CanvasKeyEvent, 'repeat' | 'timestamp' | 'code'>> & {
    readonly modifiers?: Partial<Modifiers>;
  };

export type WheelEventInput = Omit<CanvasWheelEvent, 'modifiers' | 'timestamp'> &
  Partial<Pick<CanvasWheelEvent, 'timestamp'>> & { readonly modifiers?: Partial<Modifiers> };

export type PinchEventInput = Omit<CanvasPinchEvent, 'timestamp'> &
  Partial<Pick<CanvasPinchEvent, 'timestamp'>>;

export type CanvasInputEvent =
  PointerEventInput | KeyEventInput | WheelEventInput | PinchEventInput | CanvasBlurEvent;

export interface ToolPointerEvent extends CanvasPointerEvent {
  readonly origin: CanvasPointerEvent;
  readonly dragging: boolean;
}

export interface InputDispatchResult {
  readonly handled: boolean;
}

export interface InputEnabledOptions {
  readonly shortcuts: boolean;
  readonly pointer: boolean;
  readonly wheel: boolean;
  readonly touch: boolean;
}

export interface InputSettings {
  readonly dragThreshold: number;
  readonly doubleClickTime: number;
  readonly doubleClickDistance: number;
  readonly nudge: number;
  readonly nudgeLarge: number;
}

export interface PointerState {
  readonly screen: Point;
  readonly world: Point;
  readonly pointerType: PointerKind;
  readonly buttons: number;
}

export interface PointerMoveEvent extends PointerState {
  readonly timestamp: number;
}

export interface CursorChangeEvent {
  readonly cursor: string;
  readonly previous: string;
}

export interface HandleHoverEvent {
  /** Id of the selection handle under the mouse or pen. */
  readonly id: string | undefined;
}

export interface KeyBindingOptions {
  readonly args?: unknown;
  readonly when?: (context: KeyBindingContext) => boolean;
  readonly repeat?: boolean;
}

export interface KeyBindingContext {
  readonly event: CanvasKeyEvent;
}

export interface KeyBinding {
  readonly shortcut: string;
  readonly commandId: string;
  readonly args?: unknown;
  readonly repeat: boolean;
  readonly when?: (context: KeyBindingContext) => boolean;
}

export interface KeymapConflict {
  readonly shortcut: string;
  readonly commandIds: readonly string[];
}

export interface KeymapApi {
  bind(shortcut: string, commandId: string, options?: KeyBindingOptions): () => void;
  unbind(shortcutOrCommandId: string): number;
  list(): readonly KeyBinding[];
  conflicts(): readonly KeymapConflict[];
  match(event: CanvasKeyEvent): readonly KeyBinding[];
}

export interface InputApi {
  readonly keymap: KeymapApi;
  readonly platform: Platform;
  dispatch(event: CanvasInputEvent): InputDispatchResult;
  setEnabled(options: Partial<InputEnabledOptions>): InputEnabledOptions;
  enabled(): InputEnabledOptions;
  configure(settings: Partial<InputSettings>): InputSettings;
  settings(): InputSettings;
  pointer(): PointerState | undefined;
  cursor(): string;
  /** Id of the selection handle under the mouse or pen. */
  hoveredHandle(): string | undefined;
  isSpacePressed(): boolean;
}
