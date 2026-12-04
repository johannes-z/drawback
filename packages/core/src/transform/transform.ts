import { CapabilityError, ValidationError } from '../errors.js';
import { boxUnion } from '../geometry/boxes.js';
import type { Box, Point } from '../geometry/types.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementCreateInput, ElementUpdate, HistoryMode } from '../editor.js';
import type { Binding } from '../bindings/types.js';
import type { ConnectorHooks, ElementCapabilities } from '../model/elements.js';
import { asElementId, asGroupId, type ElementId, type GroupId } from '../model/ids.js';
import type { GroupCreateInput } from '../model/record-inputs.js';
import { orderKeyBetween } from '../model/order.js';
import type { ChangeOrigin } from '../tx/change-set.js';
import type { ElementRecord, JsonValue } from '../model/types.js';
import {
  alignElements,
  distributeElements,
  elementCenter,
  flipElements,
  moveElements,
  resizeElement,
  rotateElements,
  scaleElements,
  snapAngle,
  type AlignEdge,
  type DistributeAxis,
  type FlipAxis,
  type ResizeHandle,
  type ResizeOptions,
} from './math.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements:
    | 'boundsFor'
    | 'capabilities'
    | 'definitionOf'
    | 'deleteMany'
    | 'get'
    | 'inRenderOrder'
    | 'isLocked';
  frames: true;
  groups: 'ancestors' | 'get' | 'members';
  layers: 'list';
  permissions: 'can';
  transact: true;
}>;

export interface TransformOptions {
  readonly origin?: ChangeOrigin;
  readonly history?: HistoryMode;
  readonly mergeKey?: string;
  readonly label?: string;
  readonly partial?: boolean;
}

export type TransformCapability = Exclude<keyof ElementCapabilities, 'resize'> | 'resize';

export type ResizeTarget =
  { readonly handle: ResizeHandle; readonly to: Point } | { readonly bounds: Box };

export interface TransformApi {
  move(ids: readonly ElementId[], delta: Point, options?: TransformOptions): void;
  resize(
    ids: readonly ElementId[],
    target: ResizeTarget,
    options?: TransformOptions & ResizeOptions,
  ): void;
  rotate(
    ids: readonly ElementId[],
    angle: number,
    options?: TransformOptions & {
      readonly origin?: Point;
      readonly snap?: number;
    },
  ): void;
  flip(ids: readonly ElementId[], axis: FlipAxis, options?: TransformOptions): void;
  align(ids: readonly ElementId[], edge: AlignEdge, options?: TransformOptions): void;
  distribute(ids: readonly ElementId[], axis: DistributeAxis, options?: TransformOptions): void;
  duplicate(
    ids: readonly ElementId[],
    options?: TransformOptions & { readonly offset?: Point },
  ): readonly ElementId[];
  delete(ids: readonly ElementId[], options?: TransformOptions): void;
  eligible(ids: readonly ElementId[], capability: TransformCapability): readonly ElementRecord[];
  plan: TransformPlanner;
}

export interface TransformPlanner {
  duplicates(
    elements: readonly ElementRecord[],
    offset: Point,
    createId: () => string,
  ): DuplicatePlan;
}

const PERMISSION_REQUIREMENTS: Readonly<Record<TransformCapability, readonly string[]>> = {
  select: ['core.view', 'core.select'],
  move: ['core.move'],
  resize: ['core.resize', 'core.move'],
  rotate: ['core.rotate', 'core.move'],
  flip: ['core.flip', 'core.move', 'core.rotate'],
  duplicate: ['core.duplicate'],
  delete: ['core.delete'],
  bindable: ['core.bind'],
};

export interface DuplicatePlan {
  readonly elements: readonly (ElementCreateInput & {
    readonly id: ElementId;
  })[];
  readonly groups: readonly (GroupCreateInput & { readonly id: GroupId })[];
}

function isPoint(value: unknown): value is Point {
  return (
    value !== null &&
    typeof value === 'object' &&
    Number.isFinite(Reflect.get(value, 'x')) &&
    Number.isFinite(Reflect.get(value, 'y'))
  );
}

/** Props of a connector's copy: ends bound to a copied element follow it, the others unbind. */
export function copiedConnectorProps(
  connector: ConnectorHooks | undefined,
  element: ElementRecord,
  idMap: ReadonlyMap<string, string>,
): JsonValue {
  if (connector === undefined) {
    return element.props;
  }

  const bindings = connector.endpoints(element);
  const remap = (binding: Binding | null): Binding | null => {
    const id = binding === null ? undefined : idMap.get(binding.elementId);
    return binding === null || id === undefined ? null : { ...binding, elementId: asElementId(id) };
  };
  return (
    connector.withBindings(element, { start: remap(bindings.start), end: remap(bindings.end) })
      .props ?? element.props
  );
}

export function remapReferences(value: JsonValue, idMap: ReadonlyMap<string, string>): JsonValue {
  if (typeof value === 'string') {
    return idMap.get(value) ?? value;
  }

  if (Array.isArray(value)) {
    return value.map((entry: JsonValue) => remapReferences(entry, idMap));
  }

  if (value !== null && typeof value === 'object') {
    const result: Record<string, JsonValue> = {};

    for (const [key, entry] of Object.entries(value)) {
      result[key] =
        key === 'elementId' && typeof entry === 'string' ? (idMap.get(entry) ?? entry) : entry;
    }

    return result;
  }

  return value;
}

export class TransformController {
  readonly api: TransformApi;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.api = {
      move: (ids, delta, options) => {
        if (!isPoint(delta)) {
          throw new ValidationError('Move delta must contain finite x and y values.');
        }

        const elements = this.#require(ids, 'move', options);
        this.#commit(moveElements(elements, delta), options, 'Move');
      },
      resize: (ids, target, options = {}) => {
        const elements = this.#require(ids, 'resize', options);
        const uniform = elements.some(
          (element) => this.#host.editor.elements.capabilities(element.id).resize === 'uniform',
        );
        const single = elements.length === 1 ? elements[0] : undefined;

        if ('bounds' in target) {
          const bounds = this.#bounds(elements);

          if (bounds === undefined) {
            return;
          }

          this.#commit(
            this.#fitToBounds(elements, bounds, target.bounds, uniform || elements.length > 1),
            options,
            'Resize',
          );
          return;
        }

        const patches =
          single !== undefined
            ? new Map([
                [
                  single.id,
                  resizeElement(single, target.handle, target.to, {
                    keepAspect: (options.keepAspect ?? false) || uniform,
                    fromCenter: options.fromCenter ?? false,
                  }),
                ],
              ])
            : scaleElements(
                elements,
                this.#bounds(elements) ?? this.#zeroBox(),
                target.handle,
                target.to,
                options,
              );
        this.#commit(patches, options, 'Resize');
      },
      rotate: (ids, angle, options = {}) => {
        if (!Number.isFinite(angle)) {
          throw new ValidationError('Rotation angle must be finite.');
        }

        const elements = this.#require(ids, 'rotate', options);
        const bounds = this.#bounds(elements);
        const origin =
          options.origin ??
          (bounds === undefined
            ? { x: 0, y: 0 }
            : {
                x: (bounds.minX + bounds.maxX) / 2,
                y: (bounds.minY + bounds.maxY) / 2,
              });
        const effectiveAngle = options.snap === undefined ? angle : snapAngle(angle, options.snap);
        this.#commit(rotateElements(elements, effectiveAngle, origin), options, 'Rotate');
      },
      flip: (ids, axis, options) => {
        const elements = this.#require(ids, 'flip', options);
        const bounds = this.#bounds(elements);

        if (bounds !== undefined) {
          this.#commit(flipElements(elements, axis, bounds), options, 'Flip');
        }
      },
      align: (ids, edge, options) => {
        const elements = this.#require(ids, 'move', options);
        this.#commit(alignElements(this.#withBounds(elements), edge), options, 'Align');
      },
      distribute: (ids, axis, options) => {
        const elements = this.#require(ids, 'move', options);
        this.#commit(distributeElements(this.#withBounds(elements), axis), options, 'Distribute');
      },
      duplicate: (ids, options = {}) => {
        const elements = this.#require(this.#withFrameChildren(ids), 'duplicate', options);
        const plan = this.#duplicates(elements, options.offset ?? { x: 10, y: 10 }, () =>
          this.#host.nextId(),
        );
        this.#host.editor.transact(
          (transaction) => {
            for (const group of plan.groups) {
              transaction.groups.create(group);
            }

            for (const input of plan.elements) {
              transaction.elements.create(input);
            }
          },
          this.#transactionOptions(options, 'Duplicate'),
        );
        return plan.elements.map((input) => input.id);
      },
      delete: (ids, options) => {
        const elements = this.#require(ids, 'delete', options);
        this.#host.editor.elements.deleteMany(
          elements.map((element) => element.id),
          this.#transactionOptions(options ?? {}, 'Delete'),
        );
      },
      eligible: (ids, capability) => this.#eligible(ids, capability),
      plan: {
        duplicates: (elements, offset, createId) => this.#duplicates(elements, offset, createId),
      },
    };
  }

  #eligible(ids: readonly ElementId[], capability: TransformCapability): ElementRecord[] {
    const editor = this.#host.editor;
    const result: ElementRecord[] = [];

    for (const id of new Set(ids)) {
      const element = editor.elements.get(id);

      if (element === undefined) {
        continue;
      }

      if (editor.elements.isLocked(id)) {
        continue;
      }

      const capabilities = editor.elements.capabilities(id);
      const allowed =
        capability === 'resize' ? capabilities.resize !== 'none' : capabilities[capability];

      if (
        allowed &&
        PERMISSION_REQUIREMENTS[capability].every((permission) =>
          editor.permissions.can(permission, id),
        ) &&
        (capability !== 'duplicate' ||
          editor.permissions.can('core.create', { layer: element.layerId }))
      ) {
        result.push(element);
      }
    }

    return result;
  }

  #require(
    ids: readonly ElementId[],
    capability: TransformCapability,
    options: TransformOptions = {},
  ): ElementRecord[] {
    const unique = [...new Set(ids)];
    const eligible = this.#eligible(unique, capability);

    if (unique.length > 0 && eligible.length === 0) {
      throw new CapabilityError(
        `No element can be ${capability === 'delete' ? 'deleted' : `transformed (${capability})`}.`,
      );
    }

    if (options.partial === false && eligible.length !== unique.length) {
      throw new CapabilityError(`Some elements do not allow "${capability}" or are locked.`);
    }

    return eligible;
  }

  #bounds(elements: readonly ElementRecord[]): Box | undefined {
    let bounds: Box | undefined;

    for (const element of elements) {
      bounds = boxUnion(bounds, this.#host.editor.elements.boundsFor(element, 'geometric'));
    }

    return bounds;
  }

  #zeroBox(): Box {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  #withBounds(
    elements: readonly ElementRecord[],
  ): { readonly element: ElementRecord; readonly bounds: Box }[] {
    return elements.map((element) => ({
      element,
      bounds: this.#host.editor.elements.boundsFor(element, 'geometric'),
    }));
  }

  #fitToBounds(
    elements: readonly ElementRecord[],
    from: Box,
    to: Box,
    proportional: boolean,
  ): Map<ElementId, ElementUpdate> {
    const fromWidth = Math.max(from.maxX - from.minX, 1e-9);
    const fromHeight = Math.max(from.maxY - from.minY, 1e-9);
    let scaleX = (to.maxX - to.minX) / fromWidth;
    let scaleY = (to.maxY - to.minY) / fromHeight;

    if (proportional) {
      const scale = Math.min(scaleX, scaleY);
      scaleX = scale;
      scaleY = scale;
    }

    const patches = new Map<ElementId, ElementUpdate>();

    for (const element of elements) {
      const center = elementCenter(element);
      const nextCenter = {
        x: to.minX + (center.x - from.minX) * scaleX,
        y: to.minY + (center.y - from.minY) * scaleY,
      };
      const width = element.w * scaleX;
      const height = element.h * scaleY;
      patches.set(element.id, {
        x: nextCenter.x - width / 2,
        y: nextCenter.y - height / 2,
        w: width,
        h: height,
      });
    }

    return patches;
  }

  /** Frames are duplicated together with their children. */
  #withFrameChildren(ids: readonly ElementId[]): readonly ElementId[] {
    const frames = this.#host.editor.frames;
    const result = new Set(ids);

    for (const id of ids) {
      for (const child of frames.children(id)) {
        result.add(child);
      }
    }

    return [...result];
  }

  #duplicates(
    input: readonly ElementRecord[],
    offset: Point,
    createId: () => string,
  ): DuplicatePlan {
    const editor = this.#host.editor;
    const given = new Set(input.map((element) => element.id));
    const elements = [
      ...input,
      ...this.#withFrameChildren([...given])
        .filter((id) => !given.has(id))
        .map((id) => editor.elements.get(id))
        .filter((element): element is ElementRecord => element !== undefined),
    ];
    const groupMap = this.#duplicateGroups(elements, createId);
    const layerRanks = new Map(editor.layers.list().map((layer, index) => [layer.id, index]));
    const ordered = [...elements].sort(
      (left, right) =>
        (layerRanks.get(left.layerId) ?? 0) - (layerRanks.get(right.layerId) ?? 0) ||
        (left.order < right.order ? -1 : left.order > right.order ? 1 : 0),
    );
    const idMap = new Map<string, string>();

    for (const element of ordered) {
      idMap.set(element.id, createId());
    }

    // Render order keeps each original's next sibling stable: one position map per layer.
    const layerOrders = new Map<
      string,
      { readonly siblings: readonly ElementRecord[]; readonly index: Map<string, number> }
    >();

    const elementInputs = ordered.map((element) => {
      let layer = layerOrders.get(element.layerId);

      if (layer === undefined) {
        const siblings = editor.elements.inRenderOrder({
          layerId: element.layerId,
          includeHidden: true,
        });
        layer = { siblings, index: new Map(siblings.map((sibling, at) => [sibling.id, at])) };
        layerOrders.set(element.layerId, layer);
      }

      const position = layer.index.get(element.id) ?? layer.siblings.length - 1;
      const next = layer.siblings[position + 1];
      const order = orderKeyBetween(element.order, next?.order ?? null);
      const input: ElementCreateInput & { readonly id: ElementId } = {
        id: asElementId(idMap.get(element.id) ?? createId()),
        type: element.type,
        layerId: element.layerId,
        order,
        x: element.x + offset.x,
        y: element.y + offset.y,
        w: element.w,
        h: element.h,
        rotation: element.rotation,
        flipX: element.flipX,
        flipY: element.flipY,
        hidden: element.hidden,
        locked: element.locked,
        opacity: element.opacity,
        props: this.#duplicateProps(element, idMap),
        ...(element.aspectLocked === undefined ? {} : { aspectLocked: element.aspectLocked }),
        ...(element.groupId === undefined
          ? {}
          : { groupId: groupMap.get(element.groupId)?.id ?? element.groupId }),
        ...(element.frameId === undefined
          ? {}
          : {
              frameId: asElementId(idMap.get(element.frameId) ?? element.frameId),
            }),
        ...(element.name === undefined ? {} : { name: element.name }),
        ...(element.style === undefined ? {} : { style: element.style }),
        ...(element.label === undefined ? {} : { label: element.label }),
        ...(element.link === undefined ? {} : { link: element.link }),
        ...(element.permissions === undefined ? {} : { permissions: element.permissions }),
        ...(element.data === undefined ? {} : { data: element.data }),
        ...(element.refs === undefined
          ? {}
          : {
              refs: element.refs.map((reference) => remapReferences(reference, idMap)),
            }),
      };

      return input;
    });

    return { elements: elementInputs, groups: [...groupMap.values()] };
  }

  #duplicateProps(element: ElementRecord, idMap: ReadonlyMap<string, string>): JsonValue {
    const connector = this.#host.editor.elements.definitionOf(element.type)?.connector;

    try {
      return copiedConnectorProps(connector, element, idMap);
    } catch (error) {
      this.#host.report(error, `connector duplicate:${element.type}`);
      return element.props;
    }
  }

  #duplicateGroups(
    elements: readonly ElementRecord[],
    createId: () => string,
  ): Map<string, GroupCreateInput & { readonly id: GroupId }> {
    const editor = this.#host.editor;
    const selected = new Set<string>(elements.map((element) => element.id));
    const result = new Map<string, GroupCreateInput & { readonly id: GroupId }>();
    const candidates = new Set<GroupId>();

    for (const element of elements) {
      if (element.groupId !== undefined) {
        for (const groupId of editor.groups.ancestors(element.id)) {
          candidates.add(groupId);
        }
      }
    }

    const complete = [...candidates].filter((groupId) =>
      editor.groups.members(groupId, { deep: true }).every((id) => selected.has(id)),
    );
    const ids = new Map(complete.map((groupId) => [groupId, asGroupId(createId())]));

    for (const groupId of complete) {
      const group = editor.groups.get(groupId);
      const id = ids.get(groupId);

      if (group === undefined || id === undefined) {
        continue;
      }

      const parent =
        group.parentId === undefined ? undefined : (ids.get(group.parentId) ?? group.parentId);
      result.set(groupId, {
        id,
        locked: group.locked,
        ...(group.name === undefined ? {} : { name: group.name }),
        ...(parent === undefined ? {} : { parentId: parent }),
        ...(group.permissions === undefined ? {} : { permissions: group.permissions }),
        ...(group.data === undefined ? {} : { data: group.data }),
      });
    }

    return result;
  }

  #commit(
    patches: ReadonlyMap<ElementId, ElementUpdate>,
    options: TransformOptions = {},
    label: string,
  ): void {
    if (patches.size === 0) {
      return;
    }

    this.#host.editor.transact(
      (transaction) => {
        for (const [id, patch] of patches) {
          transaction.elements.update(id, patch);
        }
      },
      this.#transactionOptions(options, label),
    );
  }

  #transactionOptions(options: TransformOptions, label: string) {
    return {
      label: options.label ?? label,
      ...(options.origin === undefined ? {} : { origin: options.origin }),
      ...(options.history === undefined ? {} : { history: options.history }),
      ...(options.mergeKey === undefined ? {} : { mergeKey: options.mergeKey }),
    };
  }
}
