import {
  isClipboardText,
  type AnyEditor,
  type ClipboardPayload,
  type Point,
  toError,
} from '@drawback/core';
import { attachImageTransfer } from '../input/transfer.js';

const HTML_ATTRIBUTE = 'data-interactive-canvas-clipboard';
let sharedPayload: ClipboardPayload | undefined;

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

function encodeBase64(text: string): string {
  let binary = '';

  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function decodeBase64(data: string): string {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new TextDecoder().decode(bytes);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** `text/plain` and `text/html` representations of a payload. */
export function clipboardRepresentations(payload: ClipboardPayload): {
  readonly text: string;
  readonly html: string;
} {
  const text = JSON.stringify(payload);
  const summary = payload.elements
    .map((element) => `<li>${escapeHtml(element.name ?? element.type)}</li>`)
    .join('');
  return {
    text,
    html: `<meta ${HTML_ATTRIBUTE}="${encodeBase64(text)}"><ul>${summary}</ul>`,
  };
}

/** Extracts a payload's JSON text from clipboard HTML or plain text. */
export function payloadTextFrom(html: string, text: string): string | undefined {
  const match = new RegExp(`${HTML_ATTRIBUTE}="([A-Za-z0-9+/=]+)"`).exec(html);

  if (match?.[1] !== undefined) {
    try {
      return decodeBase64(match[1]);
    } catch {
      return undefined;
    }
  }

  return isClipboardText(text) ? text : undefined;
}

function report(editor: AnyEditor, error: unknown, context: string): void {
  editor.events.reportError(toError(error), context);
}

/**
 * Native copy, cut, paste and drop on the canvas root plus a system clipboard bridge for
 * commands. Image files and URLs keep their M8 behavior; plain text becomes a text element.
 */
export function attachClipboard(
  editor: AnyEditor,
  root: HTMLElement,
  clientToScreen: (clientX: number, clientY: number) => Point,
): () => void {
  const removeImages = attachImageTransfer(editor, root, clientToScreen, {
    claim: (data) =>
      payloadTextFrom(data.getData('text/html'), data.getData('text/plain')) !== undefined,
  });

  const write = (event: ClipboardEvent, cut: boolean): void => {
    if (
      isEditable(event.target) ||
      editor.text.editing() !== undefined ||
      event.clipboardData === null
    ) {
      return;
    }

    if (editor.selection.get().length === 0) {
      return;
    }

    const payload = cut ? editor.clipboard.cut().payload : editor.clipboard.copy();

    if (payload.elements.length === 0) {
      return;
    }

    const { text, html } = clipboardRepresentations(payload);
    event.clipboardData.setData('text/plain', text);
    event.clipboardData.setData('text/html', html);
    sharedPayload = payload;
    event.preventDefault();
  };

  const onCopy = (event: ClipboardEvent) => write(event, false);
  const onCut = (event: ClipboardEvent) => write(event, true);
  const onPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || isEditable(event.target) || editor.text.editing() !== undefined) {
      return;
    }

    const data = event.clipboardData;
    const html = data?.getData('text/html') ?? '';
    const text = data?.getData('text/plain') ?? '';
    const payload = payloadTextFrom(html, text);

    if (payload !== undefined) {
      event.preventDefault();

      try {
        editor.clipboard.paste(payload, { source: 'system' });
      } catch (error) {
        report(editor, error, 'clipboard paste');
      }

      return;
    }

    if (data !== null && [...data.items].some((item) => item.kind === 'file')) {
      return;
    }

    if ((data === null || data.types.length === 0) && sharedPayload !== undefined) {
      event.preventDefault();

      try {
        editor.clipboard.paste(sharedPayload, { source: 'internal' });
      } catch (error) {
        report(editor, error, 'clipboard paste');
      }

      return;
    }

    if (text.trim().length > 0) {
      event.preventDefault();
      void editor.clipboard
        .pasteText(text, { source: 'system' })
        .catch((error: unknown) => report(editor, error, 'clipboard paste text'));
    }
  };
  const onDrop = (event: DragEvent): void => {
    if (event.defaultPrevented) {
      return;
    }

    const data = event.dataTransfer;
    const payload =
      data === null
        ? undefined
        : payloadTextFrom(data.getData('text/html'), data.getData('text/plain'));

    if (payload === undefined) {
      return;
    }

    event.preventDefault();
    const at = editor.viewport.screenToWorld(clientToScreen(event.clientX, event.clientY));

    try {
      editor.clipboard.paste(payload, { at, source: 'system' });
    } catch (error) {
      report(editor, error, 'clipboard drop');
    }
  };
  const onDragOver = (event: DragEvent): void => {
    if (event.dataTransfer?.types.includes('text/plain') === true) {
      event.preventDefault();
    }
  };

  const stopBridge = editor.clipboard.setSystemBridge({
    async write(payload) {
      sharedPayload = payload;
      const clipboard = navigator.clipboard;

      if (clipboard === undefined || typeof ClipboardItem !== 'function') {
        throw new Error('The asynchronous clipboard API is unavailable.');
      }

      const { text, html } = clipboardRepresentations(payload);
      await clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        }),
      ]);
    },
    async read() {
      try {
        const clipboard = navigator.clipboard;

        if (clipboard === undefined) {
          throw new Error('The asynchronous clipboard API is unavailable.');
        }

        const items = await clipboard.read();
        const files: File[] = [];
        let html = '';
        let text = '';

        for (const item of items) {
          for (const type of item.types) {
            const blob = await item.getType(type);

            if (type === 'text/html') {
              html = await blob.text();
            } else if (type === 'text/plain') {
              text = await blob.text();
            } else if (type.startsWith('image/')) {
              files.push(new File([blob], 'pasted-image', { type }));
            }
          }
        }

        const payload = payloadTextFrom(html, text);

        if (payload !== undefined) {
          return { payload: editor.clipboard.deserialize(payload) };
        }

        if (files.length > 0) {
          return { files };
        }

        return text.trim().length > 0 ? { text } : undefined;
      } catch (error) {
        if (sharedPayload !== undefined) {
          return {
            payload: sharedPayload,
            fallback: error instanceof Error ? error.message : String(error),
          };
        }

        throw error;
      }
    },
  });
  const stopShared = editor.events.on('clipboard.copy', ({ payload }) => {
    sharedPayload = payload;
  });

  const ownerDocument = root.ownerDocument;
  const handlers = { copy: onCopy, cut: onCut, paste: onPaste } as const;
  const redirect = (event: ClipboardEvent): void => {
    const target = event.target;

    if (
      event.defaultPrevented ||
      (target instanceof Node && root.contains(target)) ||
      !root.contains(ownerDocument.activeElement) ||
      !(event.type in handlers)
    ) {
      return;
    }

    handlers[event.type as keyof typeof handlers](event);

    if (event.type === 'paste' && !event.defaultPrevented && event.clipboardData !== null) {
      const forwarded = new ClipboardEvent('paste', {
        clipboardData: event.clipboardData,
        cancelable: true,
      });
      root.dispatchEvent(forwarded);

      if (forwarded.defaultPrevented) {
        event.preventDefault();
      }
    }
  };

  root.addEventListener('copy', onCopy);
  root.addEventListener('cut', onCut);
  root.addEventListener('paste', onPaste);

  for (const type of Object.keys(handlers)) {
    ownerDocument.addEventListener(type, redirect as EventListener);
  }

  root.addEventListener('drop', onDrop);
  root.addEventListener('dragover', onDragOver);
  return () => {
    removeImages();
    stopBridge();
    stopShared();
    for (const type of Object.keys(handlers)) {
      ownerDocument.removeEventListener(type, redirect as EventListener);
    }

    root.removeEventListener('copy', onCopy);
    root.removeEventListener('cut', onCut);
    root.removeEventListener('paste', onPaste);
    root.removeEventListener('drop', onDrop);
    root.removeEventListener('dragover', onDragOver);
  };
}
