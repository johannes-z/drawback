import type { AnyEditor } from '../editor.js';
import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { TransactionOptions } from '../editor.js';
import { boxUnion } from '../geometry/boxes.js';
import type { Box, Point } from '../geometry/types.js';
import type { ElementDefinition } from '../model/elements.js';
import { convertExcalidraw, isExcalidrawClipboardText } from '../io/excalidraw.js';
import { prepareBundle } from '../io/io.js';
import { asElementId, type AssetId, type ElementId, type LayerId } from '../model/ids.js';
import type {
  AssetRecord,
  DocumentRecord,
  ElementRecord,
  GroupRecord,
  JsonValue,
  LayerRecord,
} from '../model/types.js';
import {
  CLIPBOARD_FORMAT,
  CLIPBOARD_FORMAT_VERSION,
  isClipboardText,
  parseClipboardPayload,
  type ClipboardPayload,
} from './format.js';
import { insertRecords, type ClipboardElementHooks, type InsertResult } from './insert.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{
  assets: 'assetsOf' | 'attachFile' | 'get' | 'prepareFile';
  document: true;
  elements: 'boundsFor' | 'get' | 'inRenderOrder';
  frames: 'children';
  groups: 'ancestors' | 'members';
  images: 'insert';
  input: 'pointer';
  io: 'parseBundle';
  layers: 'active' | 'delete' | 'get' | 'list';
  permissions: 'can';
  selection: 'get' | 'set';
  styles: 'defaults';
  text: 'create';
  transform: 'delete' | 'eligible';
  viewport: 'visibleBounds';
}>;
/** Handed to extensions: element paste hooks receive the full editor. */
type ExtensionEditor = AnyEditor;

export interface PasteOptions {
  /** World point the content is centered on. */
  readonly at?: Point;
  /** Put every pasted element on this layer; a copied layer is pasted directly above it. */
  readonly layerId?: LayerId;
  readonly source?: 'internal' | 'system' | 'api';
  readonly select?: boolean;
  readonly transaction?: TransactionOptions;
}

export interface PasteResult {
  readonly elementIds: readonly ElementId[];
  /** Layers created from a copied layer, parents first. */
  readonly layerIds?: readonly LayerId[];
  readonly skipped: InsertResult['skipped'];
  readonly createdAssets: InsertResult['createdAssets'];
}

export interface CutResult {
  readonly payload: ClipboardPayload;
  readonly deleted: readonly ElementId[];
  readonly kept: readonly ElementId[];
}

export type PasteTextResult =
  | { readonly kind: 'elements'; readonly result: PasteResult }
  | { readonly kind: 'image'; readonly elementId: ElementId }
  | { readonly kind: 'text'; readonly elementId: ElementId }
  | { readonly kind: 'none' };

export type BeforePasteHandler = (
  payload: ClipboardPayload,
  context: {
    readonly sameDocument: boolean;
    readonly source: PasteOptions['source'];
  },
) => ClipboardPayload | false | void;

/** System clipboard access installed by a view package; core never touches the DOM. */
export interface SystemClipboardBridge {
  write(payload: ClipboardPayload): Promise<void>;
  /** A `fallback` reason marks a payload served from a shared buffer instead of the system clipboard. */
  read(): Promise<
    | { readonly payload: ClipboardPayload; readonly fallback?: string }
    | { readonly text: string }
    | { readonly files: readonly unknown[] }
    | undefined
  >;
}

export interface ClipboardCopyEvent {
  readonly payload: ClipboardPayload;
  readonly cut: boolean;
}

export interface ClipboardPasteEvent {
  readonly elementIds: readonly ElementId[];
  readonly source: NonNullable<PasteOptions['source']>;
}

export interface ClipboardFallbackEvent {
  readonly operation: 'copy' | 'cut' | 'paste';
  readonly reason: string;
}

export interface ClipboardApi {
  /** Payload for the given ids (default: selection) without touching the clipboard. */
  serialize(ids?: readonly ElementId[]): ClipboardPayload;
  /** Validates untrusted payload data (object or JSON text). */
  deserialize(input: unknown): ClipboardPayload;
  copy(ids?: readonly ElementId[]): ClipboardPayload;
  cut(ids?: readonly ElementId[]): CutResult;
  /** Copies a layer with its nested layers and their elements; pasting recreates them. */
  copyLayer(id: LayerId): ClipboardPayload;
  /** Copies a layer like `copyLayer`, then deletes it with its nested layers and elements. */
  cutLayer(id: LayerId): ClipboardPayload;
  paste(payload?: unknown, options?: PasteOptions): PasteResult;
  pasteText(text: string, options?: PasteOptions): Promise<PasteTextResult>;
  /** Last copied or cut payload (internal buffer). */
  current(): ClipboardPayload | undefined;
  onBeforePaste(handler: BeforePasteHandler): () => void;
  /** Copy, cut and paste through the system clipboard with the internal buffer as fallback. */
  copyToSystem(ids?: readonly ElementId[]): Promise<ClipboardPayload>;
  cutToSystem(ids?: readonly ElementId[]): Promise<CutResult>;
  copyLayerToSystem(id: LayerId): Promise<ClipboardPayload>;
  cutLayerToSystem(id: LayerId): Promise<ClipboardPayload>;
  pasteFromSystem(options?: PasteOptions): Promise<PasteResult | PasteTextResult>;
  setSystemBridge(bridge: SystemClipboardBridge | undefined): () => void;
  instanceId(): string;
}

const IMAGE_URL = /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|svg|bmp)(?:[?#]\S*)?$/i;
const CASCADE = 10;

function randomInstanceId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ClipboardController {
  readonly api: ClipboardApi;
  #buffer: ClipboardPayload | undefined;
  readonly #handlers: BeforePasteHandler[] = [];
  readonly #instance = randomInstanceId();
  #bridge: SystemClipboardBridge | undefined;
  #cascade: { key: string; count: number } | undefined;

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;
  readonly #dependencies: {
    readonly definitionOf: (type: string) => ElementDefinition | undefined;
    readonly normalize: (record: unknown) => DocumentRecord;
  };

  constructor(
    host: EditingHost<HostEditor, ExtensionEditor>,
    dependencies: {
      readonly definitionOf: (type: string) => ElementDefinition | undefined;
      readonly normalize: (record: unknown) => DocumentRecord;
    },
  ) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.api = {
      serialize: (ids) => this.#serialize(ids),
      deserialize: (input) => parseClipboardPayload(input, this.#dependencies.normalize),
      copy: (ids) => this.#copy(ids),
      cut: (ids) => this.#cut(ids),
      copyLayer: (id) => this.#copyLayer(id),
      cutLayer: (id) => this.#cutLayer(id),
      paste: (payload, options) => this.#paste(payload, options),
      pasteText: (text, options) => this.#pasteText(text, options),
      current: () => this.#buffer,
      onBeforePaste: (handler) => {
        this.#handlers.push(handler);
        return () => {
          const index = this.#handlers.indexOf(handler);

          if (index >= 0) {
            this.#handlers.splice(index, 1);
          }
        };
      },
      copyToSystem: (ids) => this.#copyToSystem(ids),
      cutToSystem: (ids) => this.#cutToSystem(ids),
      copyLayerToSystem: (id) => this.#toSystem('copy', this.#copyLayer(id)),
      cutLayerToSystem: (id) => this.#toSystem('cut', this.#cutLayer(id)),
      pasteFromSystem: (options) => this.#pasteFromSystem(options),
      setSystemBridge: (bridge) => {
        const previous = this.#bridge;
        this.#bridge = bridge;
        return () => {
          if (this.#bridge === bridge) {
            this.#bridge = previous;
          }
        };
      },
      instanceId: () => this.#instance,
    };
  }

  #hooksOf(type: string): ClipboardElementHooks | undefined {
    return this.#dependencies.definitionOf(type)?.clipboard;
  }

  #serialize(ids?: readonly ElementId[]): ClipboardPayload {
    const editor = this.#host.editor;
    const requested = ids ?? editor.selection.get();
    const wanted = new Set<string>();

    for (const id of requested) {
      for (const member of this.#expandGroups(id)) {
        wanted.add(member);

        // A frame is copied with its children.
        for (const child of editor.frames.children(asElementId(member))) {
          wanted.add(child);
        }
      }
    }

    return this.#payload((element) => wanted.has(element.id), false);
  }

  #serializeLayer(id: LayerId): ClipboardPayload {
    const editor = this.#host.editor;

    if (editor.layers.get(id) === undefined) {
      throw new ValidationError(`Layer "${id}" does not exist.`);
    }

    const all = editor.layers.list();
    const subtree: LayerRecord[] = [];
    const inside = new Set<string>([id]);
    let frontier = all.filter((layer) => layer.id === id);

    // Parents first, so pasting can create them in this order.
    while (frontier.length > 0) {
      subtree.push(...frontier);
      frontier = all.filter(
        (layer) =>
          layer.parentId !== undefined && inside.has(layer.parentId) && !inside.has(layer.id),
      );

      for (const layer of frontier) {
        inside.add(layer.id);
      }
    }

    return this.#payload((element) => inside.has(element.layerId), true, subtree);
  }

  #payload(
    wanted: (element: ElementRecord) => boolean,
    includeHidden: boolean,
    copiedLayers?: readonly LayerRecord[],
  ): ClipboardPayload {
    const editor = this.#host.editor;
    const elements: ElementRecord[] = [];

    for (const element of editor.elements.inRenderOrder({ includeHidden })) {
      if (
        !wanted(element) ||
        !editor.permissions.can('core.view', element.id) ||
        !editor.permissions.can('core.select', element.id)
      ) {
        continue;
      }

      const hook = this.#hooksOf(element.type)?.copy;
      const record = hook === undefined ? element : hook(element);

      if (record !== undefined) {
        elements.push(record);
      }
    }

    const included = new Set(elements.map((element) => element.id as string));
    const copied = elements.map((element) => this.#withoutExternalBindings(element, included));
    const groups = this.#includedGroups(copied);
    const assetIds = new Set<string>();

    for (const element of copied) {
      for (const assetId of editor.assets.assetsOf(element)) {
        assetIds.add(assetId);
      }
    }

    const assets = [...assetIds]
      .map((id) => editor.assets.get(id as never))
      .filter((asset): asset is AssetRecord => asset !== undefined);
    const layerIds = [...new Set(copied.map((element) => element.layerId))];
    let bounds: Box | undefined;

    for (const element of copied) {
      bounds = boxUnion(bounds, editor.elements.boundsFor(element, 'geometric'));
    }

    return Object.freeze({
      format: CLIPBOARD_FORMAT,
      formatVersion: CLIPBOARD_FORMAT_VERSION,
      source: { documentId: editor.document.id, instanceId: this.#instance },
      elements: copied,
      groups,
      assets,
      layers: layerIds.map((id) => ({
        id,
        name: editor.layers.get(id)?.name ?? '',
      })),
      ...(copiedLayers === undefined ? {} : { copiedLayers }),
      bounds: bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    });
  }

  /** The element plus all members of its outermost group, like a click selection. */
  #expandGroups(id: ElementId): string[] {
    const editor = this.#host.editor;
    const chain = editor.groups.ancestors(id);
    const top = chain.at(-1);

    if (top === undefined) {
      return [id];
    }

    return [...editor.groups.members(top, { deep: true })];
  }

  #withoutExternalBindings(element: ElementRecord, included: ReadonlySet<string>): ElementRecord {
    const connector = this.#dependencies.definitionOf(element.type)?.connector;

    if (connector === undefined) {
      return element;
    }

    try {
      const bindings = connector.endpoints(element as never);
      const keep = (binding: (typeof bindings)['start']) =>
        binding !== null && included.has(binding.elementId) ? binding : null;
      const start = keep(bindings.start);
      const end = keep(bindings.end);

      if (start === bindings.start && end === bindings.end) {
        return element;
      }

      return {
        ...element,
        ...connector.withBindings(element as never, { start, end }),
      } as ElementRecord;
    } catch (error) {
      this.#host.report(error, `clipboard bindings:${element.type}`);
      return element;
    }
  }

  /** Groups whose members (deep) are all copied, so they can be recreated. */
  #includedGroups(elements: readonly ElementRecord[]): GroupRecord[] {
    const editor = this.#host.editor;
    const ids = new Set(elements.map((element) => element.id as string));
    const groups = editor.document
      .query({ kind: 'group' })
      .filter((record): record is GroupRecord => record.kind === 'group');
    return groups.filter((group) => {
      const members = editor.groups.members(group.id, { deep: true });
      return members.length > 0 && members.every((member) => ids.has(member));
    });
  }

  #copy(ids?: readonly ElementId[]): ClipboardPayload {
    const payload = this.#serialize(ids);
    this.#buffer = payload;
    this.#cascade = undefined;
    this.#host.emit('clipboard.copy', { payload, cut: false });
    return payload;
  }

  #cut(ids?: readonly ElementId[]): CutResult {
    const editor = this.#host.editor;
    const payload = this.#serialize(ids);
    this.#buffer = payload;
    this.#cascade = undefined;
    const copied = payload.elements.map((element) => element.id);
    const deletable = editor.transform.eligible(copied, 'delete').map((element) => element.id);
    const gone = new Set(deletable);
    const kept = copied.filter((id) => !gone.has(id));

    if (deletable.length > 0) {
      editor.transform.delete(deletable, { label: 'Cut' });
    }

    this.#host.emit('clipboard.copy', { payload, cut: true });
    return { payload, deleted: deletable, kept };
  }

  #copyLayer(id: LayerId): ClipboardPayload {
    const payload = this.#serializeLayer(id);
    this.#buffer = payload;
    this.#cascade = undefined;
    this.#host.emit('clipboard.copy', { payload, cut: false });
    return payload;
  }

  #cutLayer(id: LayerId): ClipboardPayload {
    const payload = this.#serializeLayer(id);
    // Throws (and copies nothing) when the layer cannot be deleted.
    this.#host.editor.layers.delete(id, { elements: 'delete' });
    this.#buffer = payload;
    this.#cascade = undefined;
    this.#host.emit('clipboard.copy', { payload, cut: true });
    return payload;
  }

  #paste(
    input: unknown,
    options: PasteOptions = {},
    beforeCommit?: (assets: ReadonlyMap<string, AssetId>) => void,
  ): PasteResult {
    const editor = this.#host.editor;
    const raw = input === undefined ? this.#buffer : input;

    if (raw === undefined) {
      return { elementIds: [], skipped: [], createdAssets: [] };
    }

    // Our own buffer was built from valid records: only outside input needs parsing.
    let payload =
      raw === this.#buffer
        ? this.#buffer
        : parseClipboardPayload(raw, this.#dependencies.normalize);
    const sameDocument = payload.source.documentId === editor.document.id;
    const source = options.source ?? (input === undefined ? 'internal' : 'api');

    for (const handler of this.#handlers) {
      const next = handler(payload, { sameDocument, source });

      if (next === false) {
        return { elementIds: [], skipped: [], createdAssets: [] };
      }

      if (next !== undefined) {
        payload = parseClipboardPayload(next, this.#dependencies.normalize);
      }
    }

    const copiedLayers = payload.copiedLayers ?? [];

    if (payload.elements.length === 0 && copiedLayers.length === 0) {
      return { elementIds: [], skipped: [], createdAssets: [] };
    }

    // A layer keeps its place on the canvas, like a cut and paste of the whole layer should.
    const offset =
      copiedLayers.length > 0 && options.at === undefined
        ? { x: 0, y: 0 }
        : this.#pasteOffset(payload, options);
    const active = editor.layers.active();
    const above = copiedLayers.length > 0 ? options.layerId : undefined;
    const parent = above === undefined ? undefined : editor.layers.get(above)?.parentId;
    const result = insertRecords(
      this.#host.extensionEditor,
      (type) => this.#dependencies.definitionOf(type),
      (type) => this.#hooksOf(type),
      {
        elements: payload.elements,
        groups: payload.groups,
        assets: payload.assets,
        layers: copiedLayers,
      },
      {
        offset,
        sameDocument,
        label: 'Paste',
        ...(above === undefined ? {} : { above, parentFor: () => parent }),
        ...(options.transaction === undefined ? {} : { transaction: options.transaction }),
        ...(beforeCommit === undefined
          ? {}
          : { beforeCommit: (maps) => beforeCommit(maps.assets) }),
        layerFor: (element) => {
          if (options.layerId !== undefined) {
            return options.layerId;
          }

          if (
            sameDocument &&
            editor.layers.get(element.layerId) !== undefined &&
            editor.permissions.can('core.create', { layer: element.layerId })
          ) {
            return element.layerId;
          }

          if (active === undefined) {
            throw new ValidationError('There is no layer to paste into.');
          }

          return active;
        },
      },
      () => this.#host.nextId(),
    );

    // A pasted layer leaves the selection alone unless asked: its elements may be hidden.
    const select = options.select ?? copiedLayers.length === 0;

    if (select && result.elementIds.length > 0) {
      editor.selection.set(result.elementIds.filter((id) => editor.elements.get(id) !== undefined));
    }

    this.#host.emit('clipboard.paste', {
      elementIds: result.elementIds,
      source,
    });
    return {
      elementIds: result.elementIds,
      ...(copiedLayers.length === 0
        ? {}
        : {
            layerIds: copiedLayers.flatMap((layer) => {
              const id = result.layers.get(layer.id);
              return id === undefined ? [] : [id];
            }),
          }),
      skipped: result.skipped,
      createdAssets: result.createdAssets,
    };
  }

  #pasteOffset(payload: ClipboardPayload, options: PasteOptions): Point {
    const editor = this.#host.editor;
    const center = {
      x: (payload.bounds.minX + payload.bounds.maxX) / 2,
      y: (payload.bounds.minY + payload.bounds.maxY) / 2,
    };

    if (options.at !== undefined) {
      this.#cascade = undefined;
      return { x: options.at.x - center.x, y: options.at.y - center.y };
    }

    if (payload.source.instanceId === this.#instance) {
      const key = `${payload.source.documentId}|${payload.elements.map((element) => element.id).join(',')}`;
      const count = this.#cascade?.key === key ? this.#cascade.count + 1 : 1;
      this.#cascade = { key, count };
      return { x: CASCADE * count, y: CASCADE * count };
    }

    const pointer = editor.input.pointer()?.world;
    const visible = editor.viewport.visibleBounds();
    const target = pointer ?? {
      x: (visible.minX + visible.maxX) / 2,
      y: (visible.minY + visible.maxY) / 2,
    };
    return { x: target.x - center.x, y: target.y - center.y };
  }

  async #pasteText(text: string, options: PasteOptions = {}): Promise<PasteTextResult> {
    const editor = this.#host.editor;
    const trimmed = text.trim();

    if (trimmed.length === 0) {
      return { kind: 'none' };
    }

    if (isExcalidrawClipboardText(trimmed)) {
      return {
        kind: 'elements',
        result: await this.#pasteExcalidraw(trimmed, {
          ...options,
          source: options.source ?? 'system',
        }),
      };
    }

    if (isClipboardText(trimmed)) {
      return {
        kind: 'elements',
        result: this.#paste(trimmed, {
          ...options,
          source: options.source ?? 'system',
        }),
      };
    }

    const visible = editor.viewport.visibleBounds();
    const at = options.at ??
      editor.input.pointer()?.world ?? {
        x: (visible.minX + visible.maxX) / 2,
        y: (visible.minY + visible.maxY) / 2,
      };

    if (IMAGE_URL.test(trimmed)) {
      const elementId = await editor.images.insert({
        url: trimmed,
        x: at.x,
        y: at.y,
        source: 'paste',
      });
      editor.selection.set([elementId]);
      return { kind: 'image', elementId };
    }

    const style = editor.styles.defaults({ type: 'core.text' });
    const id = editor.text.create(
      {
        text,
        x: at.x,
        y: at.y - (style.fontSize * style.lineHeight) / 2,
        ...(options.layerId === undefined ? {} : { layerId: options.layerId }),
      },
      { label: 'Paste text', ...options.transaction },
    );
    editor.selection.set([id]);
    this.#host.emit('clipboard.paste', {
      elementIds: [id],
      source: options.source ?? 'system',
    });
    return { kind: 'text', elementId: asElementId(id) };
  }

  /** Pastes Excalidraw's clipboard JSON like our own payload; embedded images are uploaded. */
  async #pasteExcalidraw(text: string, options: PasteOptions): Promise<PasteResult> {
    const editor = this.#host.editor;
    let value: unknown;

    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new ValidationError('Excalidraw clipboard data is not valid JSON.', error);
    }

    const bundle = editor.io.parseBundle(convertExcalidraw(value));
    const { records, files } = await prepareBundle(bundle, (file) =>
      editor.assets.prepareFile(file),
    );
    const elements = records.filter((record): record is ElementRecord => record.kind === 'element');
    let bounds: Box | undefined;

    for (const element of elements) {
      bounds = boxUnion(bounds, editor.elements.boundsFor(element, 'geometric'));
    }

    const payload: ClipboardPayload = {
      format: CLIPBOARD_FORMAT,
      formatVersion: CLIPBOARD_FORMAT_VERSION,
      // No document or editor instance: it is always foreign content, pasted at the pointer.
      source: { documentId: '', instanceId: '' },
      elements,
      groups: records.filter((record): record is GroupRecord => record.kind === 'group'),
      assets: records.filter((record): record is AssetRecord => record.kind === 'asset'),
      layers: [],
      bounds: bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
    return this.#paste(payload, options, (assets) => {
      for (const [id, file] of files) {
        const target = assets.get(id);

        if (target !== undefined && editor.assets.get(target) === undefined) {
          editor.assets.attachFile(target, file);
        }
      }
    });
  }

  #fallback(operation: ClipboardFallbackEvent['operation'], error: unknown): void {
    this.#host.emit('clipboard.fallback', {
      operation,
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  /** Writes a payload to the system clipboard, falling back to the internal buffer. */
  async #toSystem(operation: 'copy' | 'cut', payload: ClipboardPayload): Promise<ClipboardPayload> {
    if (this.#bridge === undefined) {
      this.#fallback(operation, new Error('No system clipboard is available.'));
      return payload;
    }

    try {
      await this.#bridge.write(payload);
    } catch (error) {
      this.#fallback(operation, error);
    }

    return payload;
  }

  async #copyToSystem(ids?: readonly ElementId[]): Promise<ClipboardPayload> {
    return this.#toSystem('copy', this.#copy(ids));
  }

  async #cutToSystem(ids?: readonly ElementId[]): Promise<CutResult> {
    const result = this.#cut(ids);
    await this.#toSystem('cut', result.payload);
    return result;
  }

  async #pasteFromSystem(options: PasteOptions = {}): Promise<PasteResult | PasteTextResult> {
    if (this.#bridge !== undefined) {
      try {
        const data = await this.#bridge.read();

        if (data !== undefined && 'payload' in data) {
          if (data.fallback !== undefined) {
            this.#fallback('paste', new Error(data.fallback));
          }

          return this.#paste(data.payload, {
            ...options,
            source: data.fallback === undefined ? 'system' : 'internal',
          });
        }

        if (data !== undefined && 'text' in data) {
          return this.#pasteText(data.text, { ...options, source: 'system' });
        }

        if (data !== undefined && 'files' in data && data.files.length > 0) {
          const editor = this.#host.editor;
          const ids: ElementId[] = [];

          for (const file of data.files) {
            ids.push(
              await editor.images.insert({
                file: file as never,
                source: 'paste',
              }),
            );
          }

          editor.selection.set(ids);
          return { elementIds: ids, skipped: [], createdAssets: [] };
        }
      } catch (error) {
        this.#fallback('paste', error);
      }
    } else {
      this.#fallback('paste', new Error('No system clipboard is available.'));
    }

    return this.#paste(undefined, { ...options, source: 'internal' });
  }
}

export type { ClipboardPayload, JsonValue };
