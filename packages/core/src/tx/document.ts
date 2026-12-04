import type { AssetController } from '../assets/assets.js';
import type { DocumentApi, SyncApi } from '../editor.js';
import { PendingAssetsError } from '../errors.js';
import type { EventHub } from '../events.js';
import type { ElementDefinition } from '../model/elements.js';
import { asAssetId } from '../model/ids.js';
import { deepFreeze, freezeJson } from '../model/json.js';
import { normalizeSnapshot, recordKey } from '../model/records.js';
import { SETTINGS_ID } from '../model/settings.js';
import type { TypeRegistry } from '../model/type-registry.js';
import type { PermissionController } from '../permissions/permissions.js';
import { projectChangeSet, projectRecords, type ProjectionHost } from '../sync/projection.js';
import { stripPreviousValues } from './change-set.js';
import type { DocumentStore } from './document-store.js';
import { sortRecords } from './record-diff.js';
import type { TransactionController } from './transactions.js';

/** `editor.document` */
export function createDocumentApi({
  store,
  types,
  events,
  transactions,
  assets,
  projectionHost,
}: {
  readonly store: DocumentStore;
  readonly types: TypeRegistry;
  readonly events: EventHub;
  readonly transactions: TransactionController<readonly ElementDefinition[]>;
  readonly assets: AssetController;
  readonly projectionHost: () => ProjectionHost;
}): DocumentApi {
  return {
    get revision() {
      return store.revision;
    },
    get id() {
      return store.id;
    },
    snapshot: () => store.snapshot(),
    snapshotFor: (actor, options) =>
      store.snapshot(
        projectRecords(projectionHost(), actor, options),
        // A host transform may return records that are not deeply frozen yet.
        options?.transform === undefined ? freezeJson : deepFreeze,
      ),
    background: () => {
      const record = store.records.get(recordKey('settings', SETTINGS_ID));
      return record?.kind === 'settings' ? record.background : undefined;
    },
    setBackground: (color, options = {}) =>
      transactions.transact((transaction) => transaction.settings.update({ background: color }), {
        label: 'Change background',
        ...options,
      }),
    serialize: (options) => {
      const snapshot = store.snapshot();
      const mode = options?.pendingAssets ?? assets.api.settings().pendingAssets;
      const pending = new Set<string>(assets.pendingIds());

      if (pending.size === 0 || mode === 'keep') {
        return snapshot;
      }

      if (mode === 'error') {
        throw new PendingAssetsError([...pending]);
      }

      const records = snapshot.records.filter((record) =>
        record.kind === 'asset'
          ? !pending.has(record.id)
          : record.kind !== 'element' || !assets.assetsOf(record).some((id) => pending.has(id)),
      );
      return Object.freeze({ ...snapshot, records: Object.freeze(records) });
    },
    load: (snapshot, options) => {
      transactions.assertIdle('A document cannot be loaded from inside a transaction.');
      store.load(snapshot, options);
    },
    migrate: (snapshot) => normalizeSnapshot(snapshot, types.definitions),
    get: (kind, id) => {
      store.assertActive();
      return store.records.get(recordKey(kind, id));
    },
    query: (filter = {}) => {
      store.assertActive();
      return sortRecords(
        [...store.records.values()].filter(
          (record) => filter.kind === undefined || record.kind === filter.kind,
        ),
      );
    },
    onChange: (listener) => events.on('document.change', (event) => listener(event.changeSet)),
    watch: (selector, listener, equals = Object.is) => {
      let current = selector(store.snapshot());

      return events.on('document.change', () => {
        const next = selector(store.snapshot());

        if (!equals(current, next)) {
          const previous = current;
          current = next;
          listener(next, previous);
        }
      });
    },
  };
}

/** `editor.sync` */
export function createSyncApi(
  store: DocumentStore,
  transactions: TransactionController<readonly ElementDefinition[]>,
  projectionHost: () => ProjectionHost,
): SyncApi {
  return {
    applyChanges: (changeSet, options = {}) => transactions.applyChanges(changeSet, options),
    validate: (changeSet, options = {}) => transactions.validate(changeSet, options),
    changesSince: (revision) => {
      store.assertActive();
      return store.log.since(revision);
    },
    stripPreviousValues,
    project: (changeSet, actor, options) =>
      projectChangeSet(projectionHost(), changeSet, actor, options),
  };
}

/** What projections read to decide what an actor may see. */
export function createProjectionHost(
  store: DocumentStore,
  permissions: PermissionController,
  assets: AssetController,
): ProjectionHost {
  store.assertActive();
  return {
    get: (kind, id) => store.records.get(recordKey(kind, id)),
    records: () => store.records.values(),
    viewable: (actor, record, lookup) => permissions.viewableAs(actor, record, lookup),
    assetsOf: (element) => assets.assetsOf(element),
    references: (id) => assets.api.references(asAssetId(id)),
  };
}
