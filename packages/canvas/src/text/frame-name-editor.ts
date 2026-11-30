import { FRAME_LABEL, frameName, type AnyEditor } from '@drawback/core';

export interface FrameNameEditorView {
  /** Shows, positions or removes the input for the frame whose name is being edited. */
  sync(): void;
  dispose(): void;
}

/**
 * An `<input>` over a frame's name label while `editor.frames.editingName()` is set. Enter or
 * leaving the field commits; Escape cancels.
 */
export function createFrameNameEditor(
  editor: AnyEditor,
  layer: HTMLElement,
  focusReturn: HTMLElement,
): FrameNameEditorView {
  const document = layer.ownerDocument;
  let input: HTMLInputElement | undefined;
  let frameId: string | undefined;

  const remove = (): void => {
    const current = input;
    input = undefined;
    frameId = undefined;

    if (current !== undefined) {
      const focused = document.activeElement === current;
      current.remove();

      if (focused) {
        focusReturn.focus({ preventScroll: true });
      }
    }
  };

  const position = (): void => {
    const id = editor.frames.editingName();
    const frame = id === undefined ? undefined : editor.interactions.effective(id);

    if (input === undefined || frame === undefined) {
      return;
    }

    const camera = editor.viewport.get();
    const left = (frame.x - camera.x) * camera.zoom;
    const bottom = (frame.y - camera.y) * camera.zoom - FRAME_LABEL.gap;
    input.style.left = `${left}px`;
    input.style.top = `${bottom - FRAME_LABEL.height}px`;
    input.style.width = `${Math.max(80, Math.min(frame.w * camera.zoom, 400))}px`;
  };

  const sync = (): void => {
    const id = editor.frames.editingName();

    if (id === undefined) {
      remove();
      return;
    }

    if (frameId === id && input !== undefined) {
      position();
      return;
    }

    remove();
    const frame = editor.elements.get(id);

    if (frame === undefined) {
      return;
    }

    const field = document.createElement('input');
    field.type = 'text';
    field.value = frameName(frame);
    field.maxLength = 256;
    field.spellcheck = false;
    field.dataset.testid = 'frame-name-editor';
    field.setAttribute('aria-label', 'Frame name');
    Object.assign(field.style, {
      position: 'absolute',
      height: `${FRAME_LABEL.height}px`,
      margin: '0',
      padding: '0 2px',
      border: '1px solid #4263eb',
      borderRadius: '3px',
      outline: 'none',
      background: '#ffffff',
      color: '#1b1b1f',
      font: `${FRAME_LABEL.fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
      boxSizing: 'border-box',
      pointerEvents: 'auto',
      zIndex: '1000000',
    } satisfies Partial<CSSStyleDeclaration>);
    let done = false;
    const finish = (commit: boolean): void => {
      if (done) {
        return;
      }

      done = true;
      editor.frames.stopEditingName(commit ? field.value : undefined);
    };
    field.addEventListener('keydown', (event) => {
      // Keep canvas shortcuts (tools, delete) away from the field.
      event.stopPropagation();

      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    field.addEventListener('pointerdown', (event) => event.stopPropagation());
    field.addEventListener('blur', () => finish(true));
    input = field;
    frameId = id;
    layer.append(field);
    position();
    field.focus({ preventScroll: true });
    field.select();
  };

  return {
    sync,
    dispose: () => {
      if (editor.frames.editingName() !== undefined) {
        editor.frames.stopEditingName();
      }

      remove();
    },
  };
}
