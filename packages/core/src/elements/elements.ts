import type { ElementApi, ElementRuntimeApi } from '../editor.js';
import { NotFoundError } from '../errors.js';
import {
  createInternalEvent,
  type ElementCreateEvent,
  type ElementDeleteEvent,
  type ElementUpdateEvent,
  type EventHub,
} from '../events.js';
import { describeElement, type ElementDefinition } from '../model/elements.js';
import type { ElementId } from '../model/ids.js';
import { deepFreeze } from '../model/json.js';
import type { TypeRegistry } from '../model/type-registry.js';
import type { ElementRecord } from '../model/types.js';
import type { ElementRuntimeStore } from '../runtime/element-runtime.js';
import type { SceneIndex } from '../scene/scene.js';
import type { DocumentStore } from '../tx/document-store.js';
import { sortRecords } from '../tx/record-diff.js';
import type { RecordWriter } from '../tx/record-writer.js';
import type { TransactionController } from '../tx/transactions.js';

export interface ElementApiDependencies<Definitions extends readonly ElementDefinition[]> {
  readonly store: DocumentStore;
  readonly types: TypeRegistry;
  readonly scene: SceneIndex;
  readonly events: EventHub;
  readonly runtime: ElementRuntimeStore;
  readonly writer: RecordWriter;
  readonly transactions: TransactionController<Definitions>;
  /** Runs after an element type was registered, before its elements are indexed again. */
  onTypeRegistered(): void;
}

/** `editor.elements`: reads, writes, element types and runtime values. */
export function createElementApi<Definitions extends readonly ElementDefinition[]>({
  store,
  types,
  scene,
  events,
  runtime,
  writer,
  transactions,
  onTypeRegistered,
}: ElementApiDependencies<Definitions>): ElementApi<Definitions> {
  const requireElement = (id: ElementId): ElementRecord => {
    store.assertActive();
    const element = store.element(id);

    if (element === undefined) {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    return element;
  };

  const publishRuntime = (ids: readonly ElementId[]): void => {
    if (ids.length > 0) {
      events.afterDispatch(() =>
        events.dispatchBatch([createInternalEvent('element.runtime', { ids: [...new Set(ids)] })]),
      );
    }
  };

  const refreshType = (type: string, change: 'register' | 'unregister'): void => {
    scene.refreshType(type, store.records);
    const ids = runtime.invalidate({ type }, store.records);
    events.dispatchBatch([createInternalEvent('element.type', { type, change, ids })]);
  };

  const registerType = (definition: ElementDefinition, replace: boolean | undefined): void => {
    store.assertActive();
    types.register(definition, replace);
    onTypeRegistered();
    const revived = types.revive(definition.type, store.records);

    if (revived.size > 0) {
      store.migrate(revived);
    }

    refreshType(definition.type, 'register');
  };

  const runtimeApi: ElementRuntimeApi = {
    set: (id, value) => {
      // Fail now when the change is deferred; the element may also be gone by then.
      requireElement(id);
      events.afterDispatch(() => {
        requireElement(id);
        runtime.set(id, value);
        publishRuntime([id]);
      });
    },
    get: (id) => {
      store.assertActive();
      return runtime.get(id);
    },
    delete: (id) => {
      store.assertActive();
      const exists = runtime.has(id);
      events.afterDispatch(() => {
        if (runtime.delete(id)) {
          publishRuntime([id]);
        }
      });
      return exists;
    },
    invalidate: (target) => {
      store.assertActive();
      publishRuntime(runtime.invalidate(target, store.records));
    },
  };

  return {
    create: (input) => transactions.transact((transaction) => transaction.elements.create(input)),
    setCreateData: (data) => writer.setCreateData(data),
    createMany: (inputs) =>
      transactions.transact((transaction) => transaction.elements.createMany(inputs)),
    update: (id, patch, options) =>
      transactions.transact((transaction) => transaction.elements.update(id, patch), options),
    delete: (id) => transactions.transact((transaction) => transaction.elements.delete(id)),
    deleteMany: (ids, options) =>
      transactions.transact((transaction) => {
        for (const id of ids) {
          transaction.elements.delete(id);
        }
      }, options),
    get: (id) => {
      store.assertActive();
      return store.element(id);
    },
    isLocked: (id) => scene.isLocked(requireElement(id)),
    capabilities: (id) => types.capabilities(requireElement(id)),
    definitionOf: (type) => {
      store.assertActive();
      return types.definitions.get(type);
    },
    describe: (id) => {
      store.assertActive();
      const element = store.element(id);
      return element === undefined
        ? undefined
        : describeElement(element, types.definitions.get(element.type), (error) =>
            events.report(error, `describe:${element.type}`),
          );
    },
    geometryFor: (element) => {
      store.assertActive();
      return scene.geometryFor(element);
    },
    boundsFor: (element, kind = 'geometric') => {
      store.assertActive();
      return scene.boundsFor(element, kind);
    },
    query: (filter = {}) => {
      store.assertActive();

      return scene.memoized(
        `query:${filter.type ?? ''}:${filter.layerId ?? ''}:${filter.includeHidden === true}`,
        () =>
          Object.freeze(
            sortRecords(
              [...store.records.values()].filter(
                (record): record is ElementRecord =>
                  record.kind === 'element' &&
                  (filter.type === undefined || record.type === filter.type) &&
                  (filter.layerId === undefined || record.layerId === filter.layerId) &&
                  (filter.includeHidden === true ||
                    (!record.hidden && !scene.layers.effective(record.layerId).hidden)),
              ),
            ),
          ),
      );
    },
    inRenderOrder: (filter = {}) => {
      store.assertActive();
      return scene.inRenderOrder(filter);
    },
    bounds: (id, kind = 'geometric') => {
      store.assertActive();
      return scene.bounds(id, kind);
    },
    contentBounds: (options) => {
      store.assertActive();
      return scene.contentBounds(options);
    },
    geometry: (id) => {
      store.assertActive();
      return scene.geometry(id);
    },
    hitTest: (point, options) => {
      store.assertActive();
      return scene.hitTest(point, options);
    },
    intersecting: (box, options) => {
      store.assertActive();
      return scene.intersecting(box, options);
    },
    runtime: runtimeApi,
    unknown: () => {
      store.assertActive();

      return sortRecords([...store.records.values()])
        .filter(
          (record): record is ElementRecord => record.kind === 'element' && !types.isKnown(record),
        )
        .map((record) => deepFreeze({ type: record.type, record }));
    },
    isKnown: (type) => {
      store.assertActive();
      return types.definitions.has(type);
    },
    registerType: (definition, options = {}) => {
      store.assertActive();
      transactions.assertIdle('Element types cannot be registered inside a transaction.');
      events.afterDispatch(() => registerType(definition, options.replace));
    },
    unregisterType: (type) => {
      store.assertActive();
      transactions.assertIdle('Element types cannot be unregistered inside a transaction.');
      const exists = types.definitions.has(type);
      events.afterDispatch(() => {
        store.assertActive();

        if (types.unregister(type, store.records)) {
          refreshType(type, 'unregister');
        }
      });
      return exists;
    },
    subscribe: (id, listener, { props = [] } = {}) => {
      store.assertActive();
      const notify = (
        event: ElementCreateEvent | ElementUpdateEvent | ElementDeleteEvent,
      ): void => {
        if (event.element.id !== id) {
          return;
        }

        const patch =
          props.length === 0
            ? undefined
            : event.changeSet.ops.find(
                (operation) =>
                  operation.op === 'patch' && operation.kind === 'element' && operation.id === id,
              );

        // Without a patch the whole element is new, replaced or gone.
        if (
          patch?.op !== 'patch' ||
          Object.keys(patch.set).some((path) =>
            props.some((prop) => path === prop || path.startsWith(`${prop}.`)),
          )
        ) {
          listener(event);
        }
      };
      const disposers = [
        events.on('element.create', notify),
        events.on('element.update', notify),
        events.on('element.delete', notify),
      ];

      return () => disposers.forEach((dispose) => dispose());
    },
  };
}
