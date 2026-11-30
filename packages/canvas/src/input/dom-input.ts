import type { AnyEditor, Modifiers, Platform, Point, PointerSample } from '@drawback/core';

interface GestureLike extends Event {
  readonly scale?: number;
  readonly clientX?: number;
  readonly clientY?: number;
}

const EDITABLE_TAGS = new Set(['input', 'textarea', 'select']);

export function detectPlatform(): Platform {
  const navigatorObject = Reflect.get(globalThis, 'navigator');

  if (navigatorObject === null || typeof navigatorObject !== 'object') {
    return 'other';
  }

  const userAgentData = Reflect.get(navigatorObject, 'userAgentData');
  const platformValue =
    (userAgentData !== null && typeof userAgentData === 'object'
      ? Reflect.get(userAgentData, 'platform')
      : undefined) ?? Reflect.get(navigatorObject, 'platform');
  const platform = typeof platformValue === 'string' ? platformValue.toLowerCase() : '';

  if (platform.includes('mac') || platform.includes('iphone') || platform.includes('ipad')) {
    return 'mac';
  }

  if (platform.includes('win')) {
    return 'windows';
  }

  if (platform.includes('linux') || platform.includes('android')) {
    return 'linux';
  }

  return 'other';
}

function closest(target: EventTarget | null, selector: string): boolean {
  if (target === null || typeof target !== 'object') {
    return false;
  }

  const method = Reflect.get(target, 'closest');
  return typeof method === 'function' && Reflect.apply(method, target, [selector]) !== null;
}

function isEditableTarget(target: EventTarget | null, root: HTMLElement): boolean {
  if (target === null || target === root || typeof target !== 'object') {
    return false;
  }

  const tag = Reflect.get(target, 'tagName');
  return (
    Reflect.get(target, 'isContentEditable') === true ||
    (typeof tag === 'string' && EDITABLE_TAGS.has(tag.toLowerCase()))
  );
}

function isInteractiveView(target: EventTarget | null): boolean {
  return closest(target, '[data-canvas-interactive="true"]');
}

function modifiers(event: MouseEvent | KeyboardEvent | WheelEvent): Partial<Modifiers> {
  return { shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey };
}

function pointerType(type: string): 'mouse' | 'pen' | 'touch' {
  return type === 'pen' || type === 'touch' ? type : 'mouse';
}

export function attachInput(
  editor: AnyEditor,
  root: HTMLElement,
  clientToScreen: (clientX: number, clientY: number) => Point,
): () => void {
  const activePointers = new Set<number>();
  let gestureCenter: Point | undefined;

  const samples = (event: PointerEvent): readonly PointerSample[] | undefined => {
    if (typeof event.getCoalescedEvents !== 'function') {
      return undefined;
    }

    const coalesced = event.getCoalescedEvents();

    if (coalesced.length <= 1) {
      return undefined;
    }

    return coalesced.map((sample) => ({
      screen: clientToScreen(sample.clientX, sample.clientY),
      pressure: sample.pressure,
      timestamp: sample.timeStamp,
    }));
  };

  const dispatchPointer = (
    event: PointerEvent,
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  ): boolean => {
    const coalesced = type === 'pointermove' ? samples(event) : undefined;
    return editor.input.dispatch({
      type,
      pointerId: event.pointerId,
      pointerType: pointerType(event.pointerType),
      isPrimary: event.isPrimary,
      button: event.button,
      buttons: event.buttons,
      screen: clientToScreen(event.clientX, event.clientY),
      pressure: event.pressure,
      tiltX: event.tiltX,
      tiltY: event.tiltY,
      modifiers: modifiers(event),
      timestamp: event.timeStamp,
      ...(coalesced === undefined ? {} : { samples: coalesced }),
    }).handled;
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (isInteractiveView(event.target)) {
      return;
    }

    root.focus({ preventScroll: true });
    activePointers.add(event.pointerId);

    root.setPointerCapture(event.pointerId);

    if (dispatchPointer(event, 'pointerdown')) {
      event.preventDefault();
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!activePointers.has(event.pointerId) && isInteractiveView(event.target)) {
      return;
    }

    if (dispatchPointer(event, 'pointermove') && activePointers.has(event.pointerId)) {
      event.preventDefault();
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!activePointers.delete(event.pointerId)) {
      return;
    }

    if (dispatchPointer(event, 'pointerup')) {
      event.preventDefault();
    }

    if (root.hasPointerCapture(event.pointerId)) {
      root.releasePointerCapture(event.pointerId);
    }
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (activePointers.delete(event.pointerId)) {
      dispatchPointer(event, 'pointercancel');
    }
  };

  const onWheel = (event: WheelEvent): void => {
    if (isInteractiveView(event.target)) {
      return;
    }

    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? root.clientHeight
          : 1;
    const handled = editor.input.dispatch({
      type: 'wheel',
      screen: clientToScreen(event.clientX, event.clientY),
      deltaX: event.deltaX * unit,
      deltaY: event.deltaY * unit,
      modifiers: modifiers(event),
      timestamp: event.timeStamp,
    }).handled;

    if (handled) {
      event.preventDefault();
    }
  };

  const onKey = (event: KeyboardEvent): void => {
    if (isEditableTarget(event.target, root) || event.isComposing) {
      return;
    }

    const handled = editor.input.dispatch({
      type: event.type === 'keydown' ? 'keydown' : 'keyup',
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      modifiers: modifiers(event),
      timestamp: event.timeStamp,
    }).handled;

    if (handled) {
      event.preventDefault();
    }
  };

  const onBlur = (event: FocusEvent): void => {
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) {
      return;
    }

    editor.input.dispatch({ type: 'blur', timestamp: event.timeStamp });
  };

  const onGesture = (event: Event): void => {
    const gesture = event as GestureLike;

    if (event.type === 'gesturestart') {
      gestureCenter = clientToScreen(gesture.clientX ?? 0, gesture.clientY ?? 0);
    }

    const center = gestureCenter ?? { x: root.clientWidth / 2, y: root.clientHeight / 2 };
    const type =
      event.type === 'gesturestart'
        ? 'pinchstart'
        : event.type === 'gestureend'
          ? 'pinchend'
          : 'pinchchange';
    const handled = editor.input.dispatch({
      type,
      center,
      scale: typeof gesture.scale === 'number' ? gesture.scale : 1,
    }).handled;

    if (handled) {
      event.preventDefault();
    }

    if (type === 'pinchend') {
      gestureCenter = undefined;
    }
  };

  const applyCursor = (): void => {
    root.style.cursor = editor.input.cursor();
  };

  const stopCursor = editor.events.on('cursor.change', applyCursor);
  applyCursor();

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', onPointerUp);
  root.addEventListener('pointercancel', onPointerCancel);
  root.addEventListener('lostpointercapture', onPointerCancel);
  root.addEventListener('wheel', onWheel, { passive: false });
  root.addEventListener('keydown', onKey);
  root.addEventListener('keyup', onKey);
  root.addEventListener('blur', onBlur);
  root.addEventListener('gesturestart', onGesture, { passive: false });
  root.addEventListener('gesturechange', onGesture, { passive: false });
  root.addEventListener('gestureend', onGesture);

  return () => {
    stopCursor();
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('pointermove', onPointerMove);
    root.removeEventListener('pointerup', onPointerUp);
    root.removeEventListener('pointercancel', onPointerCancel);
    root.removeEventListener('lostpointercapture', onPointerCancel);
    root.removeEventListener('wheel', onWheel);
    root.removeEventListener('keydown', onKey);
    root.removeEventListener('keyup', onKey);
    root.removeEventListener('blur', onBlur);
    root.removeEventListener('gesturestart', onGesture);
    root.removeEventListener('gesturechange', onGesture);
    root.removeEventListener('gestureend', onGesture);
    activePointers.clear();
    root.style.cursor = '';
  };
}
