import type { AnyEditor } from '../editor.js';
import { ValidationError } from '../errors.js';
import type { Point } from '../geometry/types.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { CommandsApi } from '../commands/commands.js';
import type { InteractionsApi } from '../interactions/interactions.js';
import type { PointerSession } from '../model/elements.js';
import type { ElementRecord } from '../model/types.js';
import type { SelectionApi, SelectionHandle } from '../selection/selection.js';
import type { ToolController } from '../tools/tools.js';
import { projectOnSegment } from '../geometry/curves.js';
import { distance } from '../geometry/shapes.js';
import type { Keymap } from './keymap.js';
import { startHandleSession } from './handle-sessions.js';
import type {
  CanvasBlurEvent,
  CanvasInputEvent,
  CanvasKeyEvent,
  CanvasPinchEvent,
  CanvasPointerEvent,
  CanvasWheelEvent,
  InputApi,
  InputDispatchResult,
  InputEnabledOptions,
  InputSettings,
  Modifiers,
  PinchEventInput,
  PointerEventInput,
  PointerState,
  ToolPointerEvent,
  KeyEventInput,
  WheelEventInput,
} from './types.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{
  elements: 'definitionOf' | 'get' | 'hitTest' | 'isKnown';
  permissions: 'can';
  transform: 'eligible';
  viewport: true;
}>;
/** Handed to extensions: element interaction hooks receive the full editor. */
type ExtensionEditor = AnyEditor;

type Owner =
  | { readonly kind: 'pan' }
  | { readonly kind: 'pinch' }
  | { readonly kind: 'tool' }
  | { readonly kind: 'session'; readonly session: PointerSession }
  | { readonly kind: 'ignored' };

interface PointerTrack {
  readonly down: CanvasPointerEvent;
  last: CanvasPointerEvent;
  owner: Owner;
  dragging: boolean;
}

interface PinchState {
  distance: number;
  zoom: number;
  midpoint: Point;
}

interface ClickRecord {
  readonly time: number;
  readonly screen: Point;
  readonly pointerType: string;
}

const NOT_HANDLED: InputDispatchResult = Object.freeze({ handled: false });
const HANDLED: InputDispatchResult = Object.freeze({ handled: true });

function midpoint(left: Point, right: Point): Point {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

export class InputController {
  readonly api: InputApi;
  readonly keymap: Keymap;
  readonly #tracks = new Map<number, PointerTrack>();
  #spaceDown = false;
  #enabledOptions: InputEnabledOptions = Object.freeze({
    shortcuts: true,
    pointer: true,
    wheel: true,
    touch: true,
  });
  #inputSettings: InputSettings = Object.freeze({
    dragThreshold: 3,
    doubleClickTime: 400,
    doubleClickDistance: 6,
    nudge: 1,
    nudgeLarge: 5,
  });
  #pointerState: PointerState | undefined;
  #currentCursor = 'default';
  #hoverCursor: string | undefined;
  #hoveredHandle: string | undefined;
  #pinch: PinchState | undefined;
  #gesturePinch: { readonly zoom: number } | undefined;
  #lastClick: ClickRecord | undefined;
  #pointerFrame: unknown;
  #pendingPointerMove: PointerState | undefined;

  #pointSessions:
    ((handle: SelectionHandle, down: ToolPointerEvent) => PointerSession | undefined) | undefined;

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;
  readonly #tools: ToolController;
  readonly #selection: SelectionApi;
  readonly #interactions: InteractionsApi;
  readonly #commands: CommandsApi;

  constructor(
    host: EditingHost<HostEditor, ExtensionEditor>,
    tools: ToolController,
    selection: SelectionApi,
    interactions: InteractionsApi,
    commands: CommandsApi,
    keymap: Keymap,
  ) {
    this.#host = host;
    this.#tools = tools;
    this.#selection = selection;
    this.#interactions = interactions;
    this.#commands = commands;
    this.keymap = keymap;
    this.api = {
      keymap: this.keymap.api,
      platform: host.platform,
      dispatch: (event) => this.#dispatch(event),
      setEnabled: (options) => {
        this.#enabledOptions = Object.freeze({
          ...this.#enabledOptions,
          ...options,
        });
        return this.#enabledOptions;
      },
      enabled: () => this.#enabledOptions,
      configure: (settings) => this.#configure(settings),
      settings: () => this.#inputSettings,
      pointer: () => this.#pointerState,
      cursor: () => this.#currentCursor,
      hoveredHandle: () => this.#hoveredHandle,
      isSpacePressed: () => this.#spaceDown,
    };
  }

  dispose(): void {
    if (this.#pointerFrame !== undefined) {
      this.#host.scheduler.cancel(this.#pointerFrame);
    }

    this.#tracks.clear();
  }

  handleInteractionCancel(): void {
    for (const track of this.#tracks.values()) {
      if (track.owner.kind === 'tool') {
        this.#callTool('onCancel');
        track.owner = { kind: 'ignored' };
      } else if (track.owner.kind === 'session') {
        try {
          track.owner.session.onCancel?.();
        } catch (error) {
          this.#host.report(error, 'pointer session cancel');
        }

        track.owner = { kind: 'ignored' };
      }
    }
  }

  refreshCursor(): void {
    const panning = [...this.#tracks.values()].some((track) => track.owner.kind === 'pan');
    const next = panning
      ? 'grabbing'
      : this.#spaceDown
        ? 'grab'
        : (this.#hoverCursor ?? this.#tools.cursor());

    if (next !== this.#currentCursor) {
      const previous = this.#currentCursor;
      this.#currentCursor = next;
      this.#host.emit('cursor.change', { cursor: next, previous });
    }
  }

  #configure(settings: Partial<InputSettings>): InputSettings {
    const next = { ...this.#inputSettings, ...settings };

    if (
      Object.values(next).some(
        (value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0,
      )
    ) {
      throw new ValidationError('Input settings must be non-negative finite numbers.');
    }

    this.#inputSettings = Object.freeze(next);
    return this.#inputSettings;
  }

  #dispatch(input: CanvasInputEvent): InputDispatchResult {
    switch (input.type) {
      case 'pointerdown':
      case 'pointermove':
      case 'pointerup':
      case 'pointercancel':
        return this.#handlePointer(this.#normalizePointer(input));
      case 'keydown':
      case 'keyup':
        return this.#handleKey(this.#normalizeKey(input));
      case 'wheel':
        return this.#handleWheel(this.#normalizeWheel(input));
      case 'pinchstart':
      case 'pinchchange':
      case 'pinchend':
        return this.#handlePinch(this.#normalizePinch(input));
      case 'blur':
        return this.#handleBlur(input);
    }
  }

  #modifiers(partial: Partial<Modifiers> | undefined): Modifiers {
    const ctrl = partial?.ctrl ?? false;
    const meta = partial?.meta ?? false;
    return {
      shift: partial?.shift ?? false,
      alt: partial?.alt ?? false,
      ctrl,
      meta,
      mod: partial?.mod ?? (this.#host.platform === 'mac' ? meta : ctrl),
    };
  }

  #now(timestamp: number | undefined): number {
    return timestamp ?? this.#host.scheduler.now();
  }

  #normalizePointer(input: PointerEventInput): CanvasPointerEvent {
    return {
      type: input.type,
      pointerId: input.pointerId,
      pointerType: input.pointerType,
      isPrimary: input.isPrimary ?? true,
      button: input.button,
      buttons:
        input.buttons ??
        (input.type === 'pointerdown' || input.type === 'pointermove'
          ? 1 << Math.max(0, input.button)
          : 0),
      screen: input.screen,
      world: input.world ?? this.#host.editor.viewport.screenToWorld(input.screen),
      pressure: input.pressure ?? 0.5,
      tiltX: input.tiltX ?? 0,
      tiltY: input.tiltY ?? 0,
      modifiers: this.#modifiers(input.modifiers),
      timestamp: this.#now(input.timestamp),
      ...(input.samples === undefined ? {} : { samples: input.samples }),
    };
  }

  #normalizeKey(input: KeyEventInput): CanvasKeyEvent {
    return {
      type: input.type,
      key: input.key,
      code: input.code ?? '',
      repeat: input.repeat ?? false,
      modifiers: this.#modifiers(input.modifiers),
      timestamp: this.#now(input.timestamp),
    };
  }

  #normalizeWheel(input: WheelEventInput): CanvasWheelEvent {
    return {
      ...input,
      modifiers: this.#modifiers(input.modifiers),
      timestamp: this.#now(input.timestamp),
    };
  }

  #normalizePinch(input: PinchEventInput): CanvasPinchEvent {
    return { ...input, timestamp: this.#now(input.timestamp) };
  }

  #toolEvent(event: CanvasPointerEvent, track: PointerTrack | undefined): ToolPointerEvent {
    return {
      ...event,
      origin: track?.down ?? event,
      dragging: track?.dragging ?? false,
    };
  }

  #handlePointer(event: CanvasPointerEvent): InputDispatchResult {
    if (
      !this.#enabledOptions.pointer ||
      (event.pointerType === 'touch' && !this.#enabledOptions.touch)
    ) {
      return NOT_HANDLED;
    }

    this.#updatePointerState(event);

    switch (event.type) {
      case 'pointerdown':
        return this.#pointerDown(event);
      case 'pointermove':
        return this.#pointerMove(event);
      case 'pointerup':
        return this.#pointerUp(event);
      case 'pointercancel':
        return this.#pointerCancel(event);
    }
  }

  #updatePointerState(event: CanvasPointerEvent): void {
    this.#pointerState = Object.freeze({
      screen: event.screen,
      world: event.world,
      pointerType: event.pointerType,
      buttons: event.buttons,
    });

    if (event.type !== 'pointermove') {
      return;
    }

    this.#pendingPointerMove = this.#pointerState;

    if (this.#pointerFrame === undefined) {
      this.#pointerFrame = this.#host.scheduler.request(() => {
        this.#pointerFrame = undefined;
        const pending = this.#pendingPointerMove;
        this.#pendingPointerMove = undefined;

        if (pending !== undefined) {
          this.#host.emit('pointer.move', {
            ...pending,
            timestamp: this.#host.scheduler.now(),
          });
        }
      });
    }
  }

  #touchTracks(): PointerTrack[] {
    return [...this.#tracks.values()].filter((track) => track.down.pointerType === 'touch');
  }

  #pointerDown(event: CanvasPointerEvent): InputDispatchResult {
    const navigation = this.#host.editor.viewport.navigation.get();

    if (event.pointerType === 'touch') {
      const touches = this.#touchTracks();

      if (touches.length >= 1 && (navigation.pinchZoom || navigation.touchPan)) {
        this.#interactions.cancel();

        for (const track of touches) {
          track.owner = { kind: 'pinch' };
        }

        const first = touches[0];
        this.#tracks.set(event.pointerId, {
          down: event,
          last: event,
          owner: { kind: 'pinch' },
          dragging: true,
        });

        if (first !== undefined) {
          this.#pinch = {
            distance: Math.max(1, distance(first.last.screen, event.screen)),
            zoom: this.#host.editor.viewport.get().zoom,
            midpoint: midpoint(first.last.screen, event.screen),
          };
        }

        return HANDLED;
      }
    }

    const track: PointerTrack = {
      down: event,
      last: event,
      owner: { kind: 'ignored' },
      dragging: false,
    };
    this.#tracks.set(event.pointerId, track);

    if (
      (navigation.middleButtonPan && event.button === 1) ||
      (navigation.spacePan && this.#spaceDown && event.button === 0)
    ) {
      track.owner = { kind: 'pan' };
      this.refreshCursor();
      return HANDLED;
    }

    const tool = this.#tools.activeDefinition();
    const toolEvent = this.#toolEvent(event, track);

    if (tool.selection === true && event.button === 0) {
      const handle = this.#hitHandle(event);

      if (handle !== undefined) {
        const session = startHandleSession(
          {
            editor: this.#host.extensionEditor,
            selection: this.#selection,
            interactions: this.#interactions,
            toolId: () => this.#tools.activeDefinition().id,
            pointSessions: this.#pointSessions,
            report: (error, context) => this.#host.report(error, context),
          },
          handle,
          toolEvent,
        );

        if (session !== undefined) {
          track.owner = { kind: 'session', session };
          return HANDLED;
        }
      }

      const elementSession = this.#elementPointerDown(toolEvent);

      if (elementSession !== undefined) {
        track.owner = elementSession;
        return HANDLED;
      }
    }

    let result: 'consume' | 'pass' | void = undefined;

    try {
      result = tool.onPointerDown?.(toolEvent, this.#tools.context());
    } catch (error) {
      this.#host.report(error, `tool onPointerDown:${tool.id}`);
      result = 'consume';
    }

    if (result === 'pass') {
      if (event.button === 0) {
        track.owner = { kind: 'pan' };
        this.refreshCursor();
        return HANDLED;
      }

      this.#tracks.delete(event.pointerId);
      return NOT_HANDLED;
    }

    track.owner = { kind: 'tool' };
    return HANDLED;
  }

  #pointerMove(event: CanvasPointerEvent): InputDispatchResult {
    const track = this.#tracks.get(event.pointerId);

    if (track === undefined) {
      this.#updateHover(event);
      const tool = this.#tools.activeDefinition();

      if (tool.onHover !== undefined) {
        try {
          tool.onHover(this.#toolEvent(event, undefined), this.#tools.context());
        } catch (error) {
          this.#host.report(error, `tool onHover:${tool.id}`);
        }
      }

      return NOT_HANDLED;
    }

    const previous = track.last;
    track.last = event;

    if (
      !track.dragging &&
      distance(event.screen, track.down.screen) > this.#inputSettings.dragThreshold
    ) {
      track.dragging = true;
    }

    switch (track.owner.kind) {
      case 'pan':
        this.#host.editor.viewport.panBy(
          event.screen.x - previous.screen.x,
          event.screen.y - previous.screen.y,
          {
            reason: 'gesture',
          },
        );
        return HANDLED;
      case 'pinch':
        this.#movePinch();
        return HANDLED;
      case 'session':
        this.#callSession(track.owner.session, 'onPointerMove', this.#toolEvent(event, track));
        return HANDLED;
      case 'tool':
        this.#callToolPointer('onPointerMove', this.#toolEvent(event, track));
        return HANDLED;
      case 'ignored':
        return HANDLED;
    }
  }

  #pointerUp(event: CanvasPointerEvent): InputDispatchResult {
    const track = this.#tracks.get(event.pointerId);

    if (track === undefined) {
      return NOT_HANDLED;
    }

    track.last = event;
    this.#tracks.delete(event.pointerId);
    const toolEvent = this.#toolEvent(event, track);

    switch (track.owner.kind) {
      case 'pan':
        this.refreshCursor();
        break;
      case 'pinch':
        this.#endPinch();
        break;
      case 'session':
        this.#callSession(track.owner.session, 'onPointerUp', toolEvent);
        break;
      case 'tool':
        this.#callToolPointer('onPointerUp', toolEvent);
        break;
      case 'ignored':
        break;
    }

    if (!track.dragging && track.owner.kind !== 'pinch' && event.button === 0) {
      this.#registerClick(toolEvent);
    }

    this.#updateHover(event);
    return HANDLED;
  }

  #pointerCancel(event: CanvasPointerEvent): InputDispatchResult {
    const track = this.#tracks.get(event.pointerId);

    if (track === undefined) {
      return NOT_HANDLED;
    }

    this.#tracks.delete(event.pointerId);

    if (track.owner.kind === 'pinch') {
      this.#endPinch();
    } else if (track.owner.kind === 'session' || track.owner.kind === 'tool') {
      const owner = track.owner;
      track.owner = { kind: 'ignored' };

      if (!this.#interactions.cancel()) {
        if (owner.kind === 'session') {
          this.#callSession(owner.session, 'onCancel');
        } else {
          this.#callTool('onCancel');
        }
      }
    }

    this.refreshCursor();
    return HANDLED;
  }

  #registerClick(event: ToolPointerEvent): void {
    const previous = this.#lastClick;
    const isDouble =
      previous !== undefined &&
      previous.pointerType === event.pointerType &&
      event.timestamp - previous.time <= this.#inputSettings.doubleClickTime &&
      distance(previous.screen, event.screen) <= this.#inputSettings.doubleClickDistance;

    if (!isDouble) {
      this.#lastClick = {
        time: event.timestamp,
        screen: event.screen,
        pointerType: event.pointerType,
      };
      return;
    }

    this.#lastClick = undefined;
    const tool = this.#tools.activeDefinition();

    if (tool.selection === true) {
      const element = this.#hitElement(event.world);
      const definition =
        element === undefined ? undefined : this.#host.editor.elements.definitionOf(element.type);

      if (
        element !== undefined &&
        definition?.interactions?.onDoubleClick !== undefined &&
        this.#host.editor.permissions.can('core.interact', element.id)
      ) {
        try {
          const result = definition.interactions.onDoubleClick(element, event, {
            editor: this.#host.extensionEditor,
          });

          if (result !== 'pass') {
            return;
          }
        } catch (error) {
          this.#host.report(error, `element onDoubleClick:${element.type}`);
          return;
        }
      }
    }

    this.#callToolPointer('onDoubleClick', event);
  }

  #hitElement(world: Point): ElementRecord | undefined {
    const editor = this.#host.editor;
    const id = editor.elements.hitTest(world, {
      includeLocked: false,
      selectedIds: this.#selection.get(),
    })[0];
    return id === undefined ? undefined : editor.elements.get(id);
  }

  #elementPointerDown(event: ToolPointerEvent): Owner | undefined {
    const editor = this.#host.editor;
    const element = this.#hitElement(event.world);

    if (
      element === undefined ||
      !editor.elements.isKnown(element.type) ||
      !editor.permissions.can('core.interact', element.id)
    ) {
      return undefined;
    }

    const hook = editor.elements.definitionOf(element.type)?.interactions?.onPointerDown;

    if (hook === undefined) {
      return undefined;
    }

    try {
      const result = hook(element, event, { editor: this.#host.extensionEditor });

      if (result === undefined || result === 'pass') {
        return undefined;
      }

      return result === 'consume' ? { kind: 'ignored' } : { kind: 'session', session: result };
    } catch (error) {
      this.#host.report(error, `element onPointerDown:${element.type}`);
      return { kind: 'ignored' };
    }
  }

  setPointSessions(
    factory:
      ((handle: SelectionHandle, down: ToolPointerEvent) => PointerSession | undefined) | undefined,
  ): void {
    this.#pointSessions = factory;
  }

  /** Knobs win within `handleSize`; sides hit within half that distance of the side. */
  #hitHandle(event: CanvasPointerEvent): SelectionHandle | undefined {
    const zoom = this.#host.editor.viewport.get().zoom;
    const radius = this.#selection.options().handleSize / zoom;
    const handles = this.#selection.handles();
    const nearest = (
      measure: (handle: SelectionHandle) => number | undefined,
      limit: number,
    ): SelectionHandle | undefined => {
      let best: SelectionHandle | undefined;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const handle of handles) {
        const d = measure(handle);

        if (d !== undefined && d <= limit && d < bestDistance) {
          best = handle;
          bestDistance = d;
        }
      }

      return best;
    };

    return (
      nearest(
        (handle) =>
          handle.span === undefined ? distance(handle.position, event.world) : undefined,
        radius,
      ) ??
      nearest(
        (handle) =>
          handle.span === undefined
            ? undefined
            : distance(projectOnSegment(event.world, ...handle.span).point, event.world),
        radius / 2,
      )
    );
  }

  #updateHover(event: CanvasPointerEvent): void {
    const tool = this.#tools.activeDefinition();
    const handle =
      tool.selection === true && this.#tracks.size === 0 ? this.#hitHandle(event) : undefined;
    const hovered =
      handle === undefined && tool.selection === true && this.#tracks.size === 0
        ? this.#hitElement(event.world)
        : undefined;
    const movable =
      hovered !== undefined &&
      this.#selection.isSelectable(hovered.id) &&
      this.#host.editor.transform.eligible([hovered.id], 'move').length > 0;
    this.#hoverCursor = handle?.cursor ?? (movable ? 'move' : undefined);
    this.refreshCursor();
    const hoveredHandle = event.pointerType === 'touch' ? undefined : handle?.id;

    if (hoveredHandle !== this.#hoveredHandle) {
      this.#hoveredHandle = hoveredHandle;
      this.#host.emit('handle.hover', { id: hoveredHandle });
    }
  }

  #movePinch(): void {
    const touches = this.#touchTracks();
    const first = touches[0];
    const second = touches[1];
    const navigation = this.#host.editor.viewport.navigation.get();

    if (first === undefined || second === undefined || this.#pinch === undefined) {
      return;
    }

    const nextMidpoint = midpoint(first.last.screen, second.last.screen);

    if (navigation.touchPan) {
      this.#host.editor.viewport.panBy(
        nextMidpoint.x - this.#pinch.midpoint.x,
        nextMidpoint.y - this.#pinch.midpoint.y,
        {
          reason: 'gesture',
        },
      );
    }

    if (navigation.pinchZoom) {
      void this.#host.editor.viewport.zoomTo(
        this.#pinch.zoom * (distance(first.last.screen, second.last.screen) / this.#pinch.distance),
        { around: nextMidpoint, reason: 'gesture' },
      );
    }

    this.#pinch.midpoint = nextMidpoint;
  }

  #endPinch(): void {
    const touches = this.#touchTracks();
    const first = touches[0];
    const second = touches[1];

    if (first !== undefined && second !== undefined) {
      this.#pinch = {
        distance: Math.max(1, distance(first.last.screen, second.last.screen)),
        zoom: this.#host.editor.viewport.get().zoom,
        midpoint: midpoint(first.last.screen, second.last.screen),
      };
      return;
    }

    this.#pinch = undefined;

    for (const track of touches) {
      track.owner = { kind: 'ignored' };
    }
  }

  #handleKey(event: CanvasKeyEvent): InputDispatchResult {
    const navigation = this.#host.editor.viewport.navigation.get();

    if (event.key === ' ' || event.code === 'Space') {
      if (!navigation.spacePan) {
        return NOT_HANDLED;
      }

      this.#spaceDown = event.type === 'keydown';
      this.refreshCursor();
      return HANDLED;
    }

    if (event.type === 'keyup') {
      return NOT_HANDLED;
    }

    const tool = this.#tools.activeDefinition();

    if (tool.selection === true) {
      const ids = this.#selection.get();
      const firstId = ids[0];
      const only =
        ids.length === 1 && firstId !== undefined
          ? this.#host.editor.elements.get(firstId)
          : undefined;
      const hook =
        only === undefined
          ? undefined
          : this.#host.editor.elements.definitionOf(only.type)?.interactions?.onKeyDown;

      if (only !== undefined && hook !== undefined) {
        try {
          if (
            (hook(only, event, { editor: this.#host.extensionEditor }) ?? 'consume') === 'consume'
          ) {
            return HANDLED;
          }
        } catch (error) {
          this.#host.report(error, `element onKeyDown:${only.type}`);
          return HANDLED;
        }
      }
    }

    if (tool.onKeyDown !== undefined) {
      try {
        if (tool.onKeyDown(event, this.#tools.context()) === 'consume') {
          return HANDLED;
        }
      } catch (error) {
        this.#host.report(error, `tool onKeyDown:${tool.id}`);
        return HANDLED;
      }
    }

    if (!this.#enabledOptions.shortcuts) {
      return NOT_HANDLED;
    }

    for (const binding of this.keymap.match(event)) {
      if (event.repeat && !binding.repeat) {
        continue;
      }

      if (binding.when !== undefined && !binding.when({ event })) {
        continue;
      }

      if (
        !this.#commands.has(binding.commandId) ||
        !this.#commands.canExecute(binding.commandId, binding.args)
      ) {
        continue;
      }

      try {
        this.#commands.execute(binding.commandId, binding.args);
      } catch (error) {
        this.#host.report(error, `command ${binding.commandId}`);
      }

      return HANDLED;
    }

    return NOT_HANDLED;
  }

  #handleWheel(event: CanvasWheelEvent): InputDispatchResult {
    if (!this.#enabledOptions.wheel) {
      return NOT_HANDLED;
    }

    const viewport = this.#host.editor.viewport;
    const navigation = viewport.navigation.get();
    const zoomModifier =
      navigation.zoomModifier === 'mod'
        ? event.modifiers.mod
        : navigation.zoomModifier === 'ctrl'
          ? event.modifiers.ctrl
          : navigation.zoomModifier === 'meta'
            ? event.modifiers.meta
            : false;

    if ((navigation.wheel === 'zoom' || zoomModifier) && navigation.pinchZoom) {
      void viewport.zoomBy(Math.exp(-event.deltaY * 0.002), {
        around: event.screen,
        reason: 'gesture',
      });
      return HANDLED;
    }

    let deltaX = event.deltaX;
    let deltaY = event.deltaY;

    if (
      deltaX === 0 &&
      ((navigation.horizontalPanModifier === 'shift' && event.modifiers.shift) ||
        (navigation.horizontalPanModifier === 'alt' && event.modifiers.alt))
    ) {
      deltaX = deltaY;
      deltaY = 0;
    }

    viewport.panBy(-deltaX, -deltaY, { reason: 'gesture' });
    return HANDLED;
  }

  #handlePinch(event: CanvasPinchEvent): InputDispatchResult {
    const viewport = this.#host.editor.viewport;

    if (!viewport.navigation.get().pinchZoom) {
      return NOT_HANDLED;
    }

    if (event.type === 'pinchstart') {
      this.#gesturePinch = { zoom: viewport.get().zoom };
      return HANDLED;
    }

    if (event.type === 'pinchend') {
      this.#gesturePinch = undefined;
      return HANDLED;
    }

    if (this.#gesturePinch !== undefined && Number.isFinite(event.scale) && event.scale > 0) {
      void viewport.zoomTo(this.#gesturePinch.zoom * event.scale, {
        around: event.center,
        reason: 'gesture',
      });
    }

    return HANDLED;
  }

  #handleBlur(_event: CanvasBlurEvent): InputDispatchResult {
    this.#spaceDown = false;

    if (this.#tracks.size > 0) {
      this.#interactions.cancel();
      this.#tracks.clear();
    }

    this.#pinch = undefined;
    this.refreshCursor();
    return HANDLED;
  }

  #callSession(
    session: PointerSession,
    hook: 'onPointerMove' | 'onPointerUp' | 'onCancel',
    event?: ToolPointerEvent,
  ): void {
    try {
      if (hook === 'onCancel') {
        session.onCancel?.();
      } else if (event !== undefined) {
        session[hook]?.(event);
      }
    } catch (error) {
      this.#host.report(error, `pointer session ${hook}`);
    }
  }

  #callToolPointer(
    hook: 'onPointerMove' | 'onPointerUp' | 'onDoubleClick',
    event: ToolPointerEvent,
  ): void {
    const tool = this.#tools.activeDefinition();

    try {
      tool[hook]?.(event, this.#tools.context());
    } catch (error) {
      this.#host.report(error, `tool ${hook}:${tool.id}`);
    }
  }

  #callTool(hook: 'onCancel'): void {
    const tool = this.#tools.activeDefinition();

    try {
      tool[hook]?.(this.#tools.context());
    } catch (error) {
      this.#host.report(error, `tool ${hook}:${tool.id}`);
    }
  }
}
