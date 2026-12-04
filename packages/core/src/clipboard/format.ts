import { ValidationError } from '../errors.js';
import type { Box } from '../geometry/types.js';
import type {
  AssetRecord,
  DocumentRecord,
  ElementRecord,
  GroupRecord,
  LayerRecord,
} from '../model/types.js';

export const CLIPBOARD_FORMAT = 'interactive-canvas-clipboard';
export const CLIPBOARD_FORMAT_VERSION = 1;
export const MAX_CLIPBOARD_ELEMENTS = 10_000;
export const MAX_CLIPBOARD_BYTES = 5 * 1024 * 1024;

export interface ClipboardPayload {
  readonly format: typeof CLIPBOARD_FORMAT;
  readonly formatVersion: typeof CLIPBOARD_FORMAT_VERSION;
  readonly source: { readonly documentId: string; readonly instanceId: string };
  /** Copied elements in render order. */
  readonly elements: readonly ElementRecord[];
  /** Groups whose members are all copied. */
  readonly groups: readonly GroupRecord[];
  /** Asset records referenced by copied elements (never bytes). */
  readonly assets: readonly AssetRecord[];
  readonly layers: readonly { readonly id: string; readonly name: string }[];
  /** A copied layer with its nested layers (parents first); pasting recreates them with their elements. */
  readonly copiedLayers?: readonly LayerRecord[];
  readonly bounds: Box;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Whether a string looks like a serialized clipboard payload. */
export function isClipboardText(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') && trimmed.includes(`"${CLIPBOARD_FORMAT}"`);
}

/** Validates an untrusted payload (object or JSON) with document rules and size limits. */
export function parseClipboardPayload(
  input: unknown,
  normalize: (record: unknown) => DocumentRecord,
): ClipboardPayload {
  let value = input;

  if (typeof input === 'string') {
    if (input.length > MAX_CLIPBOARD_BYTES) {
      throw new ValidationError(`Clipboard data exceeds ${MAX_CLIPBOARD_BYTES} bytes.`);
    }

    try {
      value = JSON.parse(input);
    } catch (error) {
      throw new ValidationError('Clipboard data is not valid JSON.', error);
    }
  } else if (JSON.stringify(input ?? null).length > MAX_CLIPBOARD_BYTES) {
    throw new ValidationError(`Clipboard data exceeds ${MAX_CLIPBOARD_BYTES} bytes.`);
  }

  if (!isObject(value) || value.format !== CLIPBOARD_FORMAT) {
    throw new ValidationError('Not a canvas clipboard payload.');
  }

  if (value.formatVersion !== CLIPBOARD_FORMAT_VERSION) {
    throw new ValidationError(
      `Unsupported clipboard format version ${String(value.formatVersion)}.`,
    );
  }

  const list = (key: string): unknown[] => {
    const entry = value[key];

    if (entry === undefined) {
      return [];
    }

    if (!Array.isArray(entry)) {
      throw new ValidationError(`Clipboard ${key} must be an array.`);
    }

    return entry;
  };
  const rawElements = list('elements');

  if (rawElements.length > MAX_CLIPBOARD_ELEMENTS) {
    throw new ValidationError(`Clipboard data has more than ${MAX_CLIPBOARD_ELEMENTS} elements.`);
  }

  const typed = <Kind extends DocumentRecord['kind']>(entries: unknown[], kind: Kind) =>
    entries.map((entry) => {
      const record = normalize(entry);

      if (record.kind !== kind) {
        throw new ValidationError(`Clipboard ${kind}s must contain ${kind} records.`);
      }

      return record as Extract<DocumentRecord, { kind: Kind }>;
    });
  const source = isObject(value.source) ? value.source : {};
  const bounds = isObject(value.bounds) ? value.bounds : {};
  const number = (entry: unknown) =>
    typeof entry === 'number' && Number.isFinite(entry) ? entry : 0;
  const layers = list('layers')
    .filter(isObject)
    .map((layer) => ({ id: String(layer.id ?? ''), name: String(layer.name ?? '') }));
  const copiedLayers = typed(list('copiedLayers'), 'layer');

  return Object.freeze({
    format: CLIPBOARD_FORMAT,
    formatVersion: CLIPBOARD_FORMAT_VERSION,
    source: Object.freeze({
      documentId: typeof source.documentId === 'string' ? source.documentId : '',
      instanceId: typeof source.instanceId === 'string' ? source.instanceId : '',
    }),
    elements: Object.freeze(typed(rawElements, 'element')),
    groups: Object.freeze(typed(list('groups'), 'group')),
    assets: Object.freeze(typed(list('assets'), 'asset')),
    layers: Object.freeze(layers),
    ...(copiedLayers.length === 0 ? {} : { copiedLayers: Object.freeze(copiedLayers) }),
    bounds: Object.freeze({
      minX: number(bounds.minX),
      minY: number(bounds.minY),
      maxX: number(bounds.maxX),
      maxY: number(bounds.maxY),
    }),
  });
}
