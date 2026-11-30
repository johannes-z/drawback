import { NotFoundError, PermissionDeniedError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementUpdate, TransactionOptions } from '../editor.js';
import { applyMatrix, elementMatrix, invertMatrix } from '../geometry/matrix.js';
import type { Point } from '../geometry/types.js';
import type { ToolPointerEvent } from '../input/types.js';
import type { PointerSession } from '../model/elements.js';
import {
  asAssetId,
  asElementId,
  type AssetId,
  type ElementId,
  type LayerId,
} from '../model/ids.js';
import {
  IMAGE_TYPE,
  clampCrop,
  imageSourceRect,
  isImageElement,
  readImageProps,
  type ImageCrop,
  type ImageProps,
} from '../model/image.js';
import type { AssetRecord, ElementRecord, JsonObject } from '../model/types.js';
import type { SelectionHandle } from '../selection/selection.js';
import type {
  AssetBlob,
  AssetController,
  AssetInsertRequest,
  PreparedFile,
} from '../assets/assets.js';
import { isMaskId, type MaskDefinition, type MaskId, type MaskRegistry } from '../masks/masks.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: 'get' | 'isLocked';
  interactions: 'begin';
  linear: 'exit';
  permissions: 'can';
  selection: 'get' | 'set';
  tools: 'active';
  transact: true;
  viewport: 'get' | 'visibleBounds';
}>;

export interface ImageInsertInput {
  readonly assetId?: AssetId;
  readonly file?: AssetBlob;
  readonly url?: string;
  /** Center of the placed image in world coordinates; defaults to the viewport center. */
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly mask?: MaskId;
  readonly layerId?: LayerId;
  readonly id?: ElementId;
  readonly source?: AssetInsertRequest['source'];
}

export interface ImageCropState {
  readonly id: ElementId;
}

export interface ImageCropEvent {
  readonly id: ElementId | undefined;
}

export interface ImagesApi {
  insert(input: ImageInsertInput, options?: TransactionOptions): Promise<ElementId>;
  /** Points an image at a new asset (file or URL); other elements sharing the old asset keep it. */
  replace(id: ElementId, source: string | AssetBlob): Promise<void>;
  resetCrop(ids: readonly ElementId[], options?: TransactionOptions): void;
  setCrop(id: ElementId, crop: ImageCrop | undefined, options?: TransactionOptions): void;
  setMask(ids: readonly ElementId[], mask: MaskId, options?: TransactionOptions): void;
  canCrop(id: ElementId): boolean;
  startCrop(id: ElementId): void;
  stopCrop(): void;
  cropping(): ImageCropState | undefined;
  /** Pointer session that pans the source under the crop frame (crop mode only). */
  panSession(id: ElementId, down: ToolPointerEvent): PointerSession | 'pass' | 'consume';
  registerMask(mask: MaskDefinition, options?: { readonly replace?: boolean }): void;
  masks(): readonly MaskId[];
}

const CROP_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type CropHandle = (typeof CROP_HANDLES)[number];
const MIN_CROP_SIZE = 4;
const DEFAULT_IMAGE_SIZE = 100;

function handleDirection(handle: CropHandle): { x: -1 | 0 | 1; y: -1 | 0 | 1 } {
  return {
    x: handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0,
    y: handle.startsWith('n') ? -1 : handle.startsWith('s') ? 1 : 0,
  };
}

function withCrop(props: ImageProps, crop: ImageCrop | undefined): JsonObject {
  const next: Record<string, unknown> = { ...props };
  delete next.crop;

  if (crop !== undefined) {
    next.crop = { ...crop };
  }

  return next as JsonObject;
}

export class ImagesController {
  readonly api: ImagesApi;
  #crop: ImageCropState | undefined;
  #cropSession = 0;

  readonly #host: EditingHost<HostEditor>;
  readonly #assets: AssetController;
  readonly #maskRegistry: MaskRegistry;
  readonly #onMasksChange: () => void;

  constructor(
    host: EditingHost<HostEditor>,
    assets: AssetController,
    maskRegistry: MaskRegistry,
    onMasksChange: () => void,
  ) {
    this.#host = host;
    this.#assets = assets;
    this.#maskRegistry = maskRegistry;
    this.#onMasksChange = onMasksChange;
    this.api = {
      insert: (input, options) => this.#insert(input, options),
      replace: (id, source) => this.#replace(id, source),
      resetCrop: (ids, options) => this.#resetCrop(ids, options),
      setCrop: (id, crop, options) => this.#setCrop(id, crop, options),
      setMask: (ids, mask, options) => this.#setMask(ids, mask, options),
      canCrop: (id) => this.#canCrop(id),
      startCrop: (id) => this.#startCrop(id),
      stopCrop: () => this.#setCropState(undefined),
      cropping: () => this.#crop,
      panSession: (id, down) => this.#panSession(id, down),
      registerMask: (mask, options) => {
        this.#maskRegistry.register(mask, options);
        this.#onMasksChange();
      },
      masks: () => this.#maskRegistry.list(),
    };
  }

  #image(id: ElementId): ElementRecord | undefined {
    const element = this.#host.editor.elements.get(id);
    return element !== undefined && isImageElement(element) ? element : undefined;
  }

  async #allowed(request: AssetInsertRequest): Promise<boolean> {
    const hook = this.#assets.api.settings().beforeInsert;
    return hook === undefined ? true : (await hook(request)) !== false;
  }

  async #insert(input: ImageInsertInput, options: TransactionOptions = {}): Promise<ElementId> {
    const editor = this.#host.editor;
    const sources = [input.assetId, input.file, input.url].filter((value) => value !== undefined);

    if (sources.length !== 1) {
      throw new ValidationError('Insert exactly one of assetId, file or url.');
    }

    const request: AssetInsertRequest = {
      source: input.source ?? (input.url === undefined ? 'api' : 'url'),
      ...(input.file === undefined ? {} : { file: input.file }),
      ...(input.url === undefined ? {} : { url: input.url }),
    };

    if (!(await this.#allowed(request))) {
      throw new ValidationError('The host rejected the image insertion.');
    }

    let prepared: PreparedFile | undefined;
    let urlAsset: { src: string; width?: number; height?: number } | undefined;
    let existing: AssetRecord | undefined;

    if (input.file !== undefined) {
      prepared = await this.#assets.api.prepareFile(input.file);
    } else if (input.url !== undefined) {
      urlAsset = await this.#assets.prepareUrl(input.url);
    } else if (input.assetId !== undefined) {
      existing = this.#assets.api.get(input.assetId);

      if (existing === undefined) {
        throw new NotFoundError(`Asset "${input.assetId}" does not exist.`);
      }
    }

    const naturalWidth = prepared?.width ?? urlAsset?.width ?? existing?.width ?? 0;
    const naturalHeight = prepared?.height ?? urlAsset?.height ?? existing?.height ?? 0;
    const size = this.#placementSize(naturalWidth, naturalHeight, input);
    const visible = editor.viewport.visibleBounds();
    const centerX = input.x ?? (visible.minX + visible.maxX) / 2;
    const centerY = input.y ?? (visible.minY + visible.maxY) / 2;
    const assetId = input.assetId ?? asAssetId(this.#host.nextId());

    if (input.mask !== undefined && !this.#maskRegistry.has(input.mask)) {
      throw new ValidationError(`Mask "${input.mask}" is not registered.`);
    }

    if (prepared !== undefined) {
      this.#assets.api.attachFile(assetId, prepared);
    }

    return editor.transact(
      (transaction) => {
        if (prepared !== undefined) {
          transaction.assets.create(this.#assets.pendingInput(prepared, assetId));
        } else if (urlAsset !== undefined) {
          transaction.assets.create({
            id: assetId,
            type: 'image',
            status: 'ready',
            src: urlAsset.src,
            ...(urlAsset.width === undefined ? {} : { width: urlAsset.width }),
            ...(urlAsset.height === undefined ? {} : { height: urlAsset.height }),
          });
        }

        return transaction.elements.create({
          type: IMAGE_TYPE,
          ...(input.id === undefined ? {} : { id: input.id }),
          ...(input.layerId === undefined ? {} : { layerId: input.layerId }),
          x: centerX - size.w / 2,
          y: centerY - size.h / 2,
          w: size.w,
          h: size.h,
          aspectLocked: true,
          props: {
            assetId,
            naturalWidth,
            naturalHeight,
            ...(input.mask === undefined || input.mask === 'rect' ? {} : { mask: input.mask }),
          },
        } as never);
      },
      { label: 'Insert image', ...options },
    ) as ElementId;
  }

  #placementSize(
    naturalWidth: number,
    naturalHeight: number,
    input: ImageInsertInput,
  ): { w: number; h: number } {
    const aspect = naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : 1;

    if (input.w !== undefined && input.h !== undefined) {
      return { w: input.w, h: input.h };
    }

    if (input.w !== undefined) {
      return { w: input.w, h: input.w / aspect };
    }

    if (input.h !== undefined) {
      return { w: input.h * aspect, h: input.h };
    }

    const visible = this.#host.editor.viewport.visibleBounds();
    const maxWidth = Math.max(1, (visible.maxX - visible.minX) / 2);
    const maxHeight = Math.max(1, (visible.maxY - visible.minY) / 2);
    const width = naturalWidth > 0 ? naturalWidth : DEFAULT_IMAGE_SIZE;
    const height = naturalHeight > 0 ? naturalHeight : DEFAULT_IMAGE_SIZE;
    const scale = Math.min(1, maxWidth / width, maxHeight / height);
    return { w: width * scale, h: height * scale };
  }

  async #replace(id: ElementId, source: string | AssetBlob): Promise<void> {
    const element = this.#image(id);

    if (element === undefined) {
      throw new NotFoundError(`Image "${id}" does not exist.`);
    }

    if (!this.#host.editor.permissions.can('core.edit.content', id)) {
      throw new PermissionDeniedError('core.edit.content', `element "${id}"`);
    }

    const assetId = asAssetId(this.#host.nextId());
    let prepared: PreparedFile | undefined;
    let urlAsset: { src: string; width?: number; height?: number } | undefined;

    if (typeof source === 'string') {
      urlAsset = await this.#assets.prepareUrl(source);
    } else {
      prepared = await this.#assets.api.prepareFile(source);
      this.#assets.api.attachFile(assetId, prepared);
    }

    const width = prepared?.width ?? urlAsset?.width ?? 0;
    const height = prepared?.height ?? urlAsset?.height ?? 0;
    const props = readImageProps(this.#image(id) ?? element);
    this.#host.editor.transact(
      (transaction) => {
        transaction.assets.create(
          prepared !== undefined
            ? this.#assets.pendingInput(prepared, assetId)
            : {
                id: assetId,
                type: 'image',
                status: 'ready',
                src: (urlAsset as { src: string }).src,
                ...(width > 0 ? { width, height } : {}),
              },
        );
        transaction.elements.update(id, {
          props: withCrop(
            { ...props, assetId, naturalWidth: width, naturalHeight: height },
            undefined,
          ),
        } as ElementUpdate);
      },
      { label: 'Replace image' },
    );
  }

  #resetCrop(ids: readonly ElementId[], options: TransactionOptions = {}): void {
    const updates: [ElementId, ElementUpdate][] = [];

    for (const id of ids) {
      const element = this.#image(id);

      if (element === undefined) {
        continue;
      }

      const props = readImageProps(element);

      if (props.crop === undefined || props.naturalWidth <= 0 || props.naturalHeight <= 0) {
        continue;
      }

      const scaleX = element.w / props.crop.width;
      const scaleY = element.h / props.crop.height;
      const w = props.naturalWidth * scaleX;
      const h = props.naturalHeight * scaleY;
      const matrix = elementMatrix(element);
      const localCenter = {
        x: (-props.crop.x + props.naturalWidth / 2) * scaleX,
        y: (-props.crop.y + props.naturalHeight / 2) * scaleY,
      };
      const center = applyMatrix(matrix, localCenter);
      updates.push([
        id,
        {
          x: center.x - w / 2,
          y: center.y - h / 2,
          w,
          h,
          props: withCrop(props, undefined),
        } as ElementUpdate,
      ]);
    }

    if (updates.length === 0) {
      return;
    }

    this.#host.editor.transact(
      (transaction) => {
        for (const [id, patch] of updates) {
          transaction.elements.update(id, patch);
        }
      },
      { label: 'Reset crop', ...options },
    );
  }

  #setCrop(id: ElementId, crop: ImageCrop | undefined, options: TransactionOptions = {}): void {
    const element = this.#image(id);

    if (element === undefined) {
      throw new NotFoundError(`Image "${id}" does not exist.`);
    }

    const props = readImageProps(element);
    const clamped = clampCrop(crop, props.naturalWidth, props.naturalHeight);
    this.#host.editor.transact(
      (transaction) =>
        transaction.elements.update(id, {
          props: withCrop(props, clamped),
        } as ElementUpdate),
      { label: 'Crop image', ...options },
    );
  }

  #setMask(ids: readonly ElementId[], mask: MaskId, options: TransactionOptions = {}): void {
    if (!isMaskId(mask) || !this.#maskRegistry.has(mask)) {
      throw new ValidationError(`Mask "${String(mask)}" is not registered.`);
    }

    const targets = ids.filter((id) => this.#image(id) !== undefined);

    if (targets.length === 0) {
      return;
    }

    this.#host.editor.transact(
      (transaction) => {
        for (const id of targets) {
          const element = transaction.elements.get(id);

          if (element === undefined) {
            continue;
          }

          const props: Record<string, unknown> = { ...readImageProps(element) };
          delete props.mask;

          if (mask !== 'rect') {
            props.mask = mask;
          }

          transaction.elements.update(id, { props } as ElementUpdate);
        }
      },
      { label: 'Set image mask', ...options },
    );
  }

  #canCrop(id: ElementId): boolean {
    const editor = this.#host.editor;
    const element = this.#image(id);

    if (element === undefined || editor.elements.isLocked(id)) {
      return false;
    }

    const props = readImageProps(element);
    return (
      props.naturalWidth > 0 && props.naturalHeight > 0 && editor.permissions.can('core.resize', id)
    );
  }

  #startCrop(id: ElementId): void {
    if (!this.#canCrop(id)) {
      throw new PermissionDeniedError('core.resize', `element "${id}"`);
    }

    this.#host.editor.linear.exit();

    if (
      this.#host.editor.selection.get().length !== 1 ||
      this.#host.editor.selection.get()[0] !== id
    ) {
      this.#host.editor.selection.set([id]);
    }

    this.#cropSession += 1;
    this.#setCropState({ id });
  }

  #setCropState(state: ImageCropState | undefined): void {
    if (this.#crop?.id === state?.id) {
      return;
    }

    this.#crop = state === undefined ? undefined : Object.freeze({ ...state });
    this.#host.emit('image.crop', { id: state?.id });
  }

  revalidate(): void {
    const crop = this.#crop;

    if (crop === undefined) {
      return;
    }

    const selection = this.#host.editor.selection.get();

    if (!this.#canCrop(crop.id) || selection.length !== 1 || selection[0] !== crop.id) {
      this.#setCropState(undefined);
    }
  }

  /** Crop handles at the element box while cropping; `undefined` keeps other handles. */
  handles(records: readonly ElementRecord[]): readonly SelectionHandle[] | undefined {
    const crop = this.#crop;
    const element = records.length === 1 ? records[0] : undefined;

    if (crop === undefined || element === undefined || element.id !== crop.id) {
      return undefined;
    }

    const matrix = elementMatrix(element);
    return CROP_HANDLES.map((handle) => {
      const direction = handleDirection(handle);
      const local = {
        x: ((direction.x + 1) / 2) * element.w,
        y: ((direction.y + 1) / 2) * element.h,
      };
      return {
        id: `crop:${handle}`,
        kind: 'point' as const,
        position: applyMatrix(matrix, local),
        cursor:
          direction.x === 0
            ? 'ns-resize'
            : direction.y === 0
              ? 'ew-resize'
              : direction.x === direction.y
                ? 'nwse-resize'
                : 'nesw-resize',
        elementId: element.id,
      };
    });
  }

  #localDelta(element: ElementRecord, from: Point, to: Point): Point {
    const inverse = invertMatrix(elementMatrix(element));
    const a = applyMatrix(inverse, from);
    const b = applyMatrix(inverse, to);
    return { x: b.x - a.x, y: b.y - a.y };
  }

  /** Drag session for a crop handle. */
  session(handle: SelectionHandle, down: ToolPointerEvent): PointerSession | undefined {
    if (!handle.id.startsWith('crop:') || handle.elementId === undefined) {
      return undefined;
    }

    const name = handle.id.slice(5) as CropHandle;
    const element = this.#image(handle.elementId);

    if (element === undefined || !CROP_HANDLES.includes(name) || !this.#canCrop(element.id)) {
      return undefined;
    }

    const props = readImageProps(element);
    const source = imageSourceRect(props);
    const scaleX = element.w / source.width;
    const scaleY = element.h / source.height;
    const direction = handleDirection(name);
    const editor = this.#host.editor;
    const gesture = editor.interactions.begin({
      kind: 'crop',
      elementIds: [element.id],
      toolId: editor.tools.active(),
      pointerId: down.pointerId,
    });
    const minimum = MIN_CROP_SIZE / editor.viewport.get().zoom;

    const update = (event: ToolPointerEvent): void => {
      if (!gesture.isActive()) {
        return;
      }

      const delta = this.#localDelta(element, down.world, event.world);
      let minX = 0;
      let minY = 0;
      let maxX = element.w;
      let maxY = element.h;

      if (direction.x < 0) {
        minX = Math.min(Math.max(delta.x, -source.x * scaleX), maxX - minimum);
      } else if (direction.x > 0) {
        maxX = Math.max(
          Math.min(element.w + delta.x, (props.naturalWidth - source.x) * scaleX),
          minimum,
        );
      }

      if (direction.y < 0) {
        minY = Math.min(Math.max(delta.y, -source.y * scaleY), maxY - minimum);
      } else if (direction.y > 0) {
        maxY = Math.max(
          Math.min(element.h + delta.y, (props.naturalHeight - source.y) * scaleY),
          minimum,
        );
      }

      const crop = clampCrop(
        {
          x: source.x + minX / scaleX,
          y: source.y + minY / scaleY,
          width: (maxX - minX) / scaleX,
          height: (maxY - minY) / scaleY,
        },
        props.naturalWidth,
        props.naturalHeight,
      );
      const w = maxX - minX;
      const h = maxY - minY;
      const center = applyMatrix(elementMatrix(element), {
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
      });
      gesture.preview(element.id, {
        x: center.x - w / 2,
        y: center.y - h / 2,
        w,
        h,
        props: withCrop(props, crop),
      } as ElementUpdate);
    };

    return {
      onPointerMove: update,
      onPointerUp: (event) => {
        update(event);

        if (gesture.isActive()) {
          gesture.commit({
            label: 'Crop image',
            mergeKey: `crop:${this.#cropSession}:${element.id}`,
          });
        }
      },
      onCancel: () => gesture.cancel(),
    };
  }

  #panSession(id: ElementId, down: ToolPointerEvent): PointerSession | 'pass' | 'consume' {
    const element = this.#image(id);

    if (element === undefined || down.button !== 0 || !this.#canCrop(id)) {
      return 'pass';
    }

    const props = readImageProps(element);

    if (props.crop === undefined) {
      return 'consume';
    }

    const crop = props.crop;
    const scaleX = element.w / crop.width;
    const scaleY = element.h / crop.height;
    const editor = this.#host.editor;
    const gesture = editor.interactions.begin({
      kind: 'crop',
      elementIds: [id],
      toolId: editor.tools.active(),
      pointerId: down.pointerId,
    });
    const update = (event: ToolPointerEvent): void => {
      if (!gesture.isActive()) {
        return;
      }

      const delta = this.#localDelta(element, down.world, event.world);
      const x = Math.min(Math.max(crop.x - delta.x / scaleX, 0), props.naturalWidth - crop.width);
      const y = Math.min(Math.max(crop.y - delta.y / scaleY, 0), props.naturalHeight - crop.height);
      gesture.preview(id, {
        props: withCrop(props, { ...crop, x, y }),
      } as ElementUpdate);
    };

    return {
      onPointerMove: update,
      onPointerUp: (event) => {
        update(event);

        if (gesture.isActive()) {
          gesture.commit({
            label: 'Crop image',
            mergeKey: `crop:${this.#cropSession}:${id}`,
          });
        }
      },
      onCancel: () => gesture.cancel(),
    };
  }

  /**
   * Keeps image elements consistent with their assets for local commits: natural size
   * follows the asset when it is known or changes, and crops are clamped to it.
   */
  normalize(
    element: ElementRecord,
    assetOf: (id: AssetId) => AssetRecord | undefined,
  ): ElementUpdate | undefined {
    if (!isImageElement(element)) {
      return undefined;
    }

    const props = readImageProps(element);
    const asset = props.assetId === '' ? undefined : assetOf(asAssetId(props.assetId));
    let naturalWidth = props.naturalWidth;
    let naturalHeight = props.naturalHeight;

    if (
      asset?.width !== undefined &&
      asset.height !== undefined &&
      asset.width > 0 &&
      asset.height > 0
    ) {
      naturalWidth = asset.width;
      naturalHeight = asset.height;
    }

    const crop = clampCrop(props.crop, naturalWidth, naturalHeight);
    const changed =
      naturalWidth !== props.naturalWidth ||
      naturalHeight !== props.naturalHeight ||
      JSON.stringify(crop) !== JSON.stringify(props.crop);

    return changed
      ? ({
          props: withCrop({ ...props, naturalWidth, naturalHeight }, crop),
        } as ElementUpdate)
      : undefined;
  }

  /** Element ids that need normalization after a set of changed element and asset ids. */
  affected(elementIds: readonly ElementId[], assetIds: readonly AssetId[]): ElementId[] {
    const result = new Set<ElementId>(elementIds);

    for (const assetId of assetIds) {
      for (const elementId of this.#assets.api.references(assetId)) {
        result.add(asElementId(elementId));
      }
    }

    return [...result];
  }
}
