import { PermissionDeniedError, ValidationError } from '../errors.js';
import type { AnyEditor } from '../editor.js';
import type { ConnectorBindings } from '../bindings/types.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementId, GroupId, LayerId } from '../model/ids.js';
import { recordKey } from '../model/records.js';
import type {
  DocumentRecord,
  ElementRecord,
  GroupRecord,
  JsonValue,
  LayerRecord,
  RecordKind,
} from '../model/types.js';
import type { ChangeOperation, ChangeSet } from '../tx/change-set.js';
import {
  CapabilityRegistry,
  CapabilitySet,
  type CapabilityInfo,
  type CapabilityRegistration,
  type CapabilityTarget,
} from './capabilities.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{
  document: 'get';
  elements: 'definitionOf';
  events: 'on';
}>;
/** Handed to extensions: permission resolvers receive the full editor. */
type ExtensionEditor = AnyEditor;

export type PermissionTarget =
  ElementId | { readonly layer: LayerId } | { readonly group: GroupId } | undefined;

export interface PermissionResolverTarget {
  readonly kind: CapabilityTarget;
  readonly record?: ElementRecord | LayerRecord | GroupRecord;
}

export interface PermissionResolverContext {
  readonly editor: AnyEditor;
  readonly actor: JsonValue | undefined;
  /**
   * Reads records in the state being evaluated: the committed document, a staged commit, or the
   * state before a projected change. Prefer it over `editor.document` inside resolvers.
   */
  readonly get: (kind: RecordKind, id: string) => DocumentRecord | undefined;
}

export type PermissionResolver = (
  target: PermissionResolverTarget,
  computed: CapabilitySet,
  context: PermissionResolverContext,
) => CapabilitySet | undefined;

export type PermissionDecisionReason =
  | 'allowed'
  | 'not-registered'
  | 'not-granted'
  | 'denied-by-layer'
  | 'denied-by-group'
  | 'denied-by-element'
  | 'denied-by-resolver'
  | 'restricted-by-mode';

export interface PermissionExplanation {
  readonly capability: string;
  readonly allowed: boolean;
  readonly reason: PermissionDecisionReason;
  readonly source?: { readonly kind: RecordKind; readonly id: string };
}

export interface PermissionsChangeEvent {
  readonly targets: 'all' | readonly string[];
}

export interface PermissionsApi {
  can(capability: string, target?: PermissionTarget): boolean;
  /**
   * Evaluates a capability for another actor (e.g. a remote client) through the same
   * defaults, overrides and resolver, ignoring local mode restrictions and caches.
   */
  canAs(actor: JsonValue | undefined, capability: string, target?: PermissionTarget): boolean;
  effective(target?: PermissionTarget): CapabilitySet;
  explain(capability: string, target?: PermissionTarget): PermissionExplanation;
  registerCapability(id: string, options?: CapabilityRegistration): void;
  capabilities(): readonly CapabilityInfo[];
  set(ids: Iterable<string>): CapabilitySet;
  setDefaults(capabilities: readonly string[]): void;
  defaults(): CapabilitySet;
  setResolver(resolver: PermissionResolver | undefined): void;
  setActor(actor: JsonValue | undefined): void;
  actor(): JsonValue | undefined;
  invalidate(targets?: readonly PermissionTarget[]): void;
  subscribe(listener: (event: PermissionsChangeEvent) => void): () => void;
}

export type RecordLookup = (kind: RecordKind, id: string) => DocumentRecord | undefined;
type Lookup = RecordLookup;

interface Overrides {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

interface Requirement {
  readonly capability: string;
  readonly target: ResolvedTarget;
}

interface ResolvedTarget {
  readonly kind: CapabilityTarget;
  readonly record?: ElementRecord | LayerRecord | GroupRecord;
  readonly committed: boolean;
}

const PERMISSION_RELEVANT_FIELDS = new Set([
  'permissions',
  'layerId',
  'groupId',
  'data',
  'type',
  'typeVersion',
  'locked',
  'hidden',
]);

const ELEMENT_FIELD_CAPABILITIES: Readonly<Record<string, string>> = {
  x: 'core.move',
  y: 'core.move',
  frameId: 'core.move',
  w: 'core.resize',
  h: 'core.resize',
  aspectLocked: 'core.resize',
  rotation: 'core.rotate',
  flipX: 'core.flip',
  flipY: 'core.flip',
  style: 'core.edit.style',
  opacity: 'core.edit.style',
  props: 'core.edit.content',
  label: 'core.edit.content',
  name: 'core.edit.content',
  link: 'core.edit.content',
  refs: 'core.edit.content',
  type: 'core.edit.content',
  typeVersion: 'core.edit.content',
  data: 'core.edit.data',
  order: 'core.reorder',
  layerId: 'core.move-layer',
  groupId: 'core.group',
  locked: 'core.lock',
  hidden: 'core.lock',
  permissions: 'core.manage-permissions',
};

const GEOMETRY_PROP_TYPES = new Set(['core.line', 'core.arrow', 'core.freedraw']);
const GEOMETRY_PROP_KEYS = new Set(['points', 'curved', 'closed']);
const IMAGE_PROP_CAPABILITIES: Readonly<Record<string, string>> = {
  crop: 'core.resize',
  mask: 'core.edit.style',
};

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const LAYER_FIELD_CAPABILITIES: Readonly<Record<string, string>> = {
  name: 'core.manage-layers',
  parentId: 'core.manage-layers',
  opacity: 'core.manage-layers',
  order: 'core.reorder',
  hidden: 'core.lock',
  locked: 'core.lock',
  data: 'core.edit.data',
  permissions: 'core.manage-permissions',
};

const GROUP_FIELD_CAPABILITIES: Readonly<Record<string, string>> = {
  name: 'core.group',
  parentId: 'core.group',
  locked: 'core.lock',
  data: 'core.edit.data',
  permissions: 'core.manage-permissions',
};

function readOverrides(record: { readonly permissions?: unknown } | undefined): Overrides {
  const value = record?.permissions;

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { allow: [], deny: [] };
  }

  const allow: unknown = Reflect.get(value, 'allow');
  const deny: unknown = Reflect.get(value, 'deny');
  return {
    allow: Array.isArray(allow)
      ? allow.filter((entry): entry is string => typeof entry === 'string')
      : [],
    deny: Array.isArray(deny)
      ? deny.filter((entry): entry is string => typeof entry === 'string')
      : [],
  };
}

function targetLabel(target: ResolvedTarget): string {
  return target.record === undefined ? 'the editor' : `${target.kind} "${target.record.id}"`;
}

export class PermissionController {
  readonly api: PermissionsApi;
  readonly registry = new CapabilityRegistry();
  #base: CapabilitySet;
  #resolver: PermissionResolver | undefined;
  #actorValue: JsonValue | undefined;
  readonly #cache = new Map<string, CapabilitySet>();

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;
  readonly #restrictions: () => CapabilitySet;

  constructor(host: EditingHost<HostEditor, ExtensionEditor>, restrictions: () => CapabilitySet) {
    this.#host = host;
    this.#restrictions = restrictions;
    this.#base = CapabilitySet.from(this.registry, this.registry.builtinIds());
    this.api = {
      can: (capability, target) => this.can(capability, target),
      canAs: (actor, capability, target) => {
        if (!this.registry.has(capability)) {
          return false;
        }

        const lookup = this.#committedLookup();
        return this.#compute(this.#resolveTarget(target, lookup), lookup, actor).has(capability);
      },
      effective: (target) => this.effective(target),
      explain: (capability, target) => this.#explain(capability, target),
      registerCapability: (id, options) => {
        this.registry.register(id, options);
        this.#base = CapabilitySet.from(this.registry, this.#base.toArray());
        this.#invalidateAll();
      },
      capabilities: () => this.registry.list(),
      set: (ids) => CapabilitySet.from(this.registry, ids),
      setDefaults: (capabilities) => {
        for (const capability of capabilities) {
          if (!this.registry.has(capability)) {
            throw new ValidationError(`Capability "${capability}" is not registered.`);
          }
        }

        this.#base = CapabilitySet.from(this.registry, capabilities);
        this.#invalidateAll();
      },
      defaults: () => this.#base,
      setResolver: (resolver) => {
        this.#resolver = resolver;
        this.#invalidateAll();
      },
      setActor: (actor) => {
        this.#actorValue = actor;
        this.#invalidateAll();
      },
      actor: () => this.#actorValue,
      invalidate: (targets) => {
        if (targets === undefined) {
          this.#invalidateAll();
          return;
        }

        const keys = targets.map((target) =>
          this.#cacheKey(this.#resolveTarget(target, this.#committedLookup())),
        );
        for (const key of keys) {
          this.#cache.delete(key);
        }

        this.#host.emit('permissions.change', { targets: keys });
      },
      subscribe: (listener) => this.#host.editor.events.on('permissions.change', listener),
    };
  }

  notifyRestrictionsChanged(): void {
    this.#host.emit('permissions.change', { targets: 'all' });
  }

  handleDocumentChange(changeSet: ChangeSet): void {
    for (const operation of changeSet.ops) {
      const kind = operation.op === 'put' ? operation.record.kind : operation.kind;

      if (kind === 'layer' || kind === 'group') {
        this.#cache.clear();
        return;
      }

      if (
        kind === 'element' &&
        (operation.op !== 'patch' ||
          Object.keys(operation.set).some((path) =>
            PERMISSION_RELEVANT_FIELDS.has(path.split('.')[0] ?? path),
          ))
      ) {
        this.#cache.delete(
          `element:${operation.op === 'put' ? operation.record.id : operation.id}`,
        );
      }
    }
  }

  clearCache(): void {
    this.#cache.clear();
  }

  viewableAs(
    actor: JsonValue | undefined,
    record: ElementRecord | LayerRecord,
    lookup: Lookup,
  ): boolean {
    return this.#compute({ kind: record.kind, record, committed: false }, lookup, actor).has(
      'core.view',
    );
  }

  viewable(element: ElementRecord): boolean {
    return this.#permissionsFor({
      kind: 'element',
      record: element,
      committed: true,
    }).has('core.view');
  }

  can(capability: string, target?: PermissionTarget): boolean {
    const resolved = this.#resolveTarget(target, this.#committedLookup());
    return this.#permissionsFor(resolved).has(capability) && !this.#restrictions().has(capability);
  }

  effective(target?: PermissionTarget): CapabilitySet {
    const resolved = this.#resolveTarget(target, this.#committedLookup());
    return this.#permissionsFor(resolved).minus(this.#restrictions());
  }

  enforce(
    operations: readonly ChangeOperation[],
    previous: Lookup,
    next: Lookup,
    as?: { readonly actor: JsonValue | undefined },
  ): void {
    for (const requirement of this.#requirements(operations, previous, next)) {
      if (as !== undefined) {
        if (!this.#compute(requirement.target, next, as.actor).has(requirement.capability)) {
          throw new PermissionDeniedError(requirement.capability, targetLabel(requirement.target));
        }

        continue;
      }

      if (this.#restrictions().has(requirement.capability)) {
        throw new PermissionDeniedError(
          requirement.capability,
          targetLabel(requirement.target),
          `Permission "${requirement.capability}" is restricted by the current editor mode.`,
        );
      }

      if (!this.#permissionsFor(requirement.target, next).has(requirement.capability)) {
        throw new PermissionDeniedError(requirement.capability, targetLabel(requirement.target));
      }
    }
  }

  #committedLookup(): Lookup {
    return (kind, id) => this.#host.editor.document.get(kind, id);
  }

  #invalidateAll(): void {
    this.#cache.clear();
    this.#host.emit('permissions.change', { targets: 'all' });
  }

  #resolveTarget(target: PermissionTarget, lookup: Lookup): ResolvedTarget {
    if (target === undefined) {
      return { kind: 'editor', committed: true };
    }

    if (typeof target === 'string') {
      const record = lookup('element', target);

      if (record?.kind !== 'element') {
        throw new ValidationError(`Element "${target}" does not exist.`);
      }

      return { kind: 'element', record, committed: true };
    }

    if ('layer' in target) {
      const record = lookup('layer', target.layer);

      if (record?.kind !== 'layer') {
        throw new ValidationError(`Layer "${target.layer}" does not exist.`);
      }

      return { kind: 'layer', record, committed: true };
    }

    const record = lookup('group', target.group);

    if (record?.kind !== 'group') {
      throw new ValidationError(`Group "${target.group}" does not exist.`);
    }

    return { kind: 'group', record, committed: true };
  }

  #cacheKey(target: ResolvedTarget): string {
    return target.record === undefined ? 'editor' : `${target.kind}:${target.record.id}`;
  }

  #permissionsFor(target: ResolvedTarget, lookup: Lookup = this.#committedLookup()): CapabilitySet {
    if (!target.committed) {
      return this.#compute(target, lookup);
    }

    const key = this.#cacheKey(target);
    const cached = this.#cache.get(key);

    if (cached !== undefined) {
      return cached;
    }

    const computed = this.#compute(target, this.#committedLookup());
    this.#cache.set(key, computed);
    return computed;
  }

  #chain(
    target: ResolvedTarget,
    lookup: Lookup,
  ): readonly (ElementRecord | LayerRecord | GroupRecord)[] {
    const levels: (ElementRecord | LayerRecord | GroupRecord)[] = [];
    const record = target.record;

    if (record === undefined) {
      return levels;
    }

    const layerId =
      record.kind === 'element' ? record.layerId : record.kind === 'layer' ? record.id : undefined;
    const groupId =
      record.kind === 'element' ? record.groupId : record.kind === 'group' ? record.id : undefined;
    const layers: LayerRecord[] = [];
    const visitedLayers = new Set<string>();
    let currentLayer = layerId === undefined ? undefined : lookup('layer', layerId);

    while (currentLayer?.kind === 'layer' && !visitedLayers.has(currentLayer.id)) {
      visitedLayers.add(currentLayer.id);
      layers.unshift(currentLayer);
      currentLayer =
        currentLayer.parentId === undefined ? undefined : lookup('layer', currentLayer.parentId);
    }

    const groups: GroupRecord[] = [];
    const visitedGroups = new Set<string>();
    let currentGroup = groupId === undefined ? undefined : lookup('group', groupId);

    while (currentGroup?.kind === 'group' && !visitedGroups.has(currentGroup.id)) {
      visitedGroups.add(currentGroup.id);
      groups.unshift(currentGroup);
      currentGroup =
        currentGroup.parentId === undefined ? undefined : lookup('group', currentGroup.parentId);
    }

    levels.push(...layers, ...groups);

    if (record.kind === 'element') {
      levels.push(record);
    }

    return levels;
  }

  #computeBeforeResolver(target: ResolvedTarget, lookup: Lookup): CapabilitySet {
    const denied = new Set<string>();
    const added = new Set<string>();

    for (const level of this.#chain(target, lookup)) {
      const overrides = readOverrides(level);
      overrides.deny.forEach((capability) => denied.add(capability));
      overrides.allow
        .filter((capability) => !this.#base.has(capability))
        .forEach((capability) => added.add(capability));
    }

    return CapabilitySet.from(this.registry, [
      ...this.#base.toArray().filter((capability) => !denied.has(capability)),
      ...[...added].filter((capability) => !denied.has(capability)),
    ]);
  }

  #compute(
    target: ResolvedTarget,
    lookup: Lookup,
    actor: JsonValue | undefined = this.#actorValue,
  ): CapabilitySet {
    const computed = this.#computeBeforeResolver(target, lookup);

    if (this.#resolver === undefined) {
      return computed;
    }

    try {
      return (
        this.#resolver(
          {
            kind: target.kind,
            ...(target.record === undefined ? {} : { record: target.record }),
          },
          computed,
          { editor: this.#host.extensionEditor, actor, get: lookup },
        ) ?? computed
      );
    } catch (error) {
      this.#host.report(error, 'permission resolver');
      return CapabilitySet.empty(this.registry);
    }
  }

  #explain(capability: string, target?: PermissionTarget): PermissionExplanation {
    if (!this.registry.has(capability)) {
      return { capability, allowed: false, reason: 'not-registered' };
    }

    const lookup = this.#committedLookup();
    const resolved = this.#resolveTarget(target, lookup);

    for (const level of this.#chain(resolved, lookup)) {
      if (readOverrides(level).deny.includes(capability)) {
        return {
          capability,
          allowed: false,
          reason:
            level.kind === 'layer'
              ? 'denied-by-layer'
              : level.kind === 'group'
                ? 'denied-by-group'
                : 'denied-by-element',
          source: { kind: level.kind, id: level.id },
        };
      }
    }

    const beforeResolver = this.#computeBeforeResolver(resolved, lookup);

    if (!beforeResolver.has(capability)) {
      return { capability, allowed: false, reason: 'not-granted' };
    }

    if (!this.#permissionsFor(resolved).has(capability)) {
      return { capability, allowed: false, reason: 'denied-by-resolver' };
    }

    if (this.#restrictions().has(capability)) {
      return { capability, allowed: false, reason: 'restricted-by-mode' };
    }

    return { capability, allowed: true, reason: 'allowed' };
  }

  #requirements(
    operations: readonly ChangeOperation[],
    previous: Lookup,
    next: Lookup,
  ): Requirement[] {
    const requirements: Requirement[] = [];
    const editorTarget: ResolvedTarget = { kind: 'editor', committed: true };
    const targetOf = (kind: 'element' | 'layer' | 'group', id: string): ResolvedTarget => {
      const before = previous(kind, id);

      if (before !== undefined && before.kind !== 'asset' && before.kind !== 'settings') {
        return { kind, record: before, committed: true };
      }

      const after = next(kind, id);
      return after !== undefined && after.kind !== 'asset' && after.kind !== 'settings'
        ? { kind, record: after, committed: false }
        : editorTarget;
    };
    const layerTarget = (id: LayerId | undefined): ResolvedTarget =>
      id === undefined ? editorTarget : targetOf('layer', id);

    for (const operation of operations) {
      const kind = operation.op === 'put' ? operation.record.kind : operation.kind;
      const id = operation.op === 'put' ? operation.record.id : operation.id;

      if (kind === 'asset') {
        requirements.push({
          capability: 'core.edit.assets',
          target: editorTarget,
        });
        continue;
      }

      if (kind === 'settings') {
        const fields =
          operation.op === 'patch'
            ? [...Object.keys(operation.set), ...(operation.unset ?? [])]
            : operation.op === 'put'
              ? Object.keys(operation.record).filter((key) => key !== 'kind' && key !== 'id')
              : ['grid', 'background'];
        const roots = new Set(fields.map((field) => field.split('.')[0]));

        if (roots.has('background')) {
          requirements.push({
            capability: 'core.manage-canvas',
            target: editorTarget,
          });
        }

        if ([...roots].some((root) => root !== 'background') || roots.size === 0) {
          requirements.push({
            capability: 'core.manage-grid',
            target: editorTarget,
          });
        }

        continue;
      }

      const before = previous(kind, id);

      if (operation.op === 'delete') {
        requirements.push({
          capability: 'core.delete',
          target: targetOf(kind, id),
        });
        continue;
      }

      if (operation.op === 'put' && before === undefined) {
        const record = operation.record;

        if (record.kind === 'element') {
          requirements.push({
            capability: 'core.create',
            target: layerTarget(record.layerId),
          });

          for (const targetId of this.#newBindingTargets(undefined, record)) {
            requirements.push({
              capability: 'core.bind',
              target: targetOf('element', targetId),
            });
          }

          if (record.permissions !== undefined) {
            requirements.push({
              capability: 'core.manage-permissions',
              target: layerTarget(record.layerId),
            });
          }
        } else if (record.kind === 'layer') {
          requirements.push({
            capability: 'core.manage-layers',
            target: layerTarget(record.parentId),
          });

          if (record.permissions !== undefined) {
            requirements.push({
              capability: 'core.manage-permissions',
              target: layerTarget(record.parentId),
            });
          }
        } else if (record.kind === 'group') {
          requirements.push({
            capability: 'core.group',
            target:
              record.parentId === undefined ? editorTarget : targetOf('group', record.parentId),
          });
        }

        continue;
      }

      const after = next(kind, id);
      const paths =
        operation.op === 'patch' ? Object.keys(operation.set) : this.#changedFields(before, after);
      const fields = paths.map((path) => path.split('.')[0] ?? path);
      const map =
        kind === 'element'
          ? ELEMENT_FIELD_CAPABILITIES
          : kind === 'layer'
            ? LAYER_FIELD_CAPABILITIES
            : GROUP_FIELD_CAPABILITIES;
      const fallback =
        kind === 'element'
          ? 'core.edit.content'
          : kind === 'layer'
            ? 'core.manage-layers'
            : 'core.group';
      const target = targetOf(kind, id);

      const propKeys =
        kind === 'element' && fields.includes('props')
          ? this.#changedPropKeys(before, after, paths)
          : [];

      for (const field of new Set(fields)) {
        if (field === 'props' && propKeys.length > 0 && after?.kind === 'element') {
          for (const capability of new Set(
            propKeys.map((propKey) => this.#propCapability(after, propKey)),
          )) {
            requirements.push({ capability, target });
          }

          continue;
        }

        requirements.push({ capability: map[field] ?? fallback, target });
      }

      if (kind === 'element' && after?.kind === 'element') {
        for (const targetId of this.#newBindingTargets(before, after)) {
          requirements.push({
            capability: 'core.bind',
            target: targetOf('element', targetId),
          });
        }
      }

      if (kind === 'element' && fields.includes('layerId') && after?.kind === 'element') {
        requirements.push({
          capability: 'core.create',
          target: layerTarget(after.layerId),
        });
      }
    }

    return requirements;
  }

  #changedPropKeys(
    before: DocumentRecord | undefined,
    after: DocumentRecord | undefined,
    paths: readonly string[],
  ): string[] {
    const keys = new Set<string>();

    for (const path of paths) {
      const [field, key] = path.split('.');

      if (field !== 'props') {
        continue;
      }

      if (key !== undefined) {
        keys.add(key);
        continue;
      }

      const left = before?.kind === 'element' ? before.props : undefined;
      const right = after?.kind === 'element' ? after.props : undefined;

      if (!isPlainObject(left) || !isPlainObject(right)) {
        keys.add('*');
        continue;
      }

      for (const candidate of new Set([...Object.keys(left), ...Object.keys(right)])) {
        if (JSON.stringify(left[candidate]) !== JSON.stringify(right[candidate])) {
          keys.add(candidate);
        }
      }
    }

    return [...keys];
  }

  #propCapability(element: ElementRecord, key: string): string {
    if (GEOMETRY_PROP_TYPES.has(element.type) && GEOMETRY_PROP_KEYS.has(key)) {
      return 'core.resize';
    }

    if (element.type === 'core.image' && key in IMAGE_PROP_CAPABILITIES) {
      return IMAGE_PROP_CAPABILITIES[key] as string;
    }

    if ((key === 'start' || key === 'end') && this.#isConnector(element)) {
      return 'core.bind';
    }

    return 'core.edit.content';
  }

  #isConnector(element: ElementRecord): boolean {
    return this.#host.editor.elements.definitionOf(element.type)?.connector !== undefined;
  }

  #bindingsOf(record: DocumentRecord | undefined): ConnectorBindings | undefined {
    if (record?.kind !== 'element' || !this.#isConnector(record)) {
      return undefined;
    }

    try {
      return this.#host.editor.elements.definitionOf(record.type)?.connector?.endpoints(record);
    } catch (error) {
      this.#host.report(error, `connector endpoints:${record.type}`);
      return undefined;
    }
  }

  #newBindingTargets(before: DocumentRecord | undefined, after: ElementRecord): ElementId[] {
    const next = this.#bindingsOf(after);

    if (next === undefined) {
      return [];
    }

    const previous = this.#bindingsOf(before);
    const targets: ElementId[] = [];

    for (const end of ['start', 'end'] as const) {
      const binding = next[end];

      if (binding !== null && JSON.stringify(binding) !== JSON.stringify(previous?.[end] ?? null)) {
        targets.push(binding.elementId);
      }
    }

    return targets;
  }

  #changedFields(before: DocumentRecord | undefined, after: DocumentRecord | undefined): string[] {
    const left = (before ?? {}) as unknown as Record<string, unknown>;
    const right = (after ?? {}) as unknown as Record<string, unknown>;
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
      (key) => JSON.stringify(left[key]) !== JSON.stringify(right[key]),
    );
  }
}

export function lookupFromMap(records: { get(key: string): DocumentRecord | undefined }): Lookup {
  return (kind, id) => records.get(recordKey(kind, id));
}
