import { NotFoundError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementCreateInput, LayerReadApi } from '../editor.js';
import {
  asElementId,
  asGroupId,
  asLayerId,
  type ElementId,
  type GroupId,
  type LayerId,
} from '../model/ids.js';
import { orderKeyBetween, orderKeysBetween } from '../model/order.js';
import type { GroupCreateInput, LayerCreateInput, LayerPatch } from '../model/record-inputs.js';
import type {
  ElementRecord,
  JsonObject,
  JsonValue,
  LayerRecord,
  OrderKey,
} from '../model/types.js';
import { copiedConnectorProps, remapReferences } from '../transform/transform.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: true;
  groups: 'get';
  layers: 'effective' | 'get' | 'list';
  permissions: 'can';
  transact: true;
}>;

export interface LayerCreateOptions extends Omit<LayerCreateInput, 'order'> {
  readonly before?: LayerId;
  readonly after?: LayerId;
}

export interface LayerMoveOptions {
  readonly parentId?: LayerId | null;
  readonly before?: LayerId;
  readonly after?: LayerId;
  readonly index?: number;
}

export type LayerDeleteOptions =
  { readonly elements: 'delete' } | { readonly elements: 'move'; readonly to: LayerId };

export interface LayerUpdate {
  readonly name?: string;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly permissions?: JsonObject | undefined;
  readonly data?: JsonObject | undefined;
}

export interface LayerApi extends LayerReadApi {
  create(options: LayerCreateOptions): LayerId;
  rename(id: LayerId, name: string): void;
  update(id: LayerId, patch: LayerUpdate): void;
  setVisible(id: LayerId, visible: boolean): void;
  setLocked(id: LayerId, locked: boolean): void;
  setOpacity(id: LayerId, opacity: number): void;
  move(id: LayerId, options: LayerMoveOptions): void;
  duplicate(id: LayerId, options?: { readonly withElements?: boolean }): LayerId;
  delete(id: LayerId, options?: LayerDeleteOptions): void;
  moveElements(
    ids: readonly ElementId[],
    layerId: LayerId,
    options?: { readonly position?: 'top' | 'bottom' },
  ): void;
  active(): LayerId;
  setActive(id: LayerId): void;
}

function compareOrder(
  left: { readonly order: OrderKey; readonly id: string },
  right: { readonly order: OrderKey; readonly id: string },
): number {
  return left.order < right.order
    ? -1
    : left.order > right.order
      ? 1
      : left.id < right.id
        ? -1
        : left.id > right.id
          ? 1
          : 0;
}

export class LayerController {
  readonly api: LayerApi;
  #chosen: LayerId | undefined;
  #lastActive: LayerId | undefined;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>, read: LayerReadApi) {
    this.#host = host;
    this.api = {
      ...read,
      create: (options) => this.#create(options),
      rename: (id, name) => this.#update(id, { name }),
      update: (id, patch) => this.#update(id, patch),
      setVisible: (id, visible) => this.#update(id, { hidden: !visible }),
      setLocked: (id, locked) => this.#update(id, { locked }),
      setOpacity: (id, opacity) => this.#update(id, { opacity }),
      move: (id, options) => this.#move(id, options),
      duplicate: (id, options) => this.#duplicate(id, options?.withElements ?? false),
      delete: (id, options) => this.#delete(id, options),
      moveElements: (ids, layerId, options) =>
        this.#moveElements(ids, layerId, options?.position ?? 'top'),
      active: () => this.#active(),
      setActive: (id) => {
        if (this.#host.editor.layers.get(id) === undefined) {
          throw new NotFoundError(`Layer "${id}" does not exist.`);
        }

        this.#chosen = id;
        this.refreshActive();
      },
    };
  }

  creationLayer(): LayerId | undefined {
    return this.#layers().length === 0 ? undefined : this.#active();
  }

  refreshActive(): void {
    const current = this.#layers().length === 0 ? undefined : this.#active();

    if (current !== undefined && current !== this.#lastActive) {
      const previous = this.#lastActive;
      this.#lastActive = current;
      this.#host.emit('layer.active', { layerId: current, previous });
    }
  }

  reset(): void {
    this.#chosen = undefined;
    this.#lastActive = undefined;
    this.refreshActive();
  }

  #layers(): readonly LayerRecord[] {
    return this.#host.editor.layers.list();
  }

  #eligible(layer: LayerRecord): boolean {
    const editor = this.#host.editor;
    const effective = editor.layers.effective(layer.id);
    return (
      !effective.hidden &&
      !effective.locked &&
      editor.permissions.can('core.create', { layer: layer.id }) &&
      editor.permissions.can('core.view', { layer: layer.id })
    );
  }

  #active(): LayerId {
    const layers = this.#layers();
    const chosen =
      this.#chosen === undefined ? undefined : layers.find((layer) => layer.id === this.#chosen);

    if (chosen !== undefined && this.#eligible(chosen)) {
      return chosen.id;
    }

    const fallback = layers.find((layer) => this.#eligible(layer)) ?? chosen ?? layers[0];

    if (fallback === undefined) {
      throw new NotFoundError('The document has no layer.');
    }

    return fallback.id;
  }

  #siblings(parentId: LayerId | undefined, exclude?: LayerId): readonly LayerRecord[] {
    return this.#layers()
      .filter((layer) => layer.parentId === parentId && layer.id !== exclude)
      .sort(compareOrder);
  }

  #orderFor(
    parentId: LayerId | undefined,
    position: {
      readonly before?: LayerId;
      readonly after?: LayerId;
      readonly index?: number;
    },
    exclude?: LayerId,
  ): OrderKey {
    const siblings = this.#siblings(parentId, exclude);
    let index = siblings.length;

    if (position.before !== undefined) {
      index = siblings.findIndex((layer) => layer.id === position.before);
    } else if (position.after !== undefined) {
      const found = siblings.findIndex((layer) => layer.id === position.after);
      index = found < 0 ? -1 : found + 1;
    } else if (position.index !== undefined) {
      index = Math.max(0, Math.min(siblings.length, Math.trunc(position.index)));
    }

    if (index < 0) {
      throw new NotFoundError('The reference layer is not a sibling.');
    }

    return orderKeyBetween(siblings[index - 1]?.order ?? null, siblings[index]?.order ?? null);
  }

  #create(options: LayerCreateOptions): LayerId {
    const order = this.#orderFor(options.parentId, options);
    const input: LayerCreateInput = {
      name: options.name,
      order,
      ...(options.id === undefined ? {} : { id: options.id }),
      ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
      ...(options.hidden === undefined ? {} : { hidden: options.hidden }),
      ...(options.locked === undefined ? {} : { locked: options.locked }),
      ...(options.opacity === undefined ? {} : { opacity: options.opacity }),
      ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
      ...(options.data === undefined ? {} : { data: options.data }),
    };
    return this.#host.editor.transact((transaction) => transaction.layers.create(input), {
      label: 'Create layer',
    });
  }

  #update(id: LayerId, patch: LayerUpdate): void {
    this.#require(id);
    this.#host.editor.transact((transaction) => transaction.layers.update(id, patch), {
      label: 'Update layer',
    });
  }

  #move(id: LayerId, options: LayerMoveOptions): void {
    const layer = this.#require(id);
    const parentId = options.parentId === null ? undefined : (options.parentId ?? layer.parentId);

    if (parentId !== undefined && this.#subtree(id).includes(parentId)) {
      throw new ValidationError('A layer cannot be moved into its own subtree.');
    }

    const order = this.#orderFor(parentId, options, id);
    const patch: LayerPatch = { order, parentId };
    this.#host.editor.transact((transaction) => transaction.layers.update(id, patch), {
      label: 'Move layer',
    });
  }

  #subtree(id: LayerId): LayerId[] {
    const result: LayerId[] = [id];

    for (let index = 0; index < result.length; index += 1) {
      const current = result[index];
      result.push(
        ...this.#layers()
          .filter((layer) => layer.parentId === current)
          .map((layer) => layer.id),
      );
    }

    return result;
  }

  #elementsIn(layerIds: readonly LayerId[]): readonly ElementRecord[] {
    const set = new Set<string>(layerIds);
    return this.#host.editor.elements
      .query({ includeHidden: true })
      .filter((element) => set.has(element.layerId));
  }

  #delete(id: LayerId, options: LayerDeleteOptions | undefined): void {
    this.#require(id);
    const subtree = this.#subtree(id);
    const elements = this.#elementsIn(subtree);

    if (this.#layers().length - subtree.length < 1) {
      throw new ValidationError('The last layer cannot be deleted.');
    }

    if (elements.length > 0 && options === undefined) {
      throw new ValidationError(
        'Deleting a layer that contains elements requires { elements: "delete" } or { elements: "move", to }.',
      );
    }

    if (options?.elements === 'move') {
      this.#require(options.to);

      if (subtree.includes(options.to)) {
        throw new ValidationError('Elements cannot be moved into a layer that is being deleted.');
      }
    }

    const editor = this.#host.editor;
    editor.transact(
      (transaction) => {
        if (options?.elements === 'move') {
          const target = editor.elements.inRenderOrder({
            layerId: options.to,
            includeHidden: true,
            includeRestricted: true,
          });
          const keys = orderKeysBetween(target.at(-1)?.order ?? null, null, elements.length);
          [...elements].sort(compareOrder).forEach((element, index) => {
            const order = keys[index];

            if (order !== undefined) {
              transaction.elements.update(element.id, {
                layerId: options.to,
                order,
              });
            }
          });
        } else {
          for (const element of elements) {
            transaction.elements.delete(element.id);
          }
        }

        for (const layerId of [...subtree].reverse()) {
          transaction.layers.delete(layerId);
        }
      },
      { label: 'Delete layer' },
    );

    if (this.#chosen !== undefined && subtree.includes(this.#chosen)) {
      this.#chosen = undefined;
    }

    this.refreshActive();
  }

  #duplicate(id: LayerId, withElements: boolean): LayerId {
    const source = this.#require(id);
    const editor = this.#host.editor;
    const subtree = this.#subtree(id);
    const layerMap = new Map<string, LayerId>(
      subtree.map((layerId) => [layerId, asLayerId(this.#host.nextId())]),
    );
    const rootId = layerMap.get(id);

    if (rootId === undefined) {
      throw new ValidationError('Layer duplication failed.');
    }

    const elements = withElements ? [...this.#elementsIn(subtree)] : [];
    const groupMap = new Map<string, GroupId>();
    const groupInputs: GroupCreateInput[] = [];

    for (const element of elements) {
      let groupId = element.groupId;

      while (groupId !== undefined && !groupMap.has(groupId)) {
        const group = editor.groups.get(groupId);

        if (group === undefined) {
          break;
        }

        groupMap.set(groupId, asGroupId(this.#host.nextId()));
        groupId = group.parentId;
      }
    }

    for (const [originalId, newId] of groupMap) {
      const group = editor.groups.get(asGroupId(originalId));

      if (group !== undefined) {
        const parent = group.parentId === undefined ? undefined : groupMap.get(group.parentId);
        groupInputs.push({
          id: newId,
          locked: group.locked,
          ...(group.name === undefined ? {} : { name: group.name }),
          ...(parent === undefined ? {} : { parentId: parent }),
          ...(group.permissions === undefined ? {} : { permissions: group.permissions }),
          ...(group.data === undefined ? {} : { data: group.data }),
        });
      }
    }

    const elementMap = new Map<string, string>(
      elements.map((element) => [element.id, this.#host.nextId()]),
    );
    const rootOrder = this.#orderFor(source.parentId, { after: id });

    editor.transact(
      (transaction) => {
        for (const layerId of subtree) {
          const layer = this.#require(layerId);
          const parentId =
            layerId === id
              ? source.parentId
              : layer.parentId === undefined
                ? undefined
                : layerMap.get(layer.parentId);
          transaction.layers.create({
            id: layerMap.get(layerId) ?? asLayerId(this.#host.nextId()),
            name: layerId === id ? `${layer.name} copy` : layer.name,
            order: layerId === id ? rootOrder : layer.order,
            hidden: layer.hidden,
            locked: layer.locked,
            opacity: layer.opacity,
            ...(parentId === undefined ? {} : { parentId }),
            ...(layer.permissions === undefined ? {} : { permissions: layer.permissions }),
            ...(layer.data === undefined ? {} : { data: layer.data }),
          });
        }

        for (const group of groupInputs) {
          transaction.groups.create(group);
        }

        for (const element of elements) {
          const input: ElementCreateInput = {
            id: asElementId(elementMap.get(element.id) ?? this.#host.nextId()),
            type: element.type,
            layerId: layerMap.get(element.layerId) ?? element.layerId,
            order: element.order,
            x: element.x,
            y: element.y,
            w: element.w,
            h: element.h,
            rotation: element.rotation,
            flipX: element.flipX,
            flipY: element.flipY,
            hidden: element.hidden,
            locked: element.locked,
            opacity: element.opacity,
            props: this.#copiedProps(element, elementMap),
            ...(element.aspectLocked === undefined ? {} : { aspectLocked: element.aspectLocked }),
            ...(element.groupId === undefined
              ? {}
              : { groupId: groupMap.get(element.groupId) ?? element.groupId }),
            ...(element.frameId === undefined
              ? {}
              : {
                  frameId: asElementId(elementMap.get(element.frameId) ?? element.frameId),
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
                  refs: element.refs.map((reference) => remapReferences(reference, elementMap)),
                }),
          };
          transaction.elements.create(input);
        }
      },
      { label: 'Duplicate layer' },
    );

    return rootId;
  }

  #copiedProps(element: ElementRecord, idMap: ReadonlyMap<string, string>): JsonValue {
    try {
      return copiedConnectorProps(
        this.#host.editor.elements.definitionOf(element.type)?.connector,
        element,
        idMap,
      );
    } catch (error) {
      this.#host.report(error, `connector duplicate:${element.type}`);
      return element.props;
    }
  }

  #moveElements(ids: readonly ElementId[], layerId: LayerId, position: 'top' | 'bottom'): void {
    this.#require(layerId);
    const editor = this.#host.editor;
    const wanted = new Set(ids);
    const moving = editor.elements
      .inRenderOrder({ includeHidden: true, includeRestricted: true })
      .filter((element) => wanted.has(element.id) && element.layerId !== layerId);

    if (moving.length === 0) {
      return;
    }

    const target = editor.elements.inRenderOrder({
      layerId,
      includeHidden: true,
      includeRestricted: true,
    });
    const keys =
      position === 'top'
        ? orderKeysBetween(target.at(-1)?.order ?? null, null, moving.length)
        : orderKeysBetween(null, target[0]?.order ?? null, moving.length);

    editor.transact(
      (transaction) => {
        moving.forEach((element, index) => {
          const order = keys[index];

          if (order !== undefined) {
            transaction.elements.update(element.id, { layerId, order });
          }
        });
      },
      { label: 'Move to layer' },
    );
  }

  #require(id: LayerId): LayerRecord {
    const layer = this.#host.editor.layers.get(id);

    if (layer === undefined) {
      throw new NotFoundError(`Layer "${id}" does not exist.`);
    }

    return layer;
  }
}
