import {
  check,
  finite,
  maxLength,
  maxValue,
  minValue,
  number,
  object,
  optional,
  pipe,
  string,
} from 'valibot';
import { MAX_ASSET_DIMENSION } from '../assets/url.js';
import { isMaskId, type MaskId, type MaskRegistry } from '../masks/masks.js';
import { defineElement, type ElementDefinition, type ElementInteractions } from './elements.js';
import type { ElementRecord } from './types.js';

export const IMAGE_TYPE = 'core.image';

export interface ImageCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ImageProps {
  readonly assetId: string;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly crop?: ImageCrop;
  readonly mask?: MaskId;
}

const pixels = pipe(number(), finite(), minValue(0), maxValue(MAX_ASSET_DIMENSION));
const cropSchema = object({
  x: pixels,
  y: pixels,
  width: pipe(number(), finite(), minValue(0.01), maxValue(MAX_ASSET_DIMENSION)),
  height: pipe(number(), finite(), minValue(0.01), maxValue(MAX_ASSET_DIMENSION)),
});

export const imageSchema = object({
  assetId: pipe(string(), maxLength(256)),
  naturalWidth: pixels,
  naturalHeight: pixels,
  crop: optional(cropSchema),
  mask: optional(
    pipe(
      string(),
      check((value: string) => isMaskId(value), 'Unknown mask id format.'),
    ),
  ),
});

export function isImageElement(element: Pick<ElementRecord, 'type'>): boolean {
  return element.type === IMAGE_TYPE;
}

export function readImageProps(element: Pick<ElementRecord, 'props'>): ImageProps {
  const props = element.props;
  const read = (key: string): unknown =>
    props !== null && typeof props === 'object' && !Array.isArray(props)
      ? Reflect.get(props, key)
      : undefined;
  const assetId = read('assetId');
  const naturalWidth = read('naturalWidth');
  const naturalHeight = read('naturalHeight');
  const crop = read('crop');
  const mask = read('mask');
  return {
    assetId: typeof assetId === 'string' ? assetId : '',
    naturalWidth: typeof naturalWidth === 'number' ? naturalWidth : 0,
    naturalHeight: typeof naturalHeight === 'number' ? naturalHeight : 0,
    ...(crop !== null && typeof crop === 'object' ? { crop: crop as ImageCrop } : {}),
    ...(isMaskId(mask) ? { mask } : {}),
  };
}

/** Source rectangle drawn into the element box: the crop or the full natural image. */
export function imageSourceRect(props: ImageProps): ImageCrop {
  return props.crop ?? { x: 0, y: 0, width: props.naturalWidth, height: props.naturalHeight };
}

/** Crop clamped to the natural size; `undefined` when it covers the whole image or is invalid. */
export function clampCrop(
  crop: ImageCrop | undefined,
  naturalWidth: number,
  naturalHeight: number,
): ImageCrop | undefined {
  if (crop === undefined || naturalWidth <= 0 || naturalHeight <= 0) {
    return crop;
  }

  const x = Math.min(Math.max(0, crop.x), naturalWidth);
  const y = Math.min(Math.max(0, crop.y), naturalHeight);
  const width = Math.min(crop.width, naturalWidth - x);
  const height = Math.min(crop.height, naturalHeight - y);

  if (width < 0.01 || height < 0.01) {
    return undefined;
  }

  if (x === 0 && y === 0 && width === naturalWidth && height === naturalHeight) {
    return undefined;
  }

  return { x, y, width, height };
}

const IMAGE_INTERACTIONS: ElementInteractions = {
  onDoubleClick: (element, _event, { editor }) => {
    if (!editor.images.canCrop(element.id)) {
      return 'pass';
    }

    editor.images.startCrop(element.id);
    return 'consume';
  },
  onPointerDown: (element, event, { editor }) =>
    editor.images.cropping()?.id === element.id
      ? editor.images.panSession(element.id, event)
      : 'pass',
};

/** Builds the `core.image` definition whose geometry comes from an editor's mask registry. */
export function createImageElement(masks: MaskRegistry): ElementDefinition<typeof IMAGE_TYPE> {
  return defineElement({
    type: IMAGE_TYPE,
    version: 1,
    schema: imageSchema,
    defaults: () => ({ assetId: '', naturalWidth: 0, naturalHeight: 0 }),
    geometry: {
      shape: (element) => masks.shape(readImageProps(element).mask, element),
      filled: () => true,
    },
    capabilities: () => ({ bindable: true }),
    interactions: IMAGE_INTERACTIONS,
    style: {
      keys: ['cornerRadius', 'strokeColor', 'strokeWidth', 'strokeStyle'],
      defaults: { strokeWidth: 0 },
    },
    assets: (element) => {
      const { assetId } = readImageProps(element);
      return assetId === '' ? [] : [assetId];
    },
  }) as unknown as ElementDefinition<typeof IMAGE_TYPE>;
}
