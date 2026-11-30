import { toError } from '@drawback/core';
import type { AnyEditor, AssetBlob, ElementId, Point } from '@drawback/core';

const IMAGE_URL = /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|svg|bmp)(?:[?#]\S*)?$/i;
const OFFSET = 24;

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

function imageFiles(data: DataTransfer | null): File[] {
  if (data === null) {
    return [];
  }

  const files = [...data.files].filter(
    (file) => file.type === '' || file.type.startsWith('image/'),
  );

  if (files.length > 0) {
    return files;
  }

  return [...data.items]
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}

function imageUrl(data: DataTransfer | null): string | undefined {
  if (data === null) {
    return undefined;
  }

  const candidates = [
    ...data
      .getData('text/uri-list')
      .split(/\r?\n/)
      .filter((line) => !line.startsWith('#')),
    data.getData('text/plain'),
  ].map((value) => value.trim());
  return candidates.find((value) => IMAGE_URL.test(value));
}

function canInsert(editor: AnyEditor): boolean {
  const layerId = editor.layers.active();
  return (
    layerId !== undefined &&
    editor.permissions.can('core.create', { layer: layerId }) &&
    editor.permissions.can('core.edit.assets')
  );
}

async function insertAll(
  editor: AnyEditor,
  source: 'paste' | 'drop',
  at: Point,
  files: readonly File[],
  url: string | undefined,
): Promise<void> {
  const created: ElementId[] = [];
  const inputs =
    files.length > 0
      ? files.map((file) => ({ file: file as unknown as AssetBlob }))
      : url === undefined
        ? []
        : [{ url }];

  for (const [index, input] of inputs.entries()) {
    try {
      created.push(
        await editor.images.insert({
          ...input,
          source,
          x: at.x + index * OFFSET,
          y: at.y + index * OFFSET,
        }),
      );
    } catch (error) {
      editor.events.reportError(toError(error), `image ${source}`);
    }
  }

  if (created.length > 0) {
    editor.selection.set(created);
  }
}

/** Paste and drop of image files or image URLs onto the canvas root. */
export function attachImageTransfer(
  editor: AnyEditor,
  root: HTMLElement,
  clientToScreen: (clientX: number, clientY: number) => Point,
  options: { readonly claim?: (data: DataTransfer) => boolean } = {},
): () => void {
  const claimed = (data: DataTransfer | null): boolean =>
    data !== null && options.claim?.(data) === true;
  const pointerWorld = (): Point => {
    const pointer = editor.input.pointer();

    if (pointer !== undefined) {
      return pointer.world;
    }

    const visible = editor.viewport.visibleBounds();
    return { x: (visible.minX + visible.maxX) / 2, y: (visible.minY + visible.maxY) / 2 };
  };

  const onPaste = (event: ClipboardEvent): void => {
    if (isEditable(event.target) || !canInsert(editor) || claimed(event.clipboardData)) {
      return;
    }

    const files = imageFiles(event.clipboardData);
    const url = files.length === 0 ? imageUrl(event.clipboardData) : undefined;

    if (files.length === 0 && url === undefined) {
      return;
    }

    event.preventDefault();
    void insertAll(editor, 'paste', pointerWorld(), files, url);
  };

  const accepts = (event: DragEvent): boolean => {
    const types = event.dataTransfer?.types ?? [];
    return types.includes('Files') || types.includes('text/uri-list');
  };

  const onDragOver = (event: DragEvent): void => {
    if (!accepts(event) || !canInsert(editor)) {
      return;
    }

    event.preventDefault();

    if (event.dataTransfer !== null) {
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  const onDrop = (event: DragEvent): void => {
    if (!canInsert(editor) || claimed(event.dataTransfer)) {
      return;
    }

    const files = imageFiles(event.dataTransfer);
    const url = files.length === 0 ? imageUrl(event.dataTransfer) : undefined;

    if (files.length === 0 && url === undefined) {
      return;
    }

    event.preventDefault();
    const screen = clientToScreen(event.clientX, event.clientY);
    void insertAll(editor, 'drop', editor.viewport.screenToWorld(screen), files, url);
  };

  root.addEventListener('paste', onPaste);
  root.addEventListener('dragover', onDragOver);
  root.addEventListener('drop', onDrop);
  return () => {
    root.removeEventListener('paste', onPaste);
    root.removeEventListener('dragover', onDragOver);
    root.removeEventListener('drop', onDrop);
  };
}

/** File picker backed by a hidden `<input type="file">`. */
export function createFilePicker(
  document: Document,
): (options: { readonly multiple: boolean }) => Promise<readonly AssetBlob[]> {
  return (options) =>
    new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = options.multiple;
      input.style.display = 'none';
      input.dataset.testid = 'image-file-input';
      const finish = (files: readonly File[]): void => {
        input.remove();
        resolve(files as unknown as readonly AssetBlob[]);
      };
      input.addEventListener('change', () => finish([...(input.files ?? [])]), { once: true });
      input.addEventListener('cancel', () => finish([]), { once: true });
      document.body.append(input);
      input.click();
    });
}
