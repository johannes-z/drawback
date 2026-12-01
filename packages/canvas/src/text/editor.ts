import {
  applyMatrix,
  elementMatrix,
  multiplyMatrix,
  type Editor,
  type ElementDefinition,
  type ElementRecord,
  type ElementTextLayout,
  type Matrix2D,
  toError,
} from '@drawback/core';

export interface TextEditorView {
  /** Mounts, positions or removes the textarea for the current session. */
  sync(): void;
  element(): HTMLTextAreaElement | undefined;
  dispose(): void;
}

function matrixCss(matrix: Matrix2D): string {
  return `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.e},${matrix.f})`;
}

function translation(x: number, y: number): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
}

const EDITOR_STYLE: Partial<CSSStyleDeclaration> = {
  position: 'absolute',
  left: '0',
  top: '0',
  margin: '0',
  padding: '0',
  border: '0',
  outline: 'none',
  resize: 'none',
  overflow: 'hidden',
  background: 'transparent',
  transformOrigin: '0 0',
  pointerEvents: 'auto',
  letterSpacing: '0',
  wordSpacing: '0',
  fontKerning: 'normal',
  textIndent: '0',
  textTransform: 'none',
  tabSize: '4',
  boxSizing: 'content-box',
  zIndex: '1000000',
};

/** Native `<textarea>` over the text so IME, layouts, clipboard and spellcheck just work. */
export function createTextEditor<Definitions extends readonly ElementDefinition[]>(
  editor: Editor<Definitions>,
  layer: HTMLElement,
  focusReturn: HTMLElement,
  /** CSS filter matching the scene canvases, so the text looks as it will once drawn. */
  filter: () => string,
): TextEditorView {
  const document = layer.ownerDocument;
  let textarea: HTMLTextAreaElement | undefined;
  let sessionId: string | undefined;
  let composing = false;
  const cleanups: (() => void)[] = [];

  const push = (): void => {
    if (textarea === undefined || editor.text.editing() === undefined) {
      return;
    }

    editor.text.update(textarea.value, {
      selectionStart: textarea.selectionStart,
      selectionEnd: textarea.selectionEnd,
      composing,
    });
  };

  const commit = (): void => {
    if (editor.text.editing() !== undefined) {
      try {
        editor.text.stopEditing({ commit: true });
      } catch (error) {
        editor.events.reportError(toError(error), 'text editor');
      }
    }
  };

  const unmount = (): void => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }

    const hadFocus = textarea !== undefined && document.activeElement === textarea;
    textarea?.remove();
    textarea = undefined;
    sessionId = undefined;
    composing = false;

    if (hadFocus) {
      focusReturn.focus({ preventScroll: true });
    }
  };

  const mount = (): HTMLTextAreaElement => {
    const element = document.createElement('textarea');
    element.dataset.testid = 'text-editor';
    element.spellcheck = true;
    element.wrap = 'soft';
    element.dir = 'auto';
    element.setAttribute('autocapitalize', 'off');
    element.setAttribute('autocomplete', 'off');
    Object.assign(element.style, EDITOR_STYLE);
    const listen = <Name extends keyof HTMLElementEventMap>(
      name: Name,
      handler: (event: HTMLElementEventMap[Name]) => void,
    ): void => {
      element.addEventListener(name, handler);
      cleanups.push(() => element.removeEventListener(name, handler));
    };

    listen('input', () => push());
    listen('compositionstart', () => {
      composing = true;
      push();
    });
    listen('compositionend', () => {
      composing = false;
      push();
    });
    listen('select', () => push());
    listen('keydown', (event) => {
      event.stopPropagation();

      if (event.isComposing || composing) {
        return;
      }

      const mod = isMac() ? event.metaKey : event.ctrlKey;

      if (event.key === 'Escape' || (event.key === 'Enter' && mod)) {
        event.preventDefault();
        commit();
      }
    });
    listen('keyup', (event) => event.stopPropagation());
    listen('pointerdown', (event) => event.stopPropagation());
    listen('blur', () => {
      if (textarea === element) {
        commit();
      }
    });
    layer.append(element);
    return element;
  };

  const recordOf = (): ElementRecord | undefined => {
    const session = editor.text.editing();

    if (session === undefined) {
      return undefined;
    }

    return (
      editor.interactions.preview(session.elementId) ??
      editor.interactions.effective(session.elementId)
    );
  };

  const place = (
    element: HTMLTextAreaElement,
    record: ElementRecord,
    text: ElementTextLayout,
  ): void => {
    const camera = editor.viewport.get();
    const view: Matrix2D = {
      a: camera.zoom,
      b: 0,
      c: 0,
      d: camera.zoom,
      e: -camera.x * camera.zoom,
      f: -camera.y * camera.zoom,
    };
    const local = elementMatrix(record);
    const width = text.box.maxX - text.box.minX;
    const height = Math.max(text.layout.height, text.layout.lineHeight);
    let matrix: Matrix2D;

    if (text.placement === 'path') {
      const center = applyMatrix(local, {
        x: (text.box.minX + text.box.maxX) / 2,
        y: (text.box.minY + text.box.maxY) / 2,
      });
      matrix = multiplyMatrix(view, translation(center.x - width / 2, center.y - height / 2));
    } else {
      const flip: Matrix2D = {
        a: record.flipX ? -1 : 1,
        b: 0,
        c: 0,
        d: record.flipY ? -1 : 1,
        e: record.flipX ? 2 * text.box.minX + width : 0,
        f: record.flipY ? 2 * text.box.minY + height : 0,
      };
      matrix = multiplyMatrix(
        multiplyMatrix(view, local),
        multiplyMatrix(flip, translation(text.box.minX, text.box.minY)),
      );
    }

    const auto = text.target === 'text' && readSizing(record) === 'auto';
    const lineHeight = text.layout.lineHeight;
    element.style.font = text.css;
    element.style.lineHeight = `${lineHeight}px`;
    element.style.color = text.color;
    element.style.caretColor = text.color;
    element.style.filter = filter();
    element.style.textAlign = text.align;
    element.style.whiteSpace = auto || text.placement === 'path' ? 'pre' : 'pre-wrap';
    element.style.overflowWrap = 'anywhere';
    element.style.wordBreak = 'normal';
    element.style.width = `${Math.max(width, 1) + (auto || text.placement === 'path' ? lineHeight : 0)}px`;
    element.style.height = `${height}px`;
    element.style.transform = matrixCss(matrix);
  };

  const sync = (): void => {
    const session = editor.text.editing();

    if (session === undefined) {
      if (textarea !== undefined) {
        unmount();
      }

      return;
    }

    if (sessionId !== session.id) {
      unmount();
      textarea = mount();
      sessionId = session.id;
      textarea.value = session.value;
      textarea.setAttribute('aria-label', session.target === 'label' ? 'Edit label' : 'Edit text');
      const language = document.documentElement.lang;

      if (language !== '') {
        textarea.lang = language;
      }

      const element = textarea;
      const record = recordOf();
      const text = record === undefined ? undefined : editor.text.layoutOf(record);

      if (record !== undefined && text !== undefined) {
        place(element, record, text);
      }

      const focus = (): void => {
        if (textarea !== element) {
          return;
        }

        element.focus({ preventScroll: true });
        element.setSelectionRange(session.selectionStart, session.selectionEnd);
      };
      const family = record?.style?.fontFamily;
      const waitFor =
        typeof family === 'string' && editor.fonts.status(family) === 'loading'
          ? Promise.race([
              editor.fonts.load(family),
              new Promise((resolve) => setTimeout(resolve, editor.text.settings().fontWaitTimeout)),
            ])
          : undefined;

      focus();

      if (waitFor !== undefined) {
        void waitFor.then(() => {
          focus();
          sync();
        });
      }

      return;
    }

    if (textarea !== undefined && !composing && textarea.value !== session.value) {
      textarea.value = session.value;
    }

    const record = recordOf();
    const text = record === undefined ? undefined : editor.text.layoutOf(record);

    if (textarea !== undefined && record !== undefined && text !== undefined) {
      place(textarea, record, text);
    }
  };

  return {
    sync,
    element: () => textarea,
    dispose: () => unmount(),
  };
}

function readSizing(record: ElementRecord): 'auto' | 'fixed' {
  const props = record.props;
  return props !== null &&
    typeof props === 'object' &&
    !Array.isArray(props) &&
    Reflect.get(props, 'sizing') === 'fixed'
    ? 'fixed'
    : 'auto';
}
