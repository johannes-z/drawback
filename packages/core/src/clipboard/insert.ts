import type { AnyEditor, ElementCreateInput, TransactionOptions } from '../editor.js';
import type { Point } from '../geometry/types.js';
import type { ElementDefinition } from '../model/elements.js';
import {
  asAssetId,
  asElementId,
  asGroupId,
  asLayerId,
  type AssetId,
  type ElementId,
  type GroupId,
  type LayerId,
} from '../model/ids.js';
import { orderKeyBetween } from '../model/order.js';
import type { AssetCreateInput } from '../model/record-inputs.js';
import type {
  AssetRecord,
  ElementRecord,
  GroupRecord,
  JsonObject,
  JsonValue,
  LayerRecord,
  OrderKey,
} from '../model/types.js';
import { remapReferences } from '../transform/transform.js';

export interface InsertRecords {
  readonly elements: readonly ElementRecord[];
  readonly groups: readonly GroupRecord[];
  readonly assets: readonly AssetRecord[];
  /** Layers to add as new layers (merge import); elements on them follow. */
  readonly layers?: readonly LayerRecord[];
}

export interface InsertOptions {
  readonly offset: Point;
  /** Target layer for an element whose layer is not part of `layers`. */
  readonly layerFor: (element: ElementRecord) => LayerId;
  /** Parent for a layer whose parent is not part of `layers` (default: the top level). */
  readonly parentFor?: (layer: LayerRecord) => LayerId | undefined;
  /** New layers under this layer's parent go directly above it instead of on top. */
  readonly above?: LayerId;
  readonly sameDocument: boolean;
  readonly transaction?: TransactionOptions;
  readonly label?: string;
  /** Called with the asset id map before the transaction commits (e.g. to attach files). */
  readonly beforeCommit?: (maps: InsertMaps) => void;
}

export interface InsertMaps {
  readonly elements: ReadonlyMap<string, ElementId>;
  readonly groups: ReadonlyMap<string, GroupId>;
  readonly assets: ReadonlyMap<string, AssetId>;
  readonly layers: ReadonlyMap<string, LayerId>;
}

export interface InsertResult extends InsertMaps {
  readonly elementIds: readonly ElementId[];
  readonly createdAssets: readonly AssetId[];
  readonly skipped: readonly { readonly id: string; readonly reason: 'unknown-type' | 'hook' }[];
}

export interface ClipboardElementHooks {
  /** Return a sanitized copy, or `undefined` to leave the element out of the clipboard. */
  copy?(element: ElementRecord): ElementRecord | undefined;
  /** Return the record to paste (ids already remapped), or `undefined` to skip it. */
  paste?(
    record: ElementRecord,
    context: { readonly editor: AnyEditor; readonly sameDocument: boolean },
  ): ElementRecord | undefined;
}

function remapAssetIds(value: JsonValue, map: ReadonlyMap<string, AssetId>): JsonValue {
  if (Array.isArray(value)) {
    return value.map((entry: JsonValue) => remapAssetIds(entry, map));
  }

  if (value !== null && typeof value === 'object') {
    const result: Record<string, JsonValue> = {};

    for (const [key, entry] of Object.entries(value)) {
      result[key] =
        key === 'assetId' && typeof entry === 'string'
          ? (map.get(entry) ?? entry)
          : remapAssetIds(entry, map);
    }

    return result;
  }

  return value;
}

function groupDepth(group: GroupRecord, byId: ReadonlyMap<string, GroupRecord>): number {
  let depth = 0;
  let current = group.parentId === undefined ? undefined : byId.get(group.parentId);
  const seen = new Set<string>();

  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = current.parentId === undefined ? undefined : byId.get(current.parentId);
  }

  return depth;
}

/** Inserts foreign records in one transaction: new ids, remapped refs, orders on top. */
export function insertRecords(
  editor: AnyEditor,
  definitionOf: (type: string) => ElementDefinition | undefined,
  hooksOf: (type: string) => ClipboardElementHooks | undefined,
  records: InsertRecords,
  options: InsertOptions,
  generate: () => string,
): InsertResult {
  const assetMap = new Map<string, AssetId>();
  const newAssets: AssetCreateInput[] = [];
  const existingAssets = editor.assets.list();

  for (const asset of records.assets) {
    const sameId = editor.assets.get(asset.id);

    if (sameId !== undefined && sameId.src === asset.src && sameId.status === asset.status) {
      assetMap.set(asset.id, asset.id);
      continue;
    }

    const sameSource =
      asset.src === undefined ? undefined : existingAssets.find((entry) => entry.src === asset.src);

    if (sameSource !== undefined) {
      assetMap.set(asset.id, sameSource.id);
      continue;
    }

    const id = asAssetId(sameId === undefined ? asset.id : generate());
    assetMap.set(asset.id, id);
    const input: Record<string, unknown> = { ...asset, id };
    delete input.kind;
    newAssets.push(input as AssetCreateInput);
  }

  const layerMap = new Map<string, LayerId>();
  const layers = records.layers ?? [];
  const layerById = new Map(layers.map((layer) => [layer.id, layer]));

  for (const layer of layers) {
    layerMap.set(layer.id, asLayerId(generate()));
  }

  const groupById = new Map(records.groups.map((group) => [group.id, group]));
  const groupMap = new Map<string, GroupId>();

  for (const group of records.groups) {
    groupMap.set(group.id, asGroupId(generate()));
  }

  const elementMap = new Map<string, ElementId>();
  const skipped: { id: string; reason: 'unknown-type' | 'hook' }[] = [];
  const pastable = records.elements.filter((element) => {
    if (definitionOf(element.type) === undefined) {
      skipped.push({ id: element.id, reason: 'unknown-type' });
      return false;
    }

    return true;
  });

  for (const element of pastable) {
    elementMap.set(element.id, asElementId(generate()));
  }

  const idMap = new Map<string, string>(elementMap);
  const lastOrder = new Map<string, OrderKey | null>();
  const nextOrder = (layerId: LayerId): OrderKey => {
    if (!lastOrder.has(layerId)) {
      const siblings = layerById.has(layerId)
        ? []
        : editor.elements.inRenderOrder({ layerId, includeHidden: true });
      lastOrder.set(layerId, siblings.at(-1)?.order ?? null);
    }

    const order = orderKeyBetween(lastOrder.get(layerId) ?? null, null);
    lastOrder.set(layerId, order);
    return order;
  };
  const inputs: ElementCreateInput[] = [];
  const elementIds: ElementId[] = [];

  for (const element of pastable) {
    const id = elementMap.get(element.id) as ElementId;
    const layerId = layerMap.get(element.layerId) ?? options.layerFor(element);
    const definition = definitionOf(element.type);
    let props = remapAssetIds(element.props, assetMap);

    if (definition?.connector !== undefined) {
      try {
        const bindings = definition.connector.endpoints(element as never);
        const remap = (binding: (typeof bindings)['start']) => {
          const target = binding === null ? undefined : idMap.get(binding.elementId);
          return binding === null || target === undefined
            ? null
            : { ...binding, elementId: asElementId(target) };
        };
        props =
          (definition.connector.withBindings({ ...element, props } as never, {
            start: remap(bindings.start),
            end: remap(bindings.end),
          }).props as JsonValue | undefined) ?? props;
      } catch {
        props = element.props;
      }
    }

    let record: ElementRecord = {
      ...element,
      id,
      layerId,
      x: element.x + options.offset.x,
      y: element.y + options.offset.y,
      props,
      ...(element.refs === undefined
        ? {}
        : { refs: element.refs.map((reference) => remapReferences(reference, idMap)) }),
    };

    if (element.frameId !== undefined) {
      // Children keep a copied frame; elsewhere they join whatever frame they land in.
      const frameId = idMap.get(element.frameId);
      const { frameId: _frame, ...rest } = record;
      void _frame;
      record =
        frameId === undefined
          ? (rest as ElementRecord)
          : { ...rest, frameId: asElementId(frameId) };
    }

    if (element.groupId !== undefined) {
      const groupId = groupMap.get(element.groupId);
      const { groupId: _dropped, ...rest } = record;
      void _dropped;
      record = groupId === undefined ? (rest as ElementRecord) : { ...rest, groupId };
    }

    const hook = hooksOf(element.type)?.paste;

    if (hook !== undefined) {
      const next = hook(record, { editor, sameDocument: options.sameDocument });

      if (next === undefined) {
        skipped.push({ id: element.id, reason: 'hook' });
        continue;
      }

      record = { ...next, id, layerId };
    }

    const input: Record<string, unknown> = { ...record, order: nextOrder(layerId) };
    delete input.kind;
    delete input.typeVersion;
    inputs.push(input as unknown as ElementCreateInput);
    elementIds.push(id);
  }

  const maps: InsertMaps = {
    elements: elementMap,
    groups: groupMap,
    assets: assetMap,
    layers: layerMap,
  };
  options.beforeCommit?.(maps);
  // New layers whose parent is not new go on top of that parent's children, or above `options.above`.
  const lastChildOrder = new Map<LayerId | undefined, OrderKey | null>();
  const appendTo = (parentId: LayerId | undefined): OrderKey => {
    const children = editor.layers.list().filter((layer) => layer.parentId === parentId);

    if (!lastChildOrder.has(parentId)) {
      const anchor = children.find((layer) => layer.id === options.above);
      lastChildOrder.set(
        parentId,
        anchor?.order ??
          children.reduce<OrderKey | null>(
            (top, layer) => (top === null || layer.order > top ? layer.order : top),
            null,
          ),
      );
    }

    const lower = lastChildOrder.get(parentId) ?? null;
    const upper = children.reduce<OrderKey | null>(
      (next, layer) =>
        (lower === null || layer.order > lower) && (next === null || layer.order < next)
          ? layer.order
          : next,
      null,
    );
    const order = orderKeyBetween(lower, upper);
    lastChildOrder.set(parentId, order);
    return order;
  };
  const sortedLayers = [...layers].sort(
    (left, right) =>
      depthOfLayer(left, layerById) - depthOfLayer(right, layerById) ||
      (left.order < right.order ? -1 : left.order > right.order ? 1 : 0),
  );
  const sortedGroups = [...records.groups].sort(
    (left, right) => groupDepth(left, groupById) - groupDepth(right, groupById),
  );

  editor.transact(
    (transaction) => {
      for (const asset of newAssets) {
        transaction.assets.create(asset);
      }

      for (const layer of sortedLayers) {
        const newParent = layer.parentId === undefined ? undefined : layerMap.get(layer.parentId);
        const parentId = newParent ?? options.parentFor?.(layer);
        const order = newParent === undefined ? appendTo(parentId) : layer.order;

        transaction.layers.create({
          id: layerMap.get(layer.id) as LayerId,
          name: layer.name,
          order,
          hidden: layer.hidden,
          locked: layer.locked,
          opacity: layer.opacity,
          ...(parentId === undefined ? {} : { parentId }),
          ...(layer.permissions === undefined ? {} : { permissions: layer.permissions }),
          ...(layer.data === undefined ? {} : { data: layer.data }),
        });
      }

      for (const group of sortedGroups) {
        const parentId = group.parentId === undefined ? undefined : groupMap.get(group.parentId);
        transaction.groups.create({
          id: groupMap.get(group.id) as GroupId,
          ...(group.name === undefined ? {} : { name: group.name }),
          ...(parentId === undefined ? {} : { parentId }),
          ...(group.locked ? { locked: true } : {}),
          ...(group.permissions === undefined
            ? {}
            : { permissions: group.permissions as JsonObject }),
          ...(group.data === undefined ? {} : { data: group.data }),
        });
      }

      for (const input of inputs) {
        transaction.elements.create(input as never);
      }
    },
    { label: options.label ?? 'Paste', ...options.transaction },
  );

  return {
    ...maps,
    elementIds,
    createdAssets: newAssets.map((asset) => asAssetId(asset.id as string)),
    skipped,
  };
}

function depthOfLayer(layer: LayerRecord, byId: ReadonlyMap<string, LayerRecord>): number {
  let depth = 0;
  let current = layer.parentId === undefined ? undefined : byId.get(layer.parentId);
  const seen = new Set<string>();

  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = current.parentId === undefined ? undefined : byId.get(current.parentId);
  }

  return depth;
}
