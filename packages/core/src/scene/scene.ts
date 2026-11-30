import {
  boxContainsPoint,
  boxIntersects,
  boxUnion,
  containedInBox,
  containsPoint,
  distanceToOutline,
  elementMatrix,
  expandBox,
  invertMatrix,
  applyMatrix,
  intersectsBox,
  shapeBounds,
  transformBox,
} from '../geometry/index.js';
import type { Box, BoundsKind, Point, Shape } from '../geometry/types.js';
import { NotFoundError, ValidationError, toError } from '../errors.js';
import type { ElementDefinition } from '../model/elements.js';
import { asElementId, type ElementId, type LayerId } from '../model/ids.js';
import { resolveStyle, type ElementStyleDefaults } from '../model/style.js';
import type { DocumentRecord, ElementRecord, RecordKind } from '../model/types.js';
import { recordKey } from '../model/records.js';
import { FRAME_TYPE } from '../model/frame.js';
import type { ChangeOperation, ChangeSet } from '../tx/change-set.js';
import { LayerOrder } from './order.js';
import { SpatialIndex } from '../spatial/index.js';

export interface HitTestOptions {
  readonly tolerance?: number;
  readonly screenTolerance?: number;
  readonly includeHidden?: boolean;
  readonly includeRestricted?: boolean;
  readonly includeLocked?: boolean;
  readonly layerIds?: readonly LayerId[];
  readonly filter?: (element: ElementRecord) => boolean;
  readonly limit?: number;
  readonly selectedIds?: readonly ElementId[];
}

export interface IntersectingOptions {
  readonly mode?: 'intersect' | 'contain';
  readonly test?: 'shape' | 'bounds';
  readonly includeHidden?: boolean;
  readonly includeRestricted?: boolean;
  readonly order?: 'render' | 'none';
}

export interface ElementGeometryResult {
  readonly shape: Shape;
  readonly matrix: ReturnType<typeof elementMatrix>;
}

export interface SceneOptions {
  readonly getDefinition: (element: ElementRecord) => ElementDefinition | undefined;
  readonly getZoom: () => number;
  readonly getStyleDefaults?: (element: ElementRecord) => ElementStyleDefaults | undefined;
  /** Local-space box of a label placed outside the element shape (connector labels). */
  readonly getLabelBox?: (element: ElementRecord) => Box | undefined;
  readonly reportError?: (error: Error, context: string) => void;
}

function isElementRecord(record: DocumentRecord | undefined): record is ElementRecord {
  return record?.kind === 'element';
}

function operationKind(operation: ChangeOperation): RecordKind {
  return operation.op === 'put' ? operation.record.kind : operation.kind;
}

function operationId(operation: ChangeOperation): string {
  return operation.op === 'put' ? operation.record.id : operation.id;
}

export class SceneIndex {
  readonly layers = new LayerOrder();

  readonly #spatial = new SpatialIndex();
  #records: ReadonlyMap<string, DocumentRecord> = new Map();
  readonly #getDefinition: SceneOptions['getDefinition'];
  readonly #getZoom: SceneOptions['getZoom'];
  readonly #getStyleDefaults: SceneOptions['getStyleDefaults'];
  readonly #getLabelBox: SceneOptions['getLabelBox'];
  readonly #reportError: (error: Error, context: string) => void;
  #viewFilter: ((element: ElementRecord) => boolean) | undefined;
  /** Frames are hit on a screen-sized name label outside their indexed bounds. */
  readonly #frameIds = new Set<ElementId>();
  /**
   * Geometry and bounds per record. Records are immutable, so a record is its own cache key;
   * anything else they depend on (definitions, style defaults, text layout, fonts, masks)
   * rebuilds the scene, which drops the caches.
   */
  #geometryCache = new WeakMap<ElementRecord, ElementGeometryResult>();
  #boundsCache = new WeakMap<ElementRecord, Partial<Record<BoundsKind, Box>>>();
  /** Whole-document results (queries, content bounds) for the current document version. */
  #memo = new Map<string, unknown>();

  /** Drops memoized whole-document results; call when visibility rules change. */
  invalidate(): void {
    this.#memo.clear();
  }

  /** A whole-document result, computed once per document version (and visibility rules). */
  memoized<Value>(key: string, compute: () => Value): Value {
    if (this.#memo.has(key)) {
      return this.#memo.get(key) as Value;
    }

    const value = compute();
    this.#memo.set(key, value);
    return value;
  }

  constructor(options: SceneOptions, records: ReadonlyMap<string, DocumentRecord>) {
    this.#getDefinition = options.getDefinition;
    this.#getZoom = options.getZoom;
    this.#getStyleDefaults = options.getStyleDefaults;
    this.#getLabelBox = options.getLabelBox;
    this.#reportError = options.reportError ?? (() => undefined);
    this.rebuild(records);
  }

  dispose(): void {
    this.#spatial.clear();
    this.layers.clear();
    this.#records = new Map();
  }

  rebuild(records: ReadonlyMap<string, DocumentRecord>): void {
    this.#records = records;
    this.#clearCaches();
    this.layers.rebuild(records.values());
    this.#frameIds.clear();

    for (const record of records.values()) {
      if (isElementRecord(record) && record.type === FRAME_TYPE) {
        this.#frameIds.add(record.id);
      }
    }

    this.#spatial.rebuild(
      [...records.values()]
        .filter(isElementRecord)
        .map((element) => [element.id, this.#boundsOf(element, 'visual')] as const),
    );
  }

  applyChanges(
    changeSet: ChangeSet,
    previous: ReadonlyMap<string, DocumentRecord>,
    next: ReadonlyMap<string, DocumentRecord>,
  ): void {
    this.#records = next;
    this.#memo.clear();
    const changedLayers = changeSet.ops.some((operation) => operationKind(operation) === 'layer');

    if (changedLayers) {
      this.layers.rebuild(next.values());
    }

    const changedElements = new Set<ElementId>();

    for (const operation of changeSet.ops) {
      if (operationKind(operation) !== 'element') {
        continue;
      }

      const id = asElementId(operationId(operation));
      changedElements.add(id);
    }

    for (const id of changedElements) {
      const before = previous.get(recordKey('element', id));
      const after = next.get(recordKey('element', id));

      if (before === after) {
        continue;
      }

      this.#spatial.set(id, isElementRecord(after) ? this.#boundsOf(after, 'visual') : undefined);

      if (isElementRecord(after) && after.type === FRAME_TYPE) {
        this.#frameIds.add(id);
      } else {
        this.#frameIds.delete(id);
      }
    }
  }

  refreshType(type: string, records: ReadonlyMap<string, DocumentRecord>): void {
    this.#records = records;
    this.#clearCaches();

    for (const record of records.values()) {
      if (record.kind === 'element' && record.type === type) {
        this.#spatial.set(record.id, this.#boundsOf(record, 'visual'));
      }
    }
  }

  getRecord(kind: RecordKind, id: string): DocumentRecord | undefined {
    return this.#records.get(recordKey(kind, id));
  }

  getElement(id: ElementId): ElementRecord | undefined {
    const record = this.#records.get(recordKey('element', id));
    return isElementRecord(record) ? record : undefined;
  }

  geometry(id: ElementId): ElementGeometryResult | undefined {
    const element = this.getElement(id);
    return element === undefined ? undefined : this.#geometryOf(element);
  }

  bounds(id: ElementId, kind: BoundsKind = 'geometric'): Box | undefined {
    const element = this.getElement(id);
    return element === undefined ? undefined : this.#boundsOf(element, kind);
  }

  contentBounds(
    options: {
      readonly includeHidden?: boolean;
      readonly includeRestricted?: boolean;
    } = {},
  ): Box | undefined {
    return this.memoized(
      `content:${options.includeHidden === true}:${options.includeRestricted === true}`,
      () => this.#computeContentBounds(options),
    );
  }

  #computeContentBounds(options: {
    readonly includeHidden?: boolean;
    readonly includeRestricted?: boolean;
  }): Box | undefined {
    let bounds: Box | undefined;

    for (const record of this.#records.values()) {
      if (!isElementRecord(record)) {
        continue;
      }

      if (!options.includeHidden && this.#isHidden(record)) {
        continue;
      }

      if (!options.includeRestricted && !this.isViewable(record)) {
        continue;
      }

      bounds = boxUnion(bounds, this.#boundsOf(record, 'visual'));
    }

    return bounds;
  }

  inRenderOrder(
    filter: {
      readonly type?: string;
      readonly layerId?: LayerId;
      readonly includeHidden?: boolean;
      readonly includeRestricted?: boolean;
    } = {},
  ): readonly ElementRecord[] {
    return this.memoized(
      `order:${filter.type ?? ''}:${filter.layerId ?? ''}:${filter.includeHidden === true}:${filter.includeRestricted === true}`,
      () => Object.freeze(this.#computeRenderOrder(filter)),
    );
  }

  #computeRenderOrder(filter: {
    readonly type?: string;
    readonly layerId?: LayerId;
    readonly includeHidden?: boolean;
    readonly includeRestricted?: boolean;
  }): ElementRecord[] {
    const elements = [...this.#records.values()].filter((record): record is ElementRecord => {
      if (!isElementRecord(record)) {
        return false;
      }

      if (filter.type !== undefined && record.type !== filter.type) {
        return false;
      }

      if (filter.layerId !== undefined && record.layerId !== filter.layerId) {
        return false;
      }

      return (
        (filter.includeHidden === true || !this.#isHidden(record)) &&
        (filter.includeRestricted === true || this.isViewable(record))
      );
    });

    return elements.sort((left, right) => this.layers.compareElements(left, right));
  }

  hitTest(worldPoint: Point, options: HitTestOptions = {}): readonly ElementId[] {
    const screenTolerance = options.screenTolerance ?? 8;
    const tolerance = options.tolerance ?? screenTolerance / Math.max(this.#getZoom(), 1e-12);
    const searchBox = expandBox(
      {
        minX: worldPoint.x,
        minY: worldPoint.y,
        maxX: worldPoint.x,
        maxY: worldPoint.y,
      },
      tolerance,
    );
    const found = new Set(this.#spatial.search(searchBox));

    for (const id of this.#frameIds) {
      found.add(id);
    }

    const candidates = [...found]
      .map((id) => this.getElement(id))
      .filter((element): element is ElementRecord => element !== undefined)
      .filter((element) => this.#matchesHitFilters(element, options));
    candidates.sort((left, right) => this.layers.compareElements(right, left));

    const hits: ElementId[] = [];
    const selected = new Set(options.selectedIds ?? []);

    for (const element of candidates) {
      if (this.#hitElement(element, worldPoint, tolerance, selected.has(element.id))) {
        hits.push(element.id);

        if (hits.length >= (options.limit ?? 1)) {
          break;
        }
      }
    }

    return hits;
  }

  intersecting(worldBox: Box, options: IntersectingOptions = {}): readonly ElementRecord[] {
    const candidates = this.#spatial
      .search(worldBox)
      .map((id) => this.getElement(id))
      .filter((element): element is ElementRecord => element !== undefined)
      .filter((element) => options.includeHidden === true || !this.#isHidden(element))
      .filter((element) => options.includeRestricted === true || this.isViewable(element))
      .filter((element) => {
        if (options.test === 'bounds') {
          const bounds = this.#boundsOf(element, 'visual');
          return options.mode === 'contain'
            ? bounds.minX >= worldBox.minX &&
                bounds.minY >= worldBox.minY &&
                bounds.maxX <= worldBox.maxX &&
                bounds.maxY <= worldBox.maxY
            : boxIntersects(bounds, worldBox);
        }

        const { shape, matrix } = this.#geometryOf(element);
        return options.mode === 'contain'
          ? containedInBox(shape, matrix, worldBox)
          : intersectsBox(shape, matrix, worldBox);
      });

    if (options.order === 'render') {
      candidates.sort((left, right) => this.layers.compareElements(left, right));
    }

    return candidates;
  }

  #clearCaches(): void {
    this.#memo.clear();
    this.#geometryCache = new WeakMap();
    this.#boundsCache = new WeakMap();
  }

  #geometryOf(element: ElementRecord): ElementGeometryResult {
    let geometry = this.#geometryCache.get(element);

    if (geometry === undefined) {
      geometry = this.#computeGeometry(element);
      this.#geometryCache.set(element, geometry);
    }

    return geometry;
  }

  #computeGeometry(element: ElementRecord): ElementGeometryResult {
    const definition = this.#getDefinition(element);
    const fallback: Shape = {
      kind: 'rect',
      x: 0,
      y: 0,
      width: element.w,
      height: element.h,
    };
    const shapeFunction = definition?.geometry?.shape;
    let shape: Shape = fallback;

    if (shapeFunction !== undefined) {
      try {
        const custom = shapeFunction(element);

        if (isBoxValid(shapeBounds(custom))) {
          shape = custom;
        } else {
          this.#reportError(
            new ValidationError(`Element type "${element.type}" returned invalid geometry.`),
            `geometry:${element.type}`,
          );
        }
      } catch (error) {
        this.#reportError(toError(error), `geometry:${element.type}`);
      }
    }

    return { shape, matrix: elementMatrix(element) };
  }

  #boundsOf(element: ElementRecord, kind: BoundsKind): Box {
    let cached = this.#boundsCache.get(element);

    if (cached === undefined) {
      cached = {};
      this.#boundsCache.set(element, cached);
    }

    let bounds = cached[kind];

    if (bounds === undefined) {
      bounds = this.#computeBounds(element, kind);
      cached[kind] = bounds;
    }

    return bounds;
  }

  #computeBounds(element: ElementRecord, kind: BoundsKind): Box {
    const definition = this.#getDefinition(element);
    const geometry = this.#geometryOf(element);
    const override = this.#callGeometry(element, () =>
      definition?.geometry?.bounds?.(element, kind),
    );
    const shapeBox =
      override !== undefined && isBoxValid(override) ? override : shapeBounds(geometry.shape);
    const labelBox = this.#labelBoxOf(element);
    const localBounds =
      labelBox === undefined ? shapeBox : (boxUnion(shapeBox, labelBox) ?? shapeBox);
    let bounds = transformBox(localBounds, geometry.matrix);

    if (kind === 'visual') {
      const customPadding = this.#callGeometry(element, () =>
        definition?.geometry?.visualPadding?.(element),
      );
      const padding =
        resolveStyle(element, this.#getStyleDefaults?.(element)).strokeWidth / 2 +
        (customPadding !== undefined && Number.isFinite(customPadding)
          ? Math.max(0, customPadding)
          : 0);
      bounds = expandBox(bounds, padding);
    }

    return isBoxValid(bounds)
      ? bounds
      : transformBox({ minX: 0, minY: 0, maxX: element.w, maxY: element.h }, geometry.matrix);
  }

  #callGeometry<Value>(element: ElementRecord, operation: () => Value): Value | undefined {
    try {
      return operation();
    } catch (error) {
      this.#reportError(toError(error), `geometry:${element.type}`);
      return undefined;
    }
  }

  #isHidden(element: ElementRecord): boolean {
    return element.hidden || this.layers.effective(element.layerId).hidden;
  }

  setViewFilter(filter: ((element: ElementRecord) => boolean) | undefined): void {
    this.#viewFilter = filter;
    this.#memo.clear();
  }

  isViewable(element: ElementRecord): boolean {
    return this.#viewFilter === undefined || this.#viewFilter(element);
  }

  isLocked(element: ElementRecord): boolean {
    if (element.locked || this.layers.effective(element.layerId).locked) {
      return true;
    }

    const visited = new Set<string>();
    let groupId = element.groupId;

    while (groupId !== undefined && !visited.has(groupId)) {
      visited.add(groupId);
      const group = this.#records.get(recordKey('group', groupId));

      if (group?.kind !== 'group') {
        return false;
      }

      if (group.locked) {
        return true;
      }

      groupId = group.parentId;
    }

    return false;
  }

  #matchesHitFilters(element: ElementRecord, options: HitTestOptions): boolean {
    if (!options.includeHidden && this.#isHidden(element)) {
      return false;
    }

    if (!options.includeRestricted && !this.isViewable(element)) {
      return false;
    }

    if (options.includeLocked === false && this.isLocked(element)) {
      return false;
    }

    if (options.layerIds !== undefined && !options.layerIds.includes(element.layerId)) {
      return false;
    }

    return options.filter?.(element) ?? true;
  }

  geometryFor(element: ElementRecord): ElementGeometryResult {
    return this.#geometryOf(element);
  }

  boundsFor(element: ElementRecord, kind: BoundsKind = 'geometric'): Box {
    return this.#boundsOf(element, kind);
  }

  #labelBoxOf(element: ElementRecord): Box | undefined {
    if (this.#getLabelBox === undefined) {
      return undefined;
    }

    try {
      const box = this.#getLabelBox(element);
      return box !== undefined && isBoxValid(box) ? box : undefined;
    } catch (error) {
      this.#reportError(toError(error), `label:${element.type}`);
      return undefined;
    }
  }

  /** Frames clip their children: parts outside the frame cannot be hit. */
  #insideFrame(element: ElementRecord, worldPoint: Point): boolean {
    if (element.frameId === undefined) {
      return true;
    }

    const frame = this.getElement(element.frameId);

    if (frame === undefined || frame.type !== FRAME_TYPE) {
      return true;
    }

    const geometry = this.#geometryOf(frame);
    return containsPoint(geometry.shape, applyMatrix(invertMatrix(geometry.matrix), worldPoint));
  }

  #hitElement(
    element: ElementRecord,
    worldPoint: Point,
    tolerance: number,
    selected: boolean,
  ): boolean {
    if (!this.#insideFrame(element, worldPoint)) {
      return false;
    }

    const definition = this.#getDefinition(element);
    const geometry = this.#geometryOf(element);
    const localPoint = applyMatrix(invertMatrix(geometry.matrix), worldPoint);
    const style = resolveStyle(element, this.#getStyleDefaults?.(element));
    const customFilled = this.#callGeometry(element, () => definition?.geometry?.filled?.(element));
    const context = {
      tolerance,
      filled: customFilled ?? style.fillStyle !== 'none',
      zoom: this.#getZoom(),
      selected,
    };

    const labelBox = this.#labelBoxOf(element);

    if (labelBox !== undefined && boxContainsPoint(expandBox(labelBox, tolerance), localPoint)) {
      return true;
    }

    const customHitTest = definition?.geometry?.hitTest;

    if (customHitTest !== undefined) {
      return (
        this.#callGeometry(element, () => customHitTest(element, localPoint, context)) === true
      );
    }

    return (
      ((context.filled || selected) && containsPoint(geometry.shape, localPoint)) ||
      distanceToOutline(geometry.shape, localPoint) <= tolerance
    );
  }
}

export function requireElement(scene: SceneIndex, id: ElementId): ElementRecord {
  const element = scene.getElement(id);

  if (element === undefined) {
    throw new NotFoundError(`Element "${id}" does not exist.`);
  }

  return element;
}

export function isBoxValid(box: Box): boolean {
  return (
    Number.isFinite(box.minX) &&
    Number.isFinite(box.minY) &&
    Number.isFinite(box.maxX) &&
    Number.isFinite(box.maxY) &&
    box.minX <= box.maxX &&
    box.minY <= box.maxY
  );
}

export function isBoxVisible(box: Box, visibleBounds: Box): boolean {
  return boxIntersects(box, visibleBounds);
}
