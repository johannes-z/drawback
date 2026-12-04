import { safeParse } from 'valibot';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementUpdate, TransactionOptions } from '../editor.js';
import { CapabilityError, NotFoundError, ValidationError } from '../errors.js';
import { closestPointOnOutline } from '../geometry/curves.js';
import { containsPoint, distanceToOutline } from '../geometry/shapes.js';
import { applyMatrix, elementMatrix, invertMatrix } from '../geometry/matrix.js';
import type { Point } from '../geometry/types.js';
import type { ElementDefinition } from '../model/elements.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { deepEqualJson } from '../model/json.js';
import { recordKey } from '../model/records.js';
import type { DocumentRecord, ElementRecord } from '../model/types.js';
import type { ChangeOperation, ChangeSet } from '../tx/change-set.js';
import {
  connectorBindingUpdate,
  connectorBindings,
  connectorWorldPath,
  deriveConnectorUpdate,
  elementAnchors,
  focusBinding,
  pointBinding,
  resolveBindingPoint,
  type BindingContext,
  type ResolvedAnchor,
  targetShape,
} from './derive.js';
import {
  MAX_BINDING_GAP,
  bindingSchema,
  type Binding,
  type BindingMode,
  type ConnectorBindings,
  type ConnectorEnd,
} from './types.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: true;
  layers: 'get';
  permissions: 'can';
  transact: true;
  viewport: 'get';
}>;

export interface BindingOptions {
  readonly enabled: boolean;
  /** Snap distance in screen pixels. */
  readonly distance: number;
  /** Holding this modifier while dragging an endpoint disables binding. */
  readonly disableModifier: 'mod' | 'alt' | 'shift' | 'none';
  readonly defaultGap: number;
  /** `inside` keeps ends dropped inside a shape at that point; the others end at its outline. */
  readonly defaultMode: 'inside' | 'element' | 'boundary';
}

export interface BindingCandidate {
  readonly elementId: ElementId;
  readonly binding: Binding;
  /** Resolved world point for the candidate binding. */
  readonly point: Point;
  readonly anchors: readonly ResolvedAnchor[];
}

export interface BindingCandidateOptions {
  readonly connectorId?: ElementId;
  readonly exclude?: readonly ElementId[];
  readonly modes?: readonly BindingMode[];
  /** Bind to exactly the query point instead of an anchor or the outline. */
  readonly exact?: boolean;
  /** World point the connector comes from; defaults to the query point. */
  readonly reference?: Point;
}

export type BindingChangeReason = 'bind' | 'unbind' | 'target-deleted' | 'duplicate' | 'detach';

export interface BindingChangeEvent {
  readonly connectorId: ElementId;
  readonly end: ConnectorEnd;
  readonly previous: Binding | null;
  readonly next: Binding | null;
  readonly reason: BindingChangeReason;
}

export interface BindingsApi {
  get(connectorId: ElementId): ConnectorBindings;
  bind(
    connectorId: ElementId,
    end: ConnectorEnd,
    binding: Binding,
    options?: TransactionOptions,
  ): void;
  unbind(connectorId: ElementId, end?: ConnectorEnd, options?: TransactionOptions): void;
  connectorsOf(elementId: ElementId): readonly ElementId[];
  isConnector(id: ElementId): boolean;
  candidate(world: Point, options?: BindingCandidateOptions): BindingCandidate | undefined;
  anchors(elementId: ElementId): readonly ResolvedAnchor[];
  resolve(connectorId: ElementId): { readonly start: Point; readonly end: Point } | undefined;
  /** Patch snapping a (possibly uncommitted) connector record's bound ends onto their targets. */
  derive(connector: ElementRecord): ElementUpdate | undefined;
  stale(): readonly ElementId[];
  repair(ids?: readonly ElementId[], options?: TransactionOptions): void;
  configure(options: Partial<BindingOptions>): BindingOptions;
  options(): BindingOptions;
}

/** Store view of the staged records during a commit. */
export interface StagedRecords {
  get(key: string): DocumentRecord | undefined;
}

const DEFAULT_OPTIONS: BindingOptions = Object.freeze({
  enabled: true,
  distance: 12,
  disableModifier: 'mod',
  defaultGap: 4,
  defaultMode: 'inside',
});

const TARGET_FIELDS = [
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'flipX',
  'flipY',
  'hidden',
  'props',
] as const;
const NO_BINDINGS: ConnectorBindings = Object.freeze({
  start: null,
  end: null,
});

function operationElementId(operation: ChangeOperation): ElementId | undefined {
  const kind = operation.op === 'put' ? operation.record.kind : operation.kind;
  return kind === 'element'
    ? asElementId(operation.op === 'put' ? operation.record.id : operation.id)
    : undefined;
}

function asElement(record: DocumentRecord | undefined): ElementRecord | undefined {
  return record?.kind === 'element' ? record : undefined;
}

function onlyTranslated(before: ElementRecord, after: ElementRecord): boolean {
  return (
    (before.x !== after.x || before.y !== after.y) &&
    before.w === after.w &&
    before.h === after.h &&
    before.rotation === after.rotation &&
    before.flipX === after.flipX &&
    before.flipY === after.flipY &&
    deepEqualJson(before.props, after.props)
  );
}

function fieldsChanged(
  before: ElementRecord,
  after: ElementRecord,
  fields: readonly (keyof ElementRecord)[],
): boolean {
  return fields.some((field) => !deepEqualJson(before[field] ?? null, after[field] ?? null));
}

export class BindingsController {
  readonly api: BindingsApi;
  #settings: BindingOptions = DEFAULT_OPTIONS;
  /** target id → connector ids (committed state). */
  readonly #reverse = new Map<ElementId, Set<ElementId>>();
  /** connector id → bindings (committed state). */
  readonly #forward = new Map<ElementId, ConnectorBindings>();

  readonly #host: EditingHost<HostEditor>;
  readonly #definitionOf: (element: ElementRecord) => ElementDefinition | undefined;

  constructor(
    host: EditingHost<HostEditor>,
    definitionOf: (element: ElementRecord) => ElementDefinition | undefined,
  ) {
    this.#host = host;
    this.#definitionOf = definitionOf;
    this.api = {
      get: (id) => this.#get(id),
      bind: (id, end, binding, options) => this.#bind(id, end, binding, options),
      unbind: (id, end, options) => this.#unbind(id, end, options),
      connectorsOf: (id) => Object.freeze([...(this.#reverse.get(id) ?? [])]),
      isConnector: (id) => {
        const element = this.#host.editor.elements.get(id);
        return element !== undefined && this.#definitionOf(element)?.connector !== undefined;
      },
      candidate: (world, options) => this.#candidate(world, options),
      anchors: (id) => {
        const element = this.#host.editor.elements.get(id);
        return element === undefined ? [] : elementAnchors(this.context(), element);
      },
      resolve: (id) => {
        const element = this.#host.editor.elements.get(id);
        const path =
          element === undefined ? undefined : connectorWorldPath(this.context(), element);
        const start = path?.[0];
        const end = path?.[path.length - 1];
        return start === undefined || end === undefined ? undefined : { start, end };
      },
      derive: (connector) => deriveConnectorUpdate(this.context(), connector),
      stale: () => this.#stale(),
      repair: (ids, options) => this.#repair(ids, options),
      configure: (options) => this.#configure(options),
      options: () => this.#settings,
    };
  }

  /** Binding context reading the committed document (or a custom lookup). */
  context(lookup?: (id: ElementId) => ElementRecord | undefined): BindingContext {
    const editor = this.#host.editor;
    const element = lookup ?? ((id: ElementId) => editor.elements.get(id));
    return {
      element,
      definition: (record) => this.#definitionOf(record),
      frozen: (record) =>
        record.hidden || this.#layerHidden(record, (key) => editor.layers.get(key)),
      report: (error, context) => this.#host.report(error, context),
    };
  }

  #layerHidden(
    element: ElementRecord,
    lookup: (
      id: ElementRecord['layerId'],
    ) => { hidden: boolean; parentId?: ElementRecord['layerId'] } | undefined,
  ): boolean {
    let current = lookup(element.layerId);
    let depth = 0;

    while (current !== undefined && depth < 64) {
      if (current.hidden) {
        return true;
      }

      current = current.parentId === undefined ? undefined : lookup(current.parentId);
      depth += 1;
    }

    return false;
  }

  #stagedContext(staged: StagedRecords): BindingContext {
    const element = (id: ElementId): ElementRecord | undefined =>
      asElement(staged.get(recordKey('element', id)));
    return {
      element,
      definition: (record) => this.#definitionOf(record),
      frozen: (record) =>
        record.hidden ||
        this.#layerHidden(record, (id) => {
          const layer = staged.get(recordKey('layer', id));
          return layer?.kind === 'layer' ? layer : undefined;
        }),
      report: (error, context) => this.#host.report(error, context),
    };
  }

  rebuild(records: Iterable<DocumentRecord>): void {
    this.#reverse.clear();
    this.#forward.clear();

    for (const record of records) {
      if (record.kind === 'element') {
        this.#index(record.id, record);
      }
    }
  }

  #index(id: ElementId, element: ElementRecord | undefined): ConnectorBindings {
    const previous = this.#forward.get(id);

    for (const binding of [previous?.start, previous?.end]) {
      if (binding !== null && binding !== undefined) {
        this.#reverse.get(binding.elementId)?.delete(id);
      }
    }

    this.#forward.delete(id);
    const next = element === undefined ? undefined : connectorBindings(this.context(), element);

    if (next === undefined || (next.start === null && next.end === null)) {
      return NO_BINDINGS;
    }

    this.#forward.set(id, next);

    for (const binding of [next.start, next.end]) {
      if (binding !== null) {
        let connectors = this.#reverse.get(binding.elementId);

        if (connectors === undefined) {
          connectors = new Set();
          this.#reverse.set(binding.elementId, connectors);
        }

        connectors.add(id);
      }
    }

    return next;
  }

  /** Updates the index after a committed change and emits `binding.change`. */
  handleDocumentChange(changeSet: ChangeSet): void {
    const editor = this.#host.editor;
    const ids = new Set<ElementId>();

    for (const operation of changeSet.ops) {
      const id = operationElementId(operation);

      if (id !== undefined) {
        ids.add(id);
      }
    }

    const deleted = new Set([...ids].filter((id) => editor.elements.get(id) === undefined));
    const events: BindingChangeEvent[] = [];

    for (const id of ids) {
      const previous = this.#forward.get(id) ?? NO_BINDINGS;
      const element = editor.elements.get(id);
      const next = this.#index(id, element);

      if (element === undefined) {
        continue;
      }

      for (const end of ['start', 'end'] as const) {
        const before = previous[end];
        const after = next[end];

        if (deepEqualJson(before, after)) {
          continue;
        }

        const reason: BindingChangeReason =
          after !== null
            ? 'bind'
            : before !== null && deleted.has(before.elementId)
              ? 'target-deleted'
              : 'unbind';
        events.push(
          Object.freeze({
            connectorId: id,
            end,
            previous: before,
            next: after,
            reason,
          }),
        );
      }
    }

    for (const event of events) {
      this.#host.emit('binding.change', event);
    }
  }

  /** Connector updates for a local commit (unbind, validate, follow); returns changed keys. */
  deriveCommit(
    staged: StagedRecords,
    operations: readonly ChangeOperation[],
    update: (id: ElementId, patch: ElementUpdate) => void,
  ): string[] {
    const editor = this.#host.editor;
    const context = this.#stagedContext(staged);
    const changed = new Set<ElementId>();

    for (const operation of operations) {
      const id = operationElementId(operation);

      if (id !== undefined) {
        changed.add(id);
      }
    }

    const recompute = new Set<ElementId>();
    const unbind = new Map<ElementId, { start?: null; end?: null }>();
    const markUnbind = (connectorId: ElementId, end: ConnectorEnd): void => {
      unbind.set(connectorId, { ...unbind.get(connectorId), [end]: null });
    };

    for (const id of changed) {
      const before = editor.elements.get(id);
      const after = context.element(id);

      if (after !== undefined && this.#definitionOf(after)?.connector !== undefined) {
        const bindings = connectorBindings(context, after);
        const previous =
          before === undefined ? NO_BINDINGS : (this.#forward.get(id) ?? NO_BINDINGS);

        if (bindings !== undefined) {
          for (const end of ['start', 'end'] as const) {
            const binding = bindings[end];

            if (binding !== null && !deepEqualJson(binding, previous[end])) {
              this.#assertBindable(context, after, binding);
            }
          }

          if (before !== undefined && onlyTranslated(before, after)) {
            for (const end of ['start', 'end'] as const) {
              const binding = bindings[end];

              if (binding !== null && !changed.has(binding.elementId)) {
                markUnbind(id, end);
              }
            }
          }
        }

        if (before === undefined || fieldsChanged(before, after, TARGET_FIELDS)) {
          recompute.add(id);
        }
      }

      if (before === undefined) {
        continue;
      }

      for (const connectorId of this.#reverse.get(id) ?? []) {
        if (after === undefined) {
          const bindings = this.#forward.get(connectorId);

          for (const end of ['start', 'end'] as const) {
            if (bindings?.[end]?.elementId === id) {
              markUnbind(connectorId, end);
            }
          }
        } else if (fieldsChanged(before, after, TARGET_FIELDS)) {
          recompute.add(connectorId);
        }
      }
    }

    const keys: string[] = [];

    for (const [connectorId, ends] of unbind) {
      const connector = context.element(connectorId);

      if (connector === undefined) {
        continue;
      }

      const patch = connectorBindingUpdate(context, connector, ends);

      if (patch !== undefined) {
        update(connectorId, patch);
        keys.push(recordKey('element', connectorId));
      }
    }

    for (const connectorId of recompute) {
      const connector = context.element(connectorId);

      if (connector === undefined) {
        continue;
      }

      const patch = deriveConnectorUpdate(context, connector);

      if (patch !== undefined) {
        update(connectorId, patch);
        keys.push(recordKey('element', connectorId));
      }
    }

    return keys;
  }

  /** Ids of connectors in a checked remote change set that differ from the recomputation. */
  verify(staged: StagedRecords, ids: readonly ElementId[]): ElementId[] {
    const context = this.#stagedContext(staged);
    return ids.filter((id) => {
      const connector = context.element(id);
      return connector !== undefined && deriveConnectorUpdate(context, connector) !== undefined;
    });
  }

  /** Derived connector previews for a gesture's previewed records. */
  derivePreviews(previews: ReadonlyMap<ElementId, ElementRecord>): Map<ElementId, ElementUpdate> {
    const result = new Map<ElementId, ElementUpdate>();
    const editor = this.#host.editor;
    const connectors = new Set<ElementId>();

    for (const id of previews.keys()) {
      for (const connectorId of this.#reverse.get(id) ?? []) {
        if (!previews.has(connectorId)) {
          connectors.add(connectorId);
        }
      }
    }

    if (connectors.size === 0) {
      return result;
    }

    const context = this.context((id) => previews.get(id) ?? editor.elements.get(id));

    for (const connectorId of connectors) {
      const connector = editor.elements.get(connectorId);
      const patch = connector === undefined ? undefined : deriveConnectorUpdate(context, connector);

      if (patch !== undefined) {
        result.set(connectorId, patch);
      }
    }

    return result;
  }

  #assertBindable(context: BindingContext, connector: ElementRecord, binding: Binding): void {
    if (binding.elementId === connector.id) {
      throw new ValidationError(`Connector "${connector.id}" cannot bind to itself.`);
    }

    const target = context.element(binding.elementId);

    if (target === undefined) {
      throw new ValidationError(
        `Connector "${connector.id}" binds to missing element "${binding.elementId}".`,
      );
    }

    if (!this.#isBindable(target)) {
      throw new ValidationError(`Element "${target.id}" is not a bind target.`);
    }
  }

  #isBindable(target: ElementRecord): boolean {
    const definition = this.#definitionOf(target);

    if (definition === undefined || definition.connector !== undefined) {
      return false;
    }

    try {
      return definition.capabilities?.(target).bindable ?? true;
    } catch (error) {
      this.#host.report(error, `capabilities:${target.type}`);
      return false;
    }
  }

  #requireConnector(id: ElementId): ElementRecord {
    const element = this.#host.editor.elements.get(id);

    if (element === undefined) {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    if (this.#definitionOf(element)?.connector === undefined) {
      throw new ValidationError(`Element "${id}" is not a connector.`);
    }

    return element;
  }

  #get(id: ElementId): ConnectorBindings {
    const element = this.#requireConnector(id);
    return connectorBindings(this.context(), element) ?? NO_BINDINGS;
  }

  #bind(
    id: ElementId,
    end: ConnectorEnd,
    rawBinding: Binding,
    options: TransactionOptions = {},
  ): void {
    if (end !== 'start' && end !== 'end') {
      throw new ValidationError('Connector end must be "start" or "end".');
    }

    const parsed = safeParse(bindingSchema, rawBinding);

    if (!parsed.success || parsed.output === null) {
      throw new ValidationError('Invalid binding.');
    }

    const binding = parsed.output as Binding;
    const connector = this.#requireConnector(id);
    this.#assertBindable(this.context(), connector, binding);
    this.#writeBindings(connector, { [end]: binding }, { label: 'Bind connector', ...options });
  }

  #unbind(id: ElementId, end?: ConnectorEnd, options: TransactionOptions = {}): void {
    const connector = this.#requireConnector(id);
    const ends = end === undefined ? (['start', 'end'] as const) : [end];
    const patch: { start?: null; end?: null } = {};

    for (const which of ends) {
      patch[which] = null;
    }

    this.#writeBindings(connector, patch, {
      label: 'Unbind connector',
      ...options,
    });
  }

  #writeBindings(
    connector: ElementRecord,
    bindings: {
      readonly start?: Binding | null;
      readonly end?: Binding | null;
    },
    options: TransactionOptions,
  ): void {
    const update = connectorBindingUpdate(this.context(), connector, bindings);

    if (update === undefined) {
      throw new ValidationError(`Connector "${connector.id}" cannot update its bindings.`);
    }

    this.#host.editor.transact((transaction) => {
      transaction.elements.update(connector.id, update);
    }, options);
  }

  #candidate(world: Point, options: BindingCandidateOptions = {}): BindingCandidate | undefined {
    if (!this.#settings.enabled) {
      return undefined;
    }

    const editor = this.#host.editor;
    const zoom = editor.viewport.get().zoom;
    const distance = this.#settings.distance / zoom;
    const exclude = new Set<ElementId>(options.exclude ?? []);
    const modes = new Set<BindingMode>(options.modes ?? ['element', 'boundary', 'anchor']);

    if (options.connectorId !== undefined) {
      exclude.add(options.connectorId);
    }

    const context = this.context();
    // Unlike hitTest, the interior of unfilled shapes counts so arrows can be dropped anywhere on a target.
    const ids = editor.elements
      .intersecting(
        {
          minX: world.x - distance,
          minY: world.y - distance,
          maxX: world.x + distance,
          maxY: world.y + distance,
        },
        { test: 'bounds', order: 'render' },
      )
      .filter((element) => {
        if (exclude.has(element.id) || !this.#isBindable(element)) {
          return false;
        }

        const shape = targetShape(context, element);
        if (shape === undefined) {
          return false;
        }

        const local = applyMatrix(invertMatrix(elementMatrix(element)), world);
        return containsPoint(shape, local) || distanceToOutline(shape, local) <= distance;
      })
      .map((element) => element.id)
      .reverse();

    for (const id of ids) {
      const target = editor.elements.get(id);

      if (target === undefined || !editor.permissions.can('core.bind', id)) {
        continue;
      }

      const anchors = elementAnchors(context, target);
      const gap = this.#settings.defaultGap;
      let binding: Binding | undefined;

      if (options.exact === true && modes.has('boundary')) {
        binding = pointBinding(target, world);
      }

      if (binding === undefined && modes.has('anchor')) {
        let best: { anchor: ResolvedAnchor; distance: number } | undefined;

        for (const anchor of anchors) {
          const d = Math.hypot(anchor.point.x - world.x, anchor.point.y - world.y);

          if (d <= distance && (best === undefined || d < best.distance)) {
            best = { anchor, distance: d };
          }
        }

        if (best !== undefined) {
          binding = {
            elementId: id,
            mode: 'anchor',
            anchor: best.anchor.id,
            gap,
          };
        }
      }

      if (
        binding === undefined &&
        this.#settings.defaultMode === 'boundary' &&
        modes.has('boundary')
      ) {
        binding = this.#boundaryBinding(target, world, gap);
      }

      // Elbow arrows leave out `element`: they end at the outline unless `exact` is set.
      if (
        binding === undefined &&
        this.#settings.defaultMode === 'inside' &&
        modes.has('element') &&
        modes.has('boundary') &&
        this.#contains(context, target, world)
      ) {
        binding = pointBinding(target, world);
      }

      if (binding === undefined && modes.has('element')) {
        binding = { elementId: id, mode: 'element', gap };
      }

      if (binding === undefined && modes.has('boundary')) {
        binding = this.#boundaryBinding(target, world, gap);
      }

      if (binding === undefined) {
        continue;
      }

      const point = resolveBindingPoint(context, binding, options.reference ?? world);

      if (point === undefined) {
        continue;
      }

      return Object.freeze({ elementId: id, binding, point, anchors });
    }

    return undefined;
  }

  #contains(context: BindingContext, target: ElementRecord, world: Point): boolean {
    const shape = targetShape(context, target);
    return (
      shape !== undefined &&
      containsPoint(shape, applyMatrix(invertMatrix(elementMatrix(target)), world))
    );
  }

  #boundaryBinding(target: ElementRecord, world: Point, gap: number): Binding {
    const local = applyMatrix(invertMatrix(elementMatrix(target)), world);
    let point = local;

    try {
      const shape = this.#definitionOf(target)?.geometry?.shape(target);
      point =
        (shape === undefined ? undefined : closestPointOnOutline(shape, local)?.point) ?? local;
    } catch (error) {
      this.#host.report(error, `geometry:${target.type}`);
    }

    return focusBinding(target, point, gap);
  }

  #stale(): readonly ElementId[] {
    const context = this.context();
    const result: ElementId[] = [];

    for (const id of this.#forward.keys()) {
      const connector = this.#host.editor.elements.get(id);

      if (connector !== undefined && deriveConnectorUpdate(context, connector) !== undefined) {
        result.push(id);
      }
    }

    return Object.freeze(result);
  }

  #repair(ids?: readonly ElementId[], options: TransactionOptions = {}): void {
    const context = this.context();
    const targets = ids ?? [...this.#forward.keys()];
    const updates: [ElementId, ElementUpdate][] = [];

    for (const id of targets) {
      const connector = this.#host.editor.elements.get(id);
      const patch = connector === undefined ? undefined : deriveConnectorUpdate(context, connector);

      if (patch !== undefined) {
        updates.push([id, patch]);
      }
    }

    if (updates.length === 0) {
      return;
    }

    if (!updates.every(([id]) => this.#host.editor.permissions.can('core.resize', id))) {
      throw new CapabilityError('Repairing connectors requires "core.resize".');
    }

    this.#host.editor.transact(
      (transaction) => {
        for (const [id, patch] of updates) {
          transaction.elements.update(id, patch);
        }
      },
      { label: 'Repair bindings', history: 'skip', ...options },
    );
  }

  #configure(options: Partial<BindingOptions>): BindingOptions {
    const next = { ...this.#settings };

    if (options.enabled !== undefined) {
      if (typeof options.enabled !== 'boolean') {
        throw new ValidationError('bindings.enabled must be a boolean.');
      }

      next.enabled = options.enabled;
    }

    if (options.distance !== undefined) {
      if (!Number.isFinite(options.distance) || options.distance < 0 || options.distance > 256) {
        throw new ValidationError('bindings.distance must be between 0 and 256.');
      }

      next.distance = options.distance;
    }

    if (options.disableModifier !== undefined) {
      if (!['mod', 'alt', 'shift', 'none'].includes(options.disableModifier)) {
        throw new ValidationError('bindings.disableModifier is invalid.');
      }

      next.disableModifier = options.disableModifier;
    }

    if (options.defaultGap !== undefined) {
      if (
        !Number.isFinite(options.defaultGap) ||
        options.defaultGap < 0 ||
        options.defaultGap > MAX_BINDING_GAP
      ) {
        throw new ValidationError(`bindings.defaultGap must be between 0 and ${MAX_BINDING_GAP}.`);
      }

      next.defaultGap = options.defaultGap;
    }

    if (options.defaultMode !== undefined) {
      if (!['inside', 'element', 'boundary'].includes(options.defaultMode)) {
        throw new ValidationError(
          'bindings.defaultMode must be "inside", "element" or "boundary".',
        );
      }

      next.defaultMode = options.defaultMode;
    }

    this.#settings = Object.freeze(next);
    return this.#settings;
  }
}
