import {
  DisposedError,
  DuplicateIdError,
  NotFoundError,
  RevisionUnavailableError,
  ValidationError,
} from './errors.js';
import {
  createInternalEvent,
  EventHub,
  type EventApi,
  type EditorEventMap,
  type EditorEventName,
  type ElementCreateEvent,
  type ElementDeleteEvent,
  type LayerChangeEvent,
  type ElementUpdateEvent,
} from './events.js';
import {
  asDocumentId,
  asElementId,
  asLayerId,
  createRandomId,
  type ElementId,
  type IdGenerator,
  type LayerId,
  asGroupId,
  asAssetId,
  type AssetId,
  type GroupId,
} from './model/ids.js';
import { cloneJsonObject, deepFreeze } from './model/json.js';
import {
  DOCUMENT_FORMAT,
  DOCUMENT_FORMAT_VERSION,
  createDefaultLayer,
  normalizeRecord,
  normalizeSnapshot,
  recordKey,
  validateRecordChanges,
  validateRecordCollection,
} from './model/records.js';
import {
  DEFAULT_CAPABILITIES,
  UNKNOWN_ELEMENT_CAPABILITIES,
  describeElement,
  type ElementCapabilities,
  type ElementDefinition,
  type ElementDescription,
} from './model/elements.js';
import { builtinElements } from './model/builtins.js';
import type { FreedrawProps } from './model/freedraw.js';
import type { ArrowProps, LineProps } from './model/linear.js';

import type { ElementStyleDefaults } from './model/style.js';
import { StylesController, type StylesApi } from './styles/styles.js';
import { BindingsController, type BindingsApi } from './bindings/bindings.js';
import { FramesController, type FramesApi } from './frames/frames.js';
import { frameDerivation } from './frames/derivation.js';
import { bindingDerivation } from './bindings/derivation.js';
import { imageDerivation } from './image/derivation.js';
import { textDerivation } from './text/derivation.js';
import { emptyGroupDerivation } from './groups/cleanup.js';
import { DocumentSteps } from './tx/document-steps.js';
import { PluginController, type EditorPlugin, type PluginsApi } from './plugins/plugins.js';
import {
  OperationFailure,
  applyOperation,
  stageOperations,
  type StageNormalizers,
} from './tx/stage.js';
import { RecordWriter, RECORD_LABELS, type RuntimeCreateInput } from './tx/record-writer.js';
import {
  runCommitDerivations,
  type CommitDerivation,
  type CommitDerivationContext,
} from './tx/derivation.js';
import { LinearController, type LinearApi } from './linear/linear.js';
import type { StandardSchemaInput } from './model/schema.js';
import type {
  DocumentRecord,
  DocumentSnapshot,
  ElementRecord,
  JsonObject,
  JsonValue,
  LayerRecord,
  OrderKey,
  RecordKind,
} from './model/types.js';
import type { BoundsKind, Box, Point } from './geometry/types.js';
import {
  SceneIndex,
  type ElementGeometryResult,
  type HitTestOptions,
  type IntersectingOptions,
} from './scene/scene.js';
import type { LayerTreeNode } from './scene/order.js';
import { ElementRuntimeStore, type RuntimeInvalidation } from './runtime/element-runtime.js';
import { ViewportController, createDefaultFrameScheduler } from './viewport/viewport.js';
import type { EditingHost } from './editing-host.js';
import { InteractionController, type InteractionsApi } from './interactions/interactions.js';
import { SelectionController, type SelectionApi } from './selection/selection.js';
import { HistoryController, type HistoryApi } from './history/history.js';
import { TransformController, type TransformApi } from './transform/transform.js';
import { CommandRegistry, type CommandDefinition, type CommandsApi } from './commands/commands.js';
import { bindDefaultShortcuts, registerBuiltinCommands } from './commands/builtin.js';
import { ToolController, type ToolDefinition, type ToolsApi } from './tools/tools.js';
import { builtinTools } from './tools/builtin.js';
import { InputController } from './input/router.js';
import { OverlayController, type OverlaysApi } from './overlays/overlays.js';
import { PresenceController, type PresenceApi } from './presence/presence.js';
import { LaserController, type LaserApi } from './laser/laser.js';
import { FontController, type FontsApi } from './fonts/fonts.js';
import { TextController, type TextApi } from './text/text.js';
import { TEXT_TYPE } from './model/text.js';
import { SETTINGS_ID } from './model/settings.js';
import { GridController, type GridApi } from './grid/grid.js';
import { ClipboardController, type ClipboardApi } from './clipboard/clipboard.js';
import { IoController, type IoApi } from './io/io.js';
import { SnappingController, type SnappingApi } from './snapping/snapping.js';
import { AssetController, type AssetsApi } from './assets/assets.js';
import { ImagesController, type ImagesApi } from './image/images.js';
import { MaskRegistry, type MaskDefinition } from './masks/masks.js';
import { IMAGE_TYPE, createImageElement } from './model/image.js';
import { CommitRejectedError, PendingAssetsError, toError } from './errors.js';
import { LinkController, type LinksApi } from './links/links.js';
import {
  projectChangeSet,
  projectPreview,
  projectRecords,
  type ProjectionHost,
  type ProjectionOptions,
} from './sync/projection.js';
import {
  PermissionController,
  lookupFromMap,
  type PermissionsApi,
  type RecordLookup,
} from './permissions/permissions.js';
import { ModeController, type ModesApi } from './modes/modes.js';
import { LayerController, type LayerApi } from './layers/layers.js';
import { GroupController, type GroupsApi } from './groups/groups.js';
import { OrderController, type OrderApi } from './order/ordering.js';
import type {
  AssetCreateInput,
  AssetPatch,
  GroupCreateInput,
  GroupPatch,
  LayerCreateInput,
  LayerPatch,
  SettingsPatch,
  TransactionAssetsApi,
  TransactionGroupsApi,
  TransactionLayersApi,
  TransactionSettingsApi,
} from './model/record-inputs.js';
import { Keymap } from './input/keymap.js';
import type { InputApi, Platform } from './input/types.js';
import type { FrameScheduler, ViewportApi } from './viewport/types.js';
import {
  CHANGE_SET_FORMAT,
  CHANGE_SET_FORMAT_VERSION,
  createChangeSet,
  normalizeChangeSet,
  stripPreviousValues,
  type ChangeOrigin,
  type ChangeOperation,
  type ChangeSet,
} from './tx/change-set.js';
import {
  DraftRecordMap,
  type RecordCollectionView,
  type RecordMap,
  RecordOverlay,
} from './tx/staging.js';
import { compareRecords, createDerivedChangeSet, makeRecordDiff } from './tx/record-diff.js';

import { makeElementEvents } from './tx/element-events.js';

/** Create-input props per built-in type; fields with schema defaults are optional. */
export interface ElementTypes {
  'core.rectangle': JsonObject;
  'core.ellipse': JsonObject;
  'core.diamond': JsonObject;
  'core.line': Pick<LineProps, 'points'> & Partial<LineProps>;
  'core.arrow': Pick<ArrowProps, 'points'> & Partial<ArrowProps>;
  'core.freedraw': Pick<FreedrawProps, 'points'> & Partial<FreedrawProps>;
}

export type ElementProps<Type extends string> = Type extends keyof ElementTypes
  ? ElementTypes[Type]
  : JsonValue;

export type AllDefinitions<Definitions extends readonly ElementDefinition[]> =
  (typeof builtinElements)[number] | Definitions[number];

export type DefinitionFor<
  Definitions extends readonly ElementDefinition[],
  Type extends string,
> = Extract<AllDefinitions<Definitions>, { readonly type: Type }>;

export type PropsFor<Definitions extends readonly ElementDefinition[], Type extends string> = [
  DefinitionFor<Definitions, Type>,
] extends [never]
  ? ElementProps<Type>
  : DefinitionFor<Definitions, Type> extends ElementDefinition<string, infer Schema>
    ? StandardSchemaInput<Schema>
    : never;

export interface ElementCreateInput<Type extends string = string, Props = ElementProps<Type>> {
  readonly type: Type;
  readonly props?: NoInfer<Props>;
  readonly id?: ElementId;
  readonly layerId?: LayerId;
  readonly order?: OrderKey;
  readonly groupId?: ElementRecord['groupId'];
  readonly frameId?: ElementRecord['frameId'];
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rotation?: number;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly aspectLocked?: boolean;
  readonly opacity?: number;
  readonly name?: string;
  readonly style?: JsonObject;
  readonly label?: JsonValue;
  readonly link?: JsonValue;
  readonly refs?: readonly JsonValue[];
  readonly permissions?: JsonObject;
  readonly data?: JsonObject;
}

export interface ElementUpdate {
  readonly layerId?: LayerId;
  readonly order?: OrderKey;
  readonly groupId?: ElementRecord['groupId'] | undefined;
  readonly frameId?: ElementRecord['frameId'] | undefined;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly rotation?: number;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly aspectLocked?: boolean | undefined;
  readonly opacity?: number;
  readonly name?: string | undefined;
  readonly style?: JsonObject | undefined;
  readonly label?: JsonValue | undefined;
  readonly link?: JsonValue | undefined;
  readonly refs?: readonly JsonValue[] | undefined;
  readonly permissions?: JsonObject | undefined;
  readonly props?: JsonValue;
  readonly data?: JsonObject | undefined;
}

export interface ElementQuery {
  readonly type?: string;
  readonly layerId?: LayerId;
  readonly includeHidden?: boolean;
  readonly includeRestricted?: boolean;
}

export interface ContentBoundsOptions {
  readonly includeHidden?: boolean;
}

export interface ElementRuntimeApi {
  set(id: ElementId, value: unknown): void;
  get<Value = unknown>(id: ElementId): Value | undefined;
  delete(id: ElementId): boolean;
  invalidate(target: RuntimeInvalidation): void;
}

export interface LayerReadApi {
  get(id: LayerId): LayerRecord | undefined;
  list(): readonly LayerRecord[];
  tree(): readonly LayerTreeNode[];
  effective(id: LayerId): {
    readonly hidden: boolean;
    readonly locked: boolean;
    readonly opacity: number;
  };
  subscribe(listener: (event: LayerChangeEvent) => void): () => void;
}

export interface DocumentQuery {
  readonly kind?: RecordKind;
}

export interface ElementApi<Definitions extends readonly ElementDefinition[]> {
  create<Type extends string>(
    input: ElementCreateInput<Type, PropsFor<Definitions, Type>>,
  ): ElementId;
  createMany(inputs: readonly ElementCreateInput[]): readonly ElementId[];
  /**
   * Fields merged over the `data` of every element this editor creates (tools, paste,
   * duplicate and API), e.g. the creating user's id. `undefined` stops stamping.
   */
  setCreateData(data: JsonObject | undefined): void;
  update(id: ElementId, patch: ElementUpdate, options?: TransactionOptions): void;
  delete(id: ElementId): void;
  deleteMany(ids: readonly ElementId[], options?: TransactionOptions): void;
  get(id: ElementId): ElementRecord | undefined;
  isLocked(id: ElementId): boolean;
  capabilities(id: ElementId): ElementCapabilities;
  definitionOf(type: string): ElementDefinition | undefined;
  /** Display name and icon id (see `describeElement`); `undefined` for unknown ids. */
  describe(id: ElementId): ElementDescription | undefined;
  geometryFor(element: ElementRecord): ElementGeometryResult;
  boundsFor(element: ElementRecord, kind?: BoundsKind): Box;
  query(filter?: ElementQuery): readonly ElementRecord[];
  inRenderOrder(filter?: ElementQuery): readonly ElementRecord[];
  bounds(id: ElementId, kind?: BoundsKind): Box | undefined;
  contentBounds(options?: ContentBoundsOptions): Box | undefined;
  geometry(id: ElementId): ElementGeometryResult | undefined;
  hitTest(point: Point, options?: HitTestOptions): readonly ElementId[];
  intersecting(box: Box, options?: IntersectingOptions): readonly ElementRecord[];
  readonly runtime: ElementRuntimeApi;
  unknown(): readonly {
    readonly type: string;
    readonly record: ElementRecord;
  }[];
  isKnown(type: string): boolean;
  registerType(definition: ElementDefinition, options?: { readonly replace?: boolean }): void;
  unregisterType(type: string): boolean;
  subscribe(
    id: ElementId,
    listener: (event: ElementCreateEvent | ElementUpdateEvent | ElementDeleteEvent) => void,
    options?: { readonly props?: readonly string[] },
  ): () => void;
}

export interface TransactionElementsApi<Definitions extends readonly ElementDefinition[]> {
  create<Type extends string>(
    input: ElementCreateInput<Type, PropsFor<Definitions, Type>>,
  ): ElementId;
  createMany(inputs: readonly ElementCreateInput[]): readonly ElementId[];
  update(id: ElementId, patch: ElementUpdate): void;
  delete(id: ElementId): void;
  get(id: ElementId): ElementRecord | undefined;
}

export interface TransactionApi<Definitions extends readonly ElementDefinition[]> {
  readonly elements: TransactionElementsApi<Definitions>;
  readonly layers: TransactionLayersApi;
  readonly groups: TransactionGroupsApi;
  readonly assets: TransactionAssetsApi;
  readonly settings: TransactionSettingsApi;
}

/**
 * `amend` folds a patch into the history entries that created the patched records (e.g. the
 * upload result of a pending asset), so undo and redo use the amended records.
 */
export type HistoryMode = 'record' | 'skip' | 'merge' | 'amend';

export interface TransactionOptions {
  readonly origin?: ChangeOrigin;
  readonly id?: string;
  readonly label?: string;
  readonly history?: HistoryMode;
  readonly mergeKey?: string;
  readonly previewId?: string;
}

interface CommitInfo {
  readonly label?: string;
  readonly history?: HistoryMode;
  readonly mergeKey?: string;
}

export interface LoadOptions {
  readonly origin?: ChangeOrigin;
  readonly keepHistory?: boolean;
}

export interface DocumentApi {
  readonly revision: number;
  /** Id of the loaded document. */
  readonly id: string;
  snapshot(): DocumentSnapshot;
  /** Snapshot of what `actor` may see (see `sync.project`). */
  snapshotFor(actor: JsonValue | undefined, options?: ProjectionOptions): DocumentSnapshot;
  /** Snapshot for persistence; throws `PendingAssetsError` while uploads are pending (see `pendingAssets`). */
  serialize(options?: { readonly pendingAssets?: 'error' | 'omit' | 'keep' }): DocumentSnapshot;
  load(snapshot: unknown, options?: LoadOptions): void;
  migrate(snapshot: unknown): DocumentSnapshot;
  get(kind: RecordKind, id: string): DocumentRecord | undefined;
  query(filter?: DocumentQuery): readonly DocumentRecord[];
  /** Shared canvas background color from the settings record, if set. */
  background(): string | undefined;
  /** Sets or clears the shared background (needs `core.manage-canvas`). */
  setBackground(color: string | undefined, options?: TransactionOptions): void;
  onChange(listener: (changeSet: ChangeSet) => void): () => void;
  watch<Value>(
    selector: (snapshot: DocumentSnapshot) => Value,
    listener: (value: Value, previous: Value) => void,
    equals?: (left: Value, right: Value) => boolean,
  ): () => void;
}

export type OperationResultStatus = 'applied' | 'missing' | 'rejected' | 'aborted';

export interface OperationResult {
  readonly index: number;
  readonly status: OperationResultStatus;
  readonly message?: string;
}

export interface ApplyChangesOptions {
  readonly origin?: ChangeOrigin;
  readonly partial?: boolean;
  readonly onMissing?: 'skip' | 'reject';
  readonly trust?: 'authoritative' | 'checked';
  /**
   * With `trust: 'checked'`, enforces permissions for this actor (through `canAs`) instead of
   * the editor's local actor and mode. Pass `undefined` explicitly to check an anonymous actor.
   */
  readonly actor?: JsonValue | undefined;
}

export type ApplyChangesResult =
  | {
      readonly status: 'applied';
      readonly results: readonly OperationResult[];
      readonly revision: number;
      /** The committed change (top-level diff with previous values), ready for `sync.project`. */
      readonly changeSet: ChangeSet;
    }
  | {
      readonly status: 'duplicate';
      readonly results: readonly OperationResult[];
      readonly revision: number;
    }
  | {
      readonly status: 'queued';
      readonly id: string;
      readonly results: readonly OperationResult[];
      readonly revision: number;
    }
  | {
      readonly status: 'rejected';
      readonly results: readonly OperationResult[];
      readonly error: Error;
      readonly revision: number;
    };

export type ChangeSetValidationResult =
  | {
      readonly valid: true;
      readonly results: readonly OperationResult[];
    }
  | {
      readonly valid: false;
      readonly results: readonly OperationResult[];
      readonly error: Error;
    };

export interface SyncApi {
  applyChanges(changeSet: unknown, options?: ApplyChangesOptions): ApplyChangesResult;
  validate(changeSet: unknown, options?: ApplyChangesOptions): ChangeSetValidationResult;
  changesSince(revision: number): readonly ChangeSet[];
  stripPreviousValues(changeSet: ChangeSet): ChangeSet;
  /**
   * What `actor` may see of a change set that was just committed (call it inside
   * `document.onChange` or right after `applyChanges`, before the next commit). Records the actor
   * cannot view are dropped, visibility changes become `put`/`delete` operations, and assets
   * follow the visibility of the elements that reference them.
   */
  project(
    changeSet: ChangeSet,
    actor: JsonValue | undefined,
    options?: ProjectionOptions,
  ): ChangeSet;
}

export interface CommitContext {
  readonly origin: ChangeOrigin;
  /** The actor permissions were checked for: the local actor, or `applyChanges`' `actor`. */
  readonly actor: JsonValue | undefined;
  /** Records before the commit. */
  readonly previous: RecordLookup;
  /** Records as they will be after the commit. */
  readonly next: RecordLookup;
}

export type CommitHookResult = void | { readonly reject: string };

export type CommitHook = (changeSet: ChangeSet, context: CommitContext) => CommitHookResult;

export interface CommitHookOptions {
  /**
   * Also run for remote changes applied with `trust: 'checked'`. Hooks always run for local
   * origins (`local-user`, `local-api`, `plugin`, `history`) and never for `load` or
   * authoritative remote changes.
   */
  readonly trusted?: boolean;
}

export interface TransactionsApi {
  /** Registers a veto that runs after permission checks and before the change applies. */
  onBeforeCommit(hook: CommitHook, options?: CommitHookOptions): () => void;
}

/** Font ids used by text-bearing elements. */
function fontOfRecord(record: DocumentRecord): string | undefined {
  if (record.kind !== 'element') {
    return undefined;
  }

  const family: unknown = record.style?.fontFamily;
  return typeof family === 'string' && (record.type === TEXT_TYPE || record.label !== undefined)
    ? family
    : undefined;
}

export interface Editor<Definitions extends readonly ElementDefinition[]> {
  readonly document: DocumentApi;
  readonly elements: ElementApi<Definitions>;
  readonly layers: LayerApi;
  readonly viewport: ViewportApi;
  readonly sync: SyncApi;
  readonly transactions: TransactionsApi;
  readonly links: LinksApi;
  readonly events: EventApi;
  readonly selection: SelectionApi;
  readonly interactions: InteractionsApi;
  readonly transform: TransformApi;
  readonly history: HistoryApi;
  readonly commands: CommandsApi;
  readonly tools: ToolsApi;
  readonly input: InputApi;
  readonly permissions: PermissionsApi;
  readonly modes: ModesApi;
  readonly groups: GroupsApi;
  readonly order: OrderApi;
  readonly overlays: OverlaysApi;
  readonly presence: PresenceApi;
  readonly laser: LaserApi;
  readonly styles: StylesApi;
  readonly bindings: BindingsApi;
  readonly frames: FramesApi;
  readonly linear: LinearApi;
  readonly text: TextApi;
  readonly fonts: FontsApi;
  readonly assets: AssetsApi;
  readonly images: ImagesApi;
  readonly grid: GridApi;
  readonly snapping: SnappingApi;
  readonly clipboard: ClipboardApi;
  readonly io: IoApi;
  readonly plugins: PluginsApi;
  transact<Result>(
    operation: (transaction: TransactionApi<Definitions>) => Result,
    options?: TransactionOptions,
  ): Result;
  dispose(): void;
}

export interface CreateEditorOptions<
  Definitions extends readonly ElementDefinition[] = readonly [],
> {
  readonly elements?: Definitions;
  readonly document?: unknown;
  readonly idGenerator?: IdGenerator;
  readonly maxChangeLogEntries?: number;
  readonly frameScheduler?: FrameScheduler;
  readonly styleDefaults?: ElementStyleDefaults;
  readonly platform?: Platform;
  readonly tools?: readonly ToolDefinition[];
  readonly commands?: readonly CommandDefinition[];
  /** Installed once the editor is set up, in order (see `definePlugin`). */
  readonly plugins?: readonly EditorPlugin[];
  readonly defaultShortcuts?: boolean;
  /** Custom image masks (see `defineMask`). */
  readonly masks?: readonly MaskDefinition[];
}

export type AnyEditor = Editor<readonly ElementDefinition[]>;

interface DocumentMetadata {
  readonly meta?: JsonObject;
  readonly types?: Readonly<Record<string, number>>;
}

const CUSTOM_TYPE_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function normalizeOrigin(origin: ChangeOrigin | undefined, fallback: ChangeOrigin): ChangeOrigin {
  const selected = origin ?? fallback;

  return createChangeSet('origin-validation', selected, []).origin;
}

class TransactionDraft<Definitions extends readonly ElementDefinition[]> {
  readonly records: DraftRecordMap;
  readonly api: TransactionApi<Definitions>;

  constructor(
    initialRecords: ReadonlyMap<string, DocumentRecord>,
    createElement: (input: RuntimeCreateInput, records: DraftRecordMap) => ElementId,
    updateElement: (id: ElementId, patch: ElementUpdate, records: DraftRecordMap) => void,
    deleteElement: (id: ElementId, records: DraftRecordMap) => void,
    recordOperations: DraftRecordOperations,
  ) {
    this.records = new DraftRecordMap(initialRecords);
    const records = (): DraftRecordMap => this.records;

    const elements: TransactionElementsApi<Definitions> = {
      create: (input) => createElement(input, this.records),
      createMany: (inputs) => inputs.map((input) => createElement(input, this.records)),
      update: (id, patch) => updateElement(id, patch, this.records),
      delete: (id) => deleteElement(id, this.records),
      get: (id) => {
        const record = this.records.get(recordKey('element', id));
        return record?.kind === 'element' ? record : undefined;
      },
    };

    const layers: TransactionLayersApi = {
      create: (input) => recordOperations.createLayer(input, records()),
      update: (id, patch) => recordOperations.updateRecord('layer', id, patch, records()),
      delete: (id) => recordOperations.deleteRecord('layer', id, records()),
      get: (id) => {
        const record = this.records.get(recordKey('layer', id));
        return record?.kind === 'layer' ? record : undefined;
      },
    };
    const groups: TransactionGroupsApi = {
      create: (input = {}) => recordOperations.createGroup(input, records()),
      update: (id, patch) => recordOperations.updateRecord('group', id, patch, records()),
      delete: (id) => recordOperations.deleteRecord('group', id, records()),
      get: (id) => {
        const record = this.records.get(recordKey('group', id));
        return record?.kind === 'group' ? record : undefined;
      },
    };

    const assets: TransactionAssetsApi = {
      create: (input) => recordOperations.createAsset(input, records()),
      update: (id, patch) => recordOperations.updateRecord('asset', id, patch, records()),
      delete: (id) => recordOperations.deleteRecord('asset', id, records()),
      get: (id) => {
        const record = this.records.get(recordKey('asset', id));
        return record?.kind === 'asset' ? record : undefined;
      },
    };

    const settings: TransactionSettingsApi = {
      get: () => {
        const record = this.records.get(recordKey('settings', SETTINGS_ID));
        return record?.kind === 'settings' ? record : undefined;
      },
      update: (patch) => recordOperations.updateSettings(patch, records()),
    };

    this.api = { elements, layers, groups, assets, settings };
  }
}

interface DraftRecordOperations {
  createLayer(input: LayerCreateInput, records: DraftRecordMap): LayerId;
  createGroup(input: GroupCreateInput, records: DraftRecordMap): GroupId;
  createAsset(input: AssetCreateInput, records: DraftRecordMap): AssetId;
  updateSettings(patch: SettingsPatch, records: DraftRecordMap): void;
  updateRecord(
    kind: 'layer' | 'group' | 'asset',
    id: string,
    patch: LayerPatch | GroupPatch | AssetPatch,
    records: DraftRecordMap,
  ): void;
  deleteRecord(kind: 'layer' | 'group' | 'asset', id: string, records: DraftRecordMap): void;
}

const ENFORCED_ORIGINS = new Set(['local-user', 'local-api', 'plugin', 'history']);

export class EditorInstance<
  Definitions extends readonly ElementDefinition[],
> implements Editor<Definitions> {
  readonly events: EventApi;
  readonly document: DocumentApi;
  readonly elements: ElementApi<Definitions>;
  readonly layers: LayerApi;
  readonly viewport: ViewportApi;
  readonly sync: SyncApi;
  readonly transactions: TransactionsApi;
  readonly links: LinksApi;
  readonly selection: SelectionApi;
  readonly interactions: InteractionsApi;
  readonly transform: TransformApi;
  readonly history: HistoryApi;
  readonly commands: CommandsApi;
  readonly tools: ToolsApi;
  readonly input: InputApi;
  readonly permissions: PermissionsApi;
  readonly modes: ModesApi;
  readonly groups: GroupsApi;
  readonly order: OrderApi;
  readonly overlays: OverlaysApi;
  readonly presence: PresenceApi;
  readonly laser: LaserApi;
  readonly styles: StylesApi;
  readonly bindings: BindingsApi;
  readonly frames: FramesApi;
  readonly linear: LinearApi;
  readonly text: TextApi;
  readonly fonts: FontsApi;
  readonly assets: AssetsApi;
  readonly images: ImagesApi;
  readonly grid: GridApi;
  readonly snapping: SnappingApi;
  readonly clipboard: ClipboardApi;
  readonly io: IoApi;
  readonly plugins: PluginsApi;

  readonly #eventHub = new EventHub();
  readonly #gridController: GridController;
  readonly #maskRegistry: MaskRegistry;
  readonly #assetController: AssetController;
  readonly #imagesController: ImagesController;
  readonly #fontController: FontController;
  readonly #textController: TextController;
  readonly #stylesController: StylesController;
  readonly #bindingsController: BindingsController;
  readonly #framesController: FramesController;
  readonly #groupController: GroupController;
  readonly #writer: RecordWriter;
  readonly #pluginController: PluginController;
  readonly #stageNormalizers: StageNormalizers = {
    existing: (record) => this.#writer.normalizeExisting(record),
    isKnown: (record) => this.#isKnownElement(record),
  };
  /** Steps run on every local commit, in order (see `tx/derivation.ts`). */
  readonly #commitDerivations: readonly CommitDerivation[];
  readonly #linearController: LinearController;
  readonly #definitions = new Map<string, ElementDefinition>();
  readonly #coreTypes = new Set<string>();
  readonly #unresolvedUnknown = new Set<string>();
  readonly #runtimeStore = new ElementRuntimeStore();
  readonly #idGenerator: IdGenerator;
  readonly #maxChangeLogEntries: number;
  readonly #viewportController: ViewportController;
  readonly #interactionController: InteractionController;
  readonly #selectionController: SelectionController;
  readonly #historyController: HistoryController;
  readonly #toolController: ToolController;
  readonly #inputController: InputController;
  #pendingSelection: readonly ElementId[] | undefined;
  readonly #permissionController: PermissionController;
  #createData: JsonObject | undefined;
  readonly #commitHooks = new Set<{
    readonly hook: CommitHook;
    readonly trusted: boolean;
  }>();
  readonly #layerController: LayerController;
  readonly #overlayController: OverlayController;
  readonly #presenceController: PresenceController;
  #scene: SceneIndex;
  #records: RecordMap;
  #documentId: ReturnType<typeof asDocumentId>;
  #metadata: DocumentMetadata = {};
  #revisionValue = 0;
  readonly #changeLog: Array<{
    readonly revision: number;
    readonly changeSet: ChangeSet;
  }> = [];
  #oldestRetainedRevision = 0;
  readonly #seenTransactions = new Set<string>();
  #activeDraft: TransactionDraft<Definitions> | undefined;
  #disposed = false;

  constructor(options: CreateEditorOptions<Definitions>) {
    this.events = this.#eventHub;
    this.#idGenerator = options.idGenerator ?? createRandomId;
    this.#maxChangeLogEntries = options.maxChangeLogEntries ?? 1_000;

    if (!Number.isInteger(this.#maxChangeLogEntries) || this.#maxChangeLogEntries < 1) {
      throw new ValidationError('maxChangeLogEntries must be a positive integer.');
    }

    this.#maskRegistry = new MaskRegistry(options.masks ?? [], (error, context) =>
      this.#eventHub.report(error, context),
    );

    for (const definition of builtinElements) {
      this.#coreTypes.add(definition.type);
      this.#registerDefinition(
        definition.type === IMAGE_TYPE ? createImageElement(this.#maskRegistry) : definition,
        false,
      );
    }

    for (const definition of options.elements ?? []) {
      this.#registerDefinition(definition, false);
    }

    if (options.document === undefined) {
      this.#documentId = asDocumentId(this.#nextId());
      const layer = createDefaultLayer(this.#nextId());
      this.#records = validateRecordCollection([layer]);
    } else {
      const snapshot = normalizeSnapshot(options.document, this.#definitions);
      this.#documentId = snapshot.id;
      this.#metadata = this.#metadataFromSnapshot(snapshot);
      this.#records = validateRecordCollection(snapshot.records);
    }

    this.#viewportController = new ViewportController({
      ...(options.frameScheduler === undefined ? {} : { frameScheduler: options.frameScheduler }),
      getContentBounds: () => this.#scene.contentBounds(),
      getElementBounds: (id) => this.#scene.bounds(id, 'geometric'),
      emit: (event) =>
        this.#eventHub.dispatchBatch([createInternalEvent('viewport.change', event)]),
      subscribe: (listener) => this.#eventHub.on('viewport.change', listener),
    });
    const scheduler = options.frameScheduler ?? createDefaultFrameScheduler();
    const host: EditingHost<AnyEditor, AnyEditor> = {
      editor: this,
      extensionEditor: this,
      scheduler,
      platform: options.platform ?? 'other',
      emit: (name, value) => this.#emitEvent(name, value),
      nextId: () => this.#nextId(),
      report: (error, context) => this.#eventHub.report(error, context),
    };
    this.#stylesController = new StylesController(
      host,
      {
        definitionOf: (type) => this.#definitions.get(type),
        onDefaultsChange: () => this.#scene.rebuild(this.#records),
      },
      options.styleDefaults,
    );
    this.styles = this.#stylesController.api;
    this.#writer = new RecordWriter({
      definitions: this.#definitions,
      unresolvedUnknown: this.#unresolvedUnknown,
      nextId: () => this.#nextId(),
      createData: () => this.#createData,
      materializeStyle: (type, style) => this.#stylesController.materialize(type, style),
      isKnownElement: (record) => this.#isKnownElement(record),
      creationLayer: () => this.#layerController?.creationLayer(),
    });
    this.#fontController = new FontController(host, () => this.#usedFonts());
    this.fonts = this.#fontController.api;
    this.#textController = new TextController(host, {
      definitionOf: (type) => this.#definitions.get(type),
      styleChain: (type) => this.#stylesController.chain(type),
      fonts: this.fonts,
      onLayoutChange: () => this.#scene.rebuild(this.#records),
    });
    this.text = this.#textController.api;
    this.#assetController = new AssetController(host, {
      definitionOf: (type) => this.#definitions.get(type),
      records: () => this.#records.values(),
    });
    this.assets = this.#assetController.api;
    this.#scene = new SceneIndex(
      {
        getDefinition: (element) =>
          this.#isKnownElement(element) ? this.#definitions.get(element.type) : undefined,
        getZoom: () => this.#viewportController.api.get().zoom,
        reportError: (error, context) => this.#eventHub.report(error, context),
        getStyleDefaults: (element) => this.#stylesController.chain(element.type),
        getLabelBox: (element) =>
          this.#isKnownElement(element) ? this.#textController.labelBox(element) : undefined,
      },
      this.#records,
    );
    this.viewport = this.#viewportController.api;
    const layerReadApi = this.#createLayerApi();
    this.document = this.#createDocumentApi();
    this.elements = this.#createElementApi();
    this.sync = this.#createSyncApi();
    this.transactions = this.#createTransactionsApi();
    this.links = new LinkController(host).api;

    let modeController: ModeController | undefined;
    this.#permissionController = new PermissionController(
      host,
      () => modeController?.restrictionSet() ?? this.#permissionController.api.set([]),
    );
    this.permissions = this.#permissionController.api;
    this.#layerController = new LayerController(host, layerReadApi);
    this.layers = this.#layerController.api;
    this.#groupController = new GroupController(host, {
      compare: (left, right) => this.#scene.layers.compareElements(left, right),
    });
    this.#groupController.rebuild(this.#records.values());
    this.groups = this.#groupController.api;
    this.order = new OrderController(host).api;
    this.#scene.setViewFilter((element) => this.#permissionController.viewable(element));
    this.#interactionController = new InteractionController(host);
    this.interactions = {
      ...this.#interactionController.api,
      project: (preview, actor, options) =>
        projectPreview(this.#projectionHost(), preview, actor, options),
    };
    this.#bindingsController = new BindingsController(host, (element) =>
      this.#isKnownElement(element) ? this.#definitions.get(element.type) : undefined,
    );
    this.bindings = this.#bindingsController.api;
    this.#bindingsController.rebuild(this.#records.values());
    this.#framesController = new FramesController(host);
    this.frames = this.#framesController.api;
    this.#framesController.rebuild(this.#records.values());
    this.#interactionController.setMaterializer((type, style) =>
      this.#stylesController.materialize(type, style),
    );
    this.#interactionController.setNormalizer((base, record) =>
      this.#isKnownElement(record) ? this.#textController.normalize(base, record) : undefined,
    );
    this.#interactionController.setDeriver((previews) => {
      // Frame children move first, so connectors bound to them follow too.
      const frameDerived = this.#framesController.derivePreviews(previews);

      if (frameDerived.size === 0) {
        return this.#bindingsController.derivePreviews(previews);
      }

      const combined = new Map(previews);

      for (const [id, patch] of frameDerived) {
        const record = this.#records.get(recordKey('element', id));

        if (record?.kind === 'element') {
          combined.set(id, { ...record, ...patch } as ElementRecord);
        }
      }

      return new Map([...frameDerived, ...this.#bindingsController.derivePreviews(combined)]);
    });
    this.#overlayController = new OverlayController(host);
    this.overlays = this.#overlayController.api;
    this.#gridController = new GridController(host);
    this.grid = this.#gridController.api;
    this.snapping = new SnappingController(host, {
      grid: () => this.#gridController.api.geometry(),
      gridVisible: () => this.#gridController.api.visible(),
      definitionOf: (type) => this.#definitions.get(type),
      revision: () => this.#revisionValue,
    }).api;
    this.clipboard = new ClipboardController(host, {
      definitionOf: (type) => this.#definitions.get(type),
      normalize: (record) => this.#normalizeRecord(record),
    }).api;
    this.io = new IoController(host, {
      definitionOf: (type) => this.#definitions.get(type),
      migrateSnapshot: (snapshot) => normalizeSnapshot(snapshot, this.#definitions),
      localFile: (id) => this.#assetController.localFile(id),
      attachFile: (id, prepared) => this.assets.attachFile(id, prepared),
    }).api;
    for (const name of ['interaction.commit', 'interaction.cancel'] as const) {
      this.#eventHub.on(name, () => this.snapping.clearGuides());
    }
    this.#selectionController = new SelectionController(host, this.interactions);
    this.selection = this.#selectionController.api;
    this.#historyController = new HistoryController(host, {
      get: () => this.#pendingSelection ?? this.selection.get(),
      restore: (ids) => this.selection.set(ids),
    });
    this.history = this.#historyController.api;
    this.transform = new TransformController(host).api;
    const commandRegistry = new CommandRegistry(
      () => this,
      (id, reason) => host.emit('command.change', Object.freeze({ id, reason })),
    );
    this.commands = commandRegistry.api;
    let inputController: InputController | undefined;
    const keymapProxy = new Keymap(host.platform, () =>
      host.emit('command.change', Object.freeze({ reason: 'keymap' as const })),
    );
    this.#toolController = new ToolController(
      host,
      keymapProxy.api,
      () => {
        this.interactions.cancel();
      },
      () => inputController?.refreshCursor(),
    );
    this.tools = this.#toolController.api;
    inputController = new InputController(
      host,
      this.#toolController,
      this.selection,
      this.interactions,
      this.commands,
      keymapProxy,
    );
    this.#inputController = inputController;
    this.input = inputController.api;
    this.#linearController = new LinearController(host);
    this.linear = this.#linearController.api;
    this.#imagesController = new ImagesController(
      host,
      this.#assetController,
      this.#maskRegistry,
      () => this.#scene.rebuild(this.#records),
    );
    // Commit derivation order: an image's size comes from its asset, text may resize its
    // box, frames move children, connectors follow all of that, then empty groups go.
    this.#commitDerivations = [
      imageDerivation(this.#imagesController),
      textDerivation(this.#textController),
      frameDerivation(this.#framesController),
      bindingDerivation(this.#bindingsController),
      emptyGroupDerivation,
    ];
    this.images = this.#imagesController.api;
    this.#selectionController.setHandleOverride(
      (records) =>
        this.#imagesController.handles(records) ?? this.#linearController.handles(records),
    );
    inputController.setPointSessions(
      (handle, down) =>
        this.#imagesController.session(handle, down) ??
        this.#linearController.session(handle, down),
    );
    this.#eventHub.on('selection.change', () => this.#imagesController.revalidate());
    this.#eventHub.on('selection.change', (event) =>
      this.#linearController.handleSelectionChange(event.selection),
    );
    this.#eventHub.on('tool.change', () => this.linear.exit());

    // Internal reactions to document changes and loads, in order (see tx/document-steps.ts).
    const documentSteps = new DocumentSteps(
      {
        change: [
          {
            id: 'groups',
            run: (changeSet) => this.#groupController.handleDocumentChange(changeSet),
          },
          {
            id: 'assets',
            run: (changeSet) => this.#assetController.handleDocumentChange(changeSet),
          },
          { id: 'grid', run: (changeSet) => this.#gridController.handleDocumentChange(changeSet) },
          { id: 'images', run: () => this.#imagesController.revalidate() },
          {
            id: 'bindings',
            run: (changeSet) => this.#bindingsController.handleDocumentChange(changeSet),
          },
          {
            id: 'frames',
            run: (changeSet) => this.#framesController.handleDocumentChange(changeSet),
          },
          { id: 'pending-selection', run: () => (this.#pendingSelection = this.selection.get()) },
          {
            id: 'interactions',
            run: (changeSet) => this.#interactionController.handleDocumentChange(changeSet),
          },
          { id: 'selection', run: () => this.#selectionController.prune() },
          { id: 'linear', run: () => this.#linearController.revalidate() },
          { id: 'text', run: () => this.#textController.handleRemoval() },
          { id: 'active-layer', run: () => this.#layerController.refreshActive() },
        ],
        load: [
          { id: 'text', run: () => this.#textController.dispose() },
          { id: 'assets', run: () => this.#assetController.handleLoad() },
          { id: 'grid', run: () => this.#gridController.refresh() },
          { id: 'images', run: () => this.images.stopCrop() },
          { id: 'bindings', run: () => this.#bindingsController.rebuild(this.#records.values()) },
          { id: 'frames', run: () => this.#framesController.rebuild(this.#records.values()) },
          { id: 'groups', run: () => this.#groupController.rebuild(this.#records.values()) },
          { id: 'linear', run: () => this.linear.exit() },
          { id: 'permissions', run: () => this.#permissionController.clearCache() },
          { id: 'layers', run: () => this.#layerController.reset() },
          { id: 'interactions', run: () => this.interactions.cancel() },
          { id: 'selection', run: () => this.#selectionController.clearSilently() },
          {
            id: 'history',
            run: (event) => {
              if (event.keepHistory !== true) {
                this.#historyController.clear();
              }
            },
          },
        ],
      },
      (error, context) => this.#eventHub.report(error, context),
    );
    this.#eventHub.on('document.change', (event) => documentSteps.change(event.changeSet));
    this.#eventHub.on('document.load', (event) => documentSteps.load(event));
    this.#eventHub.on('font.status', () => {
      this.#textController.invalidate();
      this.#scene.rebuild(this.#records);
    });
    this.#eventHub.on('transaction.commit', (event) => {
      this.#historyController.handleCommit(event);
      this.#pendingSelection = undefined;
    });
    this.#eventHub.on('interaction.cancel', () => inputController?.handleInteractionCancel());

    registerBuiltinCommands(this.commands);

    for (const command of options.commands ?? []) {
      this.commands.register(command);
    }

    this.#pluginController = new PluginController(host);
    this.plugins = this.#pluginController.api;

    if (options.defaultShortcuts !== false) {
      bindDefaultShortcuts(this.input.keymap);
    }

    for (const tool of builtinTools()) {
      this.tools.register(tool);
    }

    for (const tool of options.tools ?? []) {
      this.tools.register(tool, { replace: true });
    }

    this.#presenceController = new PresenceController(host, this.overlays, (peerId) =>
      this.interactions.clearRemote(peerId),
    );
    this.presence = this.#presenceController.api;
    this.laser = new LaserController(host, this.overlays, (stroke) =>
      this.#presenceController.publishLaser(stroke),
    ).api;
    modeController = new ModeController(
      host,
      (ids) => this.#permissionController.api.set(ids),
      () => {
        this.#permissionController.notifyRestrictionsChanged();
      },
    );
    this.modes = modeController.api;
    this.#eventHub.on('permissions.change', () => {
      this.#scene.invalidate();
      this.#selectionController.prune();
      this.#layerController.refreshActive();
      this.#linearController.revalidate();
    });
    this.#eventHub.on('mode.change', () => {
      this.#scene.invalidate();
      this.#selectionController.prune();
      this.#linearController.revalidate();
    });
    this.#layerController.refreshActive();
    inputController.refreshCursor();
  }

  transact<Result>(
    operation: (transaction: TransactionApi<Definitions>) => Result,
    options: TransactionOptions = {},
  ): Result {
    this.#assertActive();

    if (this.#activeDraft !== undefined) {
      const checkpoint = this.#activeDraft.records.checkpoint();

      try {
        return this.#runTransactionCallback(operation, this.#activeDraft.api);
      } catch (error) {
        this.#activeDraft.records.restore(checkpoint);
        throw error;
      }
    }

    const draft = this.#createDraft();
    this.#activeDraft = draft;
    let result: Result;

    try {
      result = this.#runTransactionCallback(operation, draft.api);
    } catch (error) {
      this.#activeDraft = undefined;
      const id = options.id ?? this.#nextId();
      this.#publishRejected(id, toError(error));
      throw error;
    }

    this.#activeDraft = undefined;

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.#commitDeferredDraft(draft, options));
      return result;
    }

    try {
      this.#commitDraft(draft, options);
    } catch (error) {
      const id = options.id ?? this.#nextId();
      this.#publishRejected(id, toError(error));
      throw error;
    }

    return result;
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }

    if (this.#activeDraft !== undefined) {
      throw new ValidationError('The editor cannot be disposed from inside a transaction.');
    }

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.dispose());
      return;
    }

    // Plugin cleanups may still use the editor.
    this.#pluginController.dispose();
    this.#disposed = true;
    this.#records.clear();
    this.#definitions.clear();
    this.#unresolvedUnknown.clear();
    this.#seenTransactions.clear();
    this.#changeLog.length = 0;
    this.#runtimeStore.clear();
    this.#viewportController.dispose();
    this.#textController.dispose();
    this.#assetController.dispose();
    this.#interactionController.dispose();
    this.#fontController.dispose();
    this.#overlayController.dispose();
    this.#presenceController.dispose();
    this.#inputController.dispose();
    this.#scene.dispose();
    this.#eventHub.dispose();
  }

  #createDocumentApi(): DocumentApi {
    const getRevision = (): number => this.#revisionValue;
    const getId = (): string => this.#documentId;
    const api: DocumentApi = {
      get revision() {
        return getRevision();
      },
      get id() {
        return getId();
      },
      snapshot: () => this.#createSnapshot(),
      snapshotFor: (actor, options) => this.#snapshotFor(actor, options),
      background: () => {
        const record = this.#records.get(recordKey('settings', SETTINGS_ID));
        return record?.kind === 'settings' ? record.background : undefined;
      },
      setBackground: (color, options = {}) => {
        this.transact((transaction) => transaction.settings.update({ background: color }), {
          label: 'Change background',
          ...options,
        });
      },
      serialize: (options) => this.#serializeSnapshot(options?.pendingAssets),
      load: (snapshot, options) => this.#loadSnapshot(snapshot, options),
      migrate: (snapshot) => normalizeSnapshot(snapshot, this.#definitions),
      get: (kind, id) => {
        this.#assertActive();
        return this.#records.get(recordKey(kind, id));
      },
      query: (filter = {}) => {
        this.#assertActive();
        return sortRecords(
          [...this.#records.values()].filter(
            (record) => filter.kind === undefined || record.kind === filter.kind,
          ),
        );
      },
      onChange: (listener) =>
        this.#eventHub.on('document.change', (event) => listener(event.changeSet)),
      watch: (selector, listener, equals = Object.is) => {
        let current = selector(this.#createSnapshot());

        return this.#eventHub.on('document.change', () => {
          const next = selector(this.#createSnapshot());

          if (!equals(current, next)) {
            const previous = current;
            current = next;
            listener(next, previous);
          }
        });
      },
    };
    return api;
  }

  #createElementApi(): ElementApi<Definitions> {
    const runtime: ElementRuntimeApi = {
      set: (id, value) => {
        this.#assertActive();

        if (this.#records.get(recordKey('element', id))?.kind !== 'element') {
          throw new NotFoundError(`Element "${id}" does not exist.`);
        }

        if (this.#eventHub.isDispatching) {
          this.#eventHub.afterDispatch(() => this.#setRuntime(id, value));
          return;
        }

        this.#runtimeStore.set(id, value);
        this.#publishRuntime([id]);
      },
      get: (id) => {
        this.#assertActive();
        return this.#runtimeStore.get(id);
      },
      delete: (id) => {
        this.#assertActive();

        if (this.#eventHub.isDispatching) {
          const existed = this.#runtimeStore.has(id);
          this.#eventHub.afterDispatch(() => this.#deleteRuntime(id));
          return existed;
        }

        const deleted = this.#runtimeStore.delete(id);

        if (deleted) {
          this.#publishRuntime([id]);
        }

        return deleted;
      },
      invalidate: (target) => {
        this.#assertActive();
        const ids = this.#runtimeStore.invalidate(target, this.#records);

        if (this.#eventHub.isDispatching) {
          this.#eventHub.afterDispatch(() => this.#publishRuntime(ids));
        } else {
          this.#publishRuntime(ids);
        }
      },
    };

    const api: ElementApi<Definitions> = {
      create: (input) => this.transact((transaction) => transaction.elements.create(input)),
      setCreateData: (data) => {
        this.#createData = data === undefined ? undefined : cloneJsonObject(data, 'create data');
      },
      createMany: (inputs) =>
        this.transact((transaction) => transaction.elements.createMany(inputs)),
      update: (id, patch, options) =>
        this.transact((transaction) => transaction.elements.update(id, patch), options),
      deleteMany: (ids, options) =>
        this.transact((transaction) => {
          for (const id of ids) {
            transaction.elements.delete(id);
          }
        }, options),
      isLocked: (id) => {
        this.#assertActive();
        const element = this.#scene.getElement(id);

        if (element === undefined) {
          throw new NotFoundError(`Element "${id}" does not exist.`);
        }

        return this.#scene.isLocked(element);
      },
      capabilities: (id) => {
        this.#assertActive();
        return this.#resolveCapabilities(id);
      },
      definitionOf: (type) => {
        this.#assertActive();
        return this.#definitions.get(type);
      },
      describe: (id) => {
        this.#assertActive();
        const element = this.#scene.getElement(id);
        return element === undefined
          ? undefined
          : describeElement(element, this.#definitions.get(element.type));
      },
      geometryFor: (element) => {
        this.#assertActive();
        return this.#scene.geometryFor(element);
      },
      boundsFor: (element, kind = 'geometric') => {
        this.#assertActive();
        return this.#scene.boundsFor(element, kind);
      },
      delete: (id) => this.transact((transaction) => transaction.elements.delete(id)),
      get: (id) => {
        this.#assertActive();
        const record = this.#records.get(recordKey('element', id));
        return record?.kind === 'element' ? record : undefined;
      },
      query: (filter = {}) => {
        this.#assertActive();

        return this.#scene.memoized(
          `query:${filter.type ?? ''}:${filter.layerId ?? ''}:${filter.includeHidden === true}`,
          () =>
            Object.freeze(
              sortRecords(
                [...this.#records.values()].filter(
                  (record): record is ElementRecord =>
                    record.kind === 'element' &&
                    (filter.type === undefined || record.type === filter.type) &&
                    (filter.layerId === undefined || record.layerId === filter.layerId) &&
                    (filter.includeHidden === true ||
                      (!record.hidden && !this.#scene.layers.effective(record.layerId).hidden)),
                ),
              ),
            ),
        );
      },
      inRenderOrder: (filter = {}) => {
        this.#assertActive();
        return this.#scene.inRenderOrder(filter);
      },
      bounds: (id, kind = 'geometric') => {
        this.#assertActive();
        return this.#scene.bounds(id, kind);
      },
      contentBounds: (options) => {
        this.#assertActive();
        return this.#scene.contentBounds(options);
      },
      geometry: (id) => {
        this.#assertActive();
        return this.#scene.geometry(id);
      },
      hitTest: (point, options) => {
        this.#assertActive();
        return this.#scene.hitTest(point, options);
      },
      intersecting: (box, options) => {
        this.#assertActive();
        return this.#scene.intersecting(box, options);
      },
      runtime,
      unknown: () => {
        this.#assertActive();

        return sortRecords([...this.#records.values()])
          .filter(
            (record): record is ElementRecord =>
              record.kind === 'element' && !this.#isKnownElement(record),
          )
          .map((record) => deepFreeze({ type: record.type, record }));
      },
      isKnown: (type) => {
        this.#assertActive();
        return this.#definitions.has(type);
      },
      registerType: (definition, registerOptions = {}) =>
        this.#registerType(definition, registerOptions),
      unregisterType: (type) => this.#unregisterType(type),
      subscribe: (id, listener, options = {}) => {
        this.#assertActive();
        const props = options.props;
        const relevant = (changeSet: ChangeSet): boolean => {
          const operation = changeSet.ops.find((item) => {
            if (item.op === 'put') {
              return item.record.kind === 'element' && item.record.id === id;
            }

            return item.kind === 'element' && item.id === id;
          });

          if (operation === undefined) {
            return false;
          }

          if (props === undefined || props.length === 0) {
            return true;
          }

          if (operation.op !== 'patch') {
            return true;
          }

          return Object.keys(operation.set).some((path) =>
            props.some((prop) => path === prop || path.startsWith(`${prop}.`)),
          );
        };

        const disposers = [
          this.#eventHub.on('element.create', (event) => {
            if (event.element.id === id && relevant(event.changeSet)) {
              listener(event);
            }
          }),
          this.#eventHub.on('element.update', (event) => {
            if (event.element.id === id && relevant(event.changeSet)) {
              listener(event);
            }
          }),
          this.#eventHub.on('element.delete', (event) => {
            if (event.element.id === id && relevant(event.changeSet)) {
              listener(event);
            }
          }),
        ];

        return () => {
          for (const dispose of disposers) {
            dispose();
          }
        };
      },
    };

    return api;
  }

  #createLayerApi(): LayerReadApi {
    return {
      get: (id) => {
        this.#assertActive();
        return this.#scene.layers.get(id);
      },
      list: () => {
        this.#assertActive();
        return this.#scene.layers.list();
      },
      tree: () => {
        this.#assertActive();
        return this.#scene.layers.tree();
      },
      effective: (id) => {
        this.#assertActive();

        if (this.#scene.layers.get(id) === undefined) {
          throw new NotFoundError(`Layer "${id}" does not exist.`);
        }

        return this.#scene.layers.effective(id);
      },
      subscribe: (listener) => this.#eventHub.on('layer.change', listener),
    };
  }

  #createSyncApi(): SyncApi {
    return {
      applyChanges: (changeSet, options = {}) => this.#applyChangeSet(changeSet, options),
      validate: (changeSet, options = {}) => this.#validateChangeSet(changeSet, options),
      changesSince: (revision) => this.#changesSince(revision),
      stripPreviousValues,
      project: (changeSet, actor, options) =>
        projectChangeSet(this.#projectionHost(), changeSet, actor, options),
    };
  }

  #projectionHost(): ProjectionHost {
    this.#assertActive();
    return {
      get: (kind, id) => this.#records.get(recordKey(kind, id)),
      records: () => this.#records.values(),
      viewable: (actor, record, lookup) =>
        this.#permissionController.viewableAs(actor, record, lookup),
      assetsOf: (element) => this.#assetController.assetsOf(element),
      references: (id) => this.assets.references(asAssetId(id)),
    };
  }

  #snapshotFor(actor: JsonValue | undefined, options?: ProjectionOptions): DocumentSnapshot {
    const snapshot = this.#createSnapshot();
    const records = sortRecords(projectRecords(this.#projectionHost(), actor, options));
    return deepFreeze({ ...snapshot, records });
  }

  #runCommitHooks(changeSet: ChangeSet, context: CommitContext, remote: boolean): void {
    for (const entry of [...this.#commitHooks]) {
      if (remote && !entry.trusted) {
        continue;
      }

      let result: CommitHookResult;

      try {
        result = entry.hook(changeSet, context);
      } catch (error) {
        this.#eventHub.report(error, 'commit hook');
        throw new CommitRejectedError('A commit hook failed.', error);
      }

      if (result !== undefined) {
        throw new CommitRejectedError(result.reject);
      }
    }
  }

  #createTransactionsApi(): TransactionsApi {
    return {
      onBeforeCommit: (hook, options = {}) => {
        const entry = { hook, trusted: options.trusted === true };
        this.#commitHooks.add(entry);
        return () => {
          this.#commitHooks.delete(entry);
        };
      },
    };
  }

  #setRuntime(id: ElementId, value: unknown): void {
    this.#assertActive();

    if (this.#records.get(recordKey('element', id))?.kind !== 'element') {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    this.#runtimeStore.set(id, value);
    this.#publishRuntime([id]);
  }

  #deleteRuntime(id: ElementId): boolean {
    this.#assertActive();
    const deleted = this.#runtimeStore.delete(id);

    if (deleted) {
      this.#publishRuntime([id]);
    }

    return deleted;
  }

  #publishTypeChange(type: string, change: 'register' | 'unregister'): void {
    const ids = this.#runtimeStore.invalidate({ type }, this.#records);
    this.#eventHub.dispatchBatch([createInternalEvent('element.type', { type, change, ids })]);
  }

  #emitEvent<EventName extends EditorEventName>(
    name: EventName,
    value: EditorEventMap[EventName],
  ): void {
    if (this.#disposed) {
      return;
    }

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.#emitEvent(name, value));
      return;
    }

    this.#eventHub.dispatchBatch([createInternalEvent(name, value)]);
  }

  #publishRuntime(ids: readonly ElementId[]): void {
    const uniqueIds = [...new Set(ids)];

    if (uniqueIds.length === 0) {
      return;
    }

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.#publishRuntime(uniqueIds));
      return;
    }

    this.#eventHub.dispatchBatch([createInternalEvent('element.runtime', { ids: uniqueIds })]);
  }

  #createDraft(): TransactionDraft<Definitions> {
    return new TransactionDraft(
      this.#records,
      (input, records) => this.#writer.createElement(input, records),
      (id, patch, records) => this.#writer.updateElement(id, patch, records),
      (id, records) => this.#writer.deleteElement(id, records),
      {
        createLayer: (input, records) => this.#writer.createLayer(input, records),
        createGroup: (input, records) => this.#writer.createGroup(input, records),
        createAsset: (input, records) => this.#writer.createAsset(input, records),
        updateSettings: (patch, records) => {
          const key = recordKey('settings', SETTINGS_ID);
          const current = records.get(key);
          const next: Record<string, unknown> =
            current?.kind === 'settings' ? { ...current } : { kind: 'settings', id: SETTINGS_ID };

          for (const [field, value] of Object.entries(patch)) {
            if (field !== 'grid' && field !== 'data' && field !== 'background') {
              throw new ValidationError(`Property "${field}" cannot be patched on settings.`);
            }

            if (value === undefined) {
              delete next[field];
            } else {
              next[field] = value;
            }
          }

          records.set(key, this.#normalizeRecord(next));
        },
        updateRecord: (kind, id, patch, records) =>
          this.#writer.updateFields(kind, id, patch, records),
        deleteRecord: (kind, id, records) => {
          if (!records.delete(recordKey(kind, id))) {
            throw new NotFoundError(`${RECORD_LABELS[kind]} "${id}" does not exist.`);
          }
        },
      },
    );
  }

  #derivationContext(
    staged: RecordOverlay,
    operations: readonly ChangeOperation[],
  ): CommitDerivationContext {
    return {
      operations,
      committed: this.#records,
      record: (key) => staged.get(key),
      records: () => staged.values(),
      element: (id) => {
        const record = staged.get(recordKey('element', id));
        return record?.kind === 'element' ? record : undefined;
      },
      isKnown: (element) => this.#isKnownElement(element),
      updateElement: (id, patch) => this.#writer.updateElement(id, patch, staged),
      deleteElement: (id) => this.#writer.deleteElement(id, staged),
      deleteRecord: (key) => {
        staged.delete(key);
      },
    };
  }

  #commitDraft(draft: TransactionDraft<Definitions>, options: TransactionOptions): void {
    const changedKeys = draft.records.changedKeys();
    const before = draft.records.before;
    const draftBase: RecordCollectionView = {
      get: (key) => before.get(key),
      keys: () => before.keys(),
    };
    const staged = new RecordOverlay(this.#records);
    // Nothing committed since the draft captured its records: they are already normalized and
    // can be staged as they are. Otherwise the draft is rebased as field-level patches.
    const unchangedBase = [...changedKeys].every(
      (key) => before.get(key) === this.#records.get(key),
    );

    if (unchangedBase) {
      for (const key of changedKeys) {
        const value = draft.records.get(key);

        if (value !== undefined) {
          staged.set(key, value);
        } else if (this.#records.has(key)) {
          staged.delete(key);
        }
      }
    } else {
      const draftDiff = makeRecordDiff(draftBase, draft.records, changedKeys);

      for (const operation of draftDiff.operations) {
        if (operation.op === 'put') {
          const key = recordKey(operation.record.kind, operation.record.id);

          if (before.get(key) === undefined && staged.has(key)) {
            throw new DuplicateIdError(
              `${operation.record.kind} id "${operation.record.id}" was created by another transaction.`,
            );
          }
        }

        applyOperation(staged, operation, 'reject', this.#stageNormalizers);
      }
    }

    const origin = normalizeOrigin(options.origin, { kind: 'local-api' });
    const intended = makeRecordDiff(this.#records, staged, changedKeys);

    if (ENFORCED_ORIGINS.has(origin.kind)) {
      this.#permissionController.enforce(
        intended.operations,
        lookupFromMap(this.#records),
        lookupFromMap(staged),
      );
    }

    const derivedKeys = ENFORCED_ORIGINS.has(origin.kind)
      ? runCommitDerivations(this.#commitDerivations, {
          intended: intended.operations,
          changedKeys,
          diff: (keys) => makeRecordDiff(this.#records, staged, keys).operations,
          context: (operations) => this.#derivationContext(staged, operations),
        })
      : [];
    const allKeys = derivedKeys.length === 0 ? changedKeys : [...changedKeys, ...derivedKeys];
    validateRecordChanges(this.#records, staged, allKeys);
    const diff =
      derivedKeys.length === 0 ? intended : makeRecordDiff(this.#records, staged, allKeys);

    if (diff.operations.length === 0) {
      return;
    }

    const id = options.id ?? this.#nextId();

    if (this.#seenTransactions.has(id)) {
      throw new ValidationError(`Transaction id "${id}" has already been used.`);
    }

    const changeSet = createDerivedChangeSet(id, origin, diff.operations, options.previewId);

    if (ENFORCED_ORIGINS.has(origin.kind) && this.#commitHooks.size > 0) {
      this.#runCommitHooks(
        changeSet,
        {
          origin,
          actor: this.permissions.actor(),
          previous: lookupFromMap(this.#records),
          next: lookupFromMap(staged),
        },
        false,
      );
    }

    this.#commitStagedRecords(staged, changeSet, {
      ...(options.label === undefined ? {} : { label: options.label }),
      ...(options.history === undefined ? {} : { history: options.history }),
      ...(options.mergeKey === undefined ? {} : { mergeKey: options.mergeKey }),
    });
  }

  /** Drops text box fields that equal the local recomputation, so content edits need no resize. */
  #withoutDerivedText(
    operations: readonly ChangeOperation[],
    staged: RecordCollectionView,
  ): readonly ChangeOperation[] {
    return operations.map((operation) => {
      if (operation.op !== 'patch' || operation.kind !== 'element') {
        return operation;
      }

      const before = this.#records.get(recordKey('element', operation.id));
      const after = staged.get(recordKey('element', operation.id));

      if (before?.kind !== 'element' || after?.kind !== 'element' || !this.#isKnownElement(after)) {
        return operation;
      }

      const derived = this.#textController.derivedFields(before, after);

      if (derived.length === 0) {
        return operation;
      }

      const set = { ...operation.set };

      for (const field of derived) {
        delete set[field];
      }

      return { ...operation, set };
    });
  }

  #commitDeferredDraft(draft: TransactionDraft<Definitions>, options: TransactionOptions): void {
    if (this.#disposed) {
      this.#eventHub.report(new DisposedError(), 'deferred transaction');
      return;
    }

    try {
      this.#commitDraft(draft, options);
    } catch (error) {
      const normalizedError = toError(error);
      const id = options.id ?? this.#nextId();
      this.#publishRejected(id, normalizedError);
      this.#eventHub.report(normalizedError, 'deferred transaction');
    }
  }

  #runTransactionCallback<Result>(
    operation: (transaction: TransactionApi<Definitions>) => Result,
    transaction: TransactionApi<Definitions>,
  ): Result {
    const result = operation(transaction);

    if (isPromiseLike(result)) {
      throw new ValidationError('Transactions must complete synchronously.');
    }

    return result;
  }

  #commitMap(
    records: RecordMap,
    changeSet: ChangeSet,
    additionalEvents: readonly ReturnType<typeof createInternalEvent>[] = [],
    info: CommitInfo = {},
    previousRecords?: RecordMap,
  ): void {
    if (changeSet.ops.length === 0) {
      this.#records = records;
      this.#rememberTransaction(changeSet.id);

      if (additionalEvents.length > 0) {
        this.#eventHub.dispatchBatch(additionalEvents);
      }

      return;
    }

    const previous = previousRecords ?? this.#records;
    this.#records = records;
    this.#forgetReplacedUnknownElements(changeSet, previous);
    this.#scene.applyChanges(changeSet, previous, this.#records);
    this.#permissionController?.handleDocumentChange(changeSet);
    const runtimeIds = this.#runtimeStore.clearRemoved(this.#records);
    const layerIds = [
      ...new Set(
        changeSet.ops
          .filter(
            (operation) =>
              (operation.op === 'put' && operation.record.kind === 'layer') ||
              (operation.op !== 'put' && operation.kind === 'layer'),
          )
          .map((operation) =>
            asLayerId(operation.op === 'put' ? operation.record.id : operation.id),
          ),
      ),
    ];
    const groupIds = [
      ...new Set(
        changeSet.ops
          .filter(
            (operation) =>
              (operation.op === 'put' && operation.record.kind === 'group') ||
              (operation.op !== 'put' && operation.kind === 'group'),
          )
          .map((operation) =>
            asGroupId(operation.op === 'put' ? operation.record.id : operation.id),
          ),
      ),
    ];
    this.#revisionValue += 1;
    this.#rememberTransaction(changeSet.id);
    this.#changeLog.push({ revision: this.#revisionValue, changeSet });

    if (this.#changeLog.length > this.#maxChangeLogEntries) {
      const removed = this.#changeLog.splice(0, this.#changeLog.length - this.#maxChangeLogEntries);
      const lastRemoved = removed.at(-1);
      this.#oldestRetainedRevision = lastRemoved?.revision ?? this.#oldestRetainedRevision;
    }

    const event = deepFreeze({ changeSet, revision: this.#revisionValue });
    const transactionEvent = deepFreeze({ ...event, ...info });
    const elementEventListeners = new Set(
      (['element.create', 'element.update', 'element.delete'] as const).filter((name) =>
        this.#eventHub.hasListeners(name),
      ),
    );
    const events = [
      ...(elementEventListeners.size === 0
        ? []
        : makeElementEvents(
            changeSet,
            previous,
            this.#records,
            this.#revisionValue,
            elementEventListeners,
          )),
      ...(runtimeIds.length === 0
        ? []
        : [createInternalEvent('element.runtime', { ids: runtimeIds })]),
      ...(layerIds.length === 0
        ? []
        : [createInternalEvent('layer.change', { ids: layerIds, changeSet })]),
      ...(groupIds.length === 0
        ? []
        : [createInternalEvent('group.change', { ids: groupIds, changeSet })]),
      createInternalEvent('document.change', event),
      createInternalEvent('transaction.commit', transactionEvent),
      ...additionalEvents,
    ];

    this.#eventHub.dispatchBatch(events);
  }

  #commitStagedRecords(records: RecordOverlay, changeSet: ChangeSet, info: CommitInfo = {}): void {
    if (changeSet.ops.length === 0) {
      this.#commitMap(this.#records, changeSet, [], info);
      return;
    }

    const previous = new Map<string, DocumentRecord>();

    for (const operation of changeSet.ops) {
      const key =
        operation.op === 'put'
          ? recordKey(operation.record.kind, operation.record.id)
          : recordKey(operation.kind, operation.id);
      const before = this.#records.get(key);
      const after = records.get(key);

      if (before !== undefined) {
        previous.set(key, before);
      }

      if (after === undefined) {
        this.#records.delete(key);
      } else {
        this.#records.set(key, after);
      }
    }

    this.#commitMap(this.#records, changeSet, [], info, previous);
  }

  #applyChangeSet(input: unknown, options: ApplyChangesOptions): ApplyChangesResult {
    this.#assertActive();

    if (this.#activeDraft !== undefined) {
      throw new ValidationError('External changes cannot be applied inside a transaction.');
    }

    let changeSet: ChangeSet | undefined;

    try {
      changeSet = normalizeChangeSet(input);

      if (this.#seenTransactions.has(changeSet.id)) {
        return {
          status: 'duplicate',
          results: [],
          revision: this.#revisionValue,
        };
      }

      const origin = normalizeOrigin(options.origin, changeSet.origin);
      const staged = stageOperations(this.#records, changeSet, options, this.#stageNormalizers);
      const diff = makeRecordDiff(this.#records, staged.records, staged.changedKeys);

      const appliedChangeSet = createDerivedChangeSet(
        changeSet.id,
        origin,
        diff.operations,
        changeSet.previewId,
      );

      if (options.trust === 'checked' || ENFORCED_ORIGINS.has(origin.kind)) {
        const as = 'actor' in options ? { actor: options.actor } : undefined;
        const previous = lookupFromMap(this.#records);
        const next = lookupFromMap(staged.records);
        this.#permissionController.enforce(
          ENFORCED_ORIGINS.has(origin.kind)
            ? diff.operations
            : this.#withoutDerivedText(diff.operations, staged.records),
          previous,
          next,
          as,
        );
        this.#runCommitHooks(
          appliedChangeSet,
          {
            origin,
            actor: as === undefined ? this.permissions.actor() : as.actor,
            previous,
            next,
          },
          !ENFORCED_ORIGINS.has(origin.kind),
        );
      }

      if (
        staged.acceptedCount === 0 &&
        staged.results.some((result) => result.status === 'rejected')
      ) {
        const error = new ValidationError('No operations in the partial change set were applied.');
        this.#publishRejected(changeSet.id, error);
        return {
          status: 'rejected',
          results: staged.results,
          error,
          revision: this.#revisionValue,
        };
      }

      if (this.#eventHub.isDispatching) {
        this.#eventHub.afterDispatch(() => {
          const deferredResult = this.#applyChangeSet(appliedChangeSet, {
            ...options,
            origin,
          });

          if (deferredResult.status === 'rejected') {
            this.#eventHub.report(deferredResult.error, 'deferred change-set application');
          }
        });

        return {
          status: 'queued',
          id: changeSet.id,
          results: staged.results,
          revision: this.#revisionValue,
        };
      }

      this.#commitStagedRecords(staged.records, appliedChangeSet);

      return {
        status: 'applied',
        results: staged.results,
        revision: this.#revisionValue,
        changeSet: appliedChangeSet,
      };
    } catch (error) {
      const normalizedError = toError(error);
      const results = error instanceof OperationFailure ? error.results : [];
      const id = changeSet?.id ?? this.#nextId();
      this.#publishRejected(id, normalizedError);

      return {
        status: 'rejected',
        results,
        error: normalizedError,
        revision: this.#revisionValue,
      };
    }
  }

  #validateChangeSet(input: unknown, options: ApplyChangesOptions): ChangeSetValidationResult {
    this.#assertActive();

    try {
      const changeSet = normalizeChangeSet(input);
      normalizeOrigin(options.origin, changeSet.origin);

      if (this.#seenTransactions.has(changeSet.id)) {
        return { valid: true, results: [] };
      }

      const staged = stageOperations(this.#records, changeSet, options, this.#stageNormalizers);
      if (
        staged.acceptedCount === 0 &&
        staged.results.some((result) => result.status === 'rejected')
      ) {
        throw new ValidationError('No operations in the partial change set were applied.');
      }

      return { valid: true, results: staged.results };
    } catch (error) {
      return {
        valid: false,
        results: error instanceof OperationFailure ? error.results : [],
        error: toError(error),
      };
    }
  }

  #loadSnapshot(snapshotInput: unknown, options: LoadOptions = {}): void {
    this.#assertActive();

    if (this.#activeDraft !== undefined) {
      throw new ValidationError('A document cannot be loaded from inside a transaction.');
    }

    const snapshot = normalizeSnapshot(snapshotInput, this.#definitions);
    const origin = normalizeOrigin(options.origin, { kind: 'load' });

    const load = (): void => {
      if (this.#disposed) {
        this.#eventHub.report(new DisposedError(), 'deferred document load');
        return;
      }

      const next = validateRecordCollection(snapshot.records);
      const diff = makeRecordDiff(this.#records, next);
      const changeSet = createDerivedChangeSet(this.#nextId(), origin, diff.operations);
      const runtimeIds = this.#runtimeStore.clear();
      this.#unresolvedUnknown.clear();
      this.#scene.rebuild(next);
      this.#documentId = snapshot.id;
      this.#metadata = this.#metadataFromSnapshot(snapshot);
      this.#commitMap(next, changeSet, [
        ...(runtimeIds.length === 0
          ? []
          : [createInternalEvent('element.runtime', { ids: runtimeIds })]),
        createInternalEvent('document.load', {
          snapshot,
          ...(options.keepHistory === true ? { keepHistory: true } : {}),
        }),
      ]);
      this.#changeLog.length = 0;
      this.#oldestRetainedRevision = this.#revisionValue;
    };

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(load);
    } else {
      load();
    }
  }

  #registerType(definition: ElementDefinition, options: { readonly replace?: boolean }): void {
    this.#assertActive();

    if (this.#activeDraft !== undefined) {
      throw new ValidationError('Element types cannot be registered inside a transaction.');
    }

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.#registerType(definition, options));
      return;
    }

    this.#registerDefinition(definition, options.replace ?? false);
    const replacements = new Map<string, DocumentRecord>();

    for (const record of this.#records.values()) {
      if (record.kind !== 'element' || record.type !== definition.type) {
        continue;
      }

      const key = recordKey('element', record.id);

      try {
        const normalized = normalizeRecord(record, this.#definitions);
        replacements.set(key, normalized);
        this.#unresolvedUnknown.delete(key);
      } catch (error) {
        this.#unresolvedUnknown.add(key);
        this.#eventHub.report(toError(error), `element type revival "${definition.type}"`);
      }
    }

    if (replacements.size === 0) {
      this.#scene.refreshType(definition.type, this.#records);
      this.#publishTypeChange(definition.type, 'register');
      return;
    }

    const next = new Map(this.#records);

    for (const [key, record] of replacements) {
      next.set(key, record);
    }

    const diff = makeRecordDiff(this.#records, next);
    const changeSet = createChangeSet(this.#nextId(), { kind: 'migration' }, diff.operations);
    this.#commitMap(validateRecordCollection(next.values()), changeSet);
    this.#scene.refreshType(definition.type, this.#records);
    this.#publishTypeChange(definition.type, 'register');
  }

  #unregisterType(type: string): boolean {
    this.#assertActive();

    if (this.#activeDraft !== undefined) {
      throw new ValidationError('Element types cannot be unregistered inside a transaction.');
    }

    if (this.#eventHub.isDispatching) {
      const exists = this.#definitions.has(type);
      this.#eventHub.afterDispatch(() => this.#unregisterType(type));
      return exists;
    }

    const removed = this.#definitions.delete(type);

    if (removed) {
      for (const record of this.#records.values()) {
        if (record.kind === 'element' && record.type === type) {
          this.#unresolvedUnknown.add(recordKey('element', record.id));
        }
      }

      this.#scene.refreshType(type, this.#records);
      this.#publishTypeChange(type, 'unregister');
    }

    return removed;
  }

  #registerDefinition(definition: ElementDefinition, replace: boolean): void {
    if (
      !Number.isInteger(definition.version) ||
      definition.version < 1 ||
      definition.type.length === 0
    ) {
      throw new ValidationError('Element definition has an invalid type or version.');
    }

    if (definition.type.startsWith('core.') && !this.#coreTypes.has(definition.type)) {
      throw new ValidationError(`The "core." element namespace is reserved.`);
    }

    if (!definition.type.startsWith('core.') && !CUSTOM_TYPE_PATTERN.test(definition.type)) {
      throw new ValidationError(
        `Custom element type "${definition.type}" must use a namespaced identifier.`,
      );
    }

    if (this.#definitions.has(definition.type) && !replace) {
      throw new ValidationError(`Element type "${definition.type}" is already registered.`);
    }

    this.#definitions.set(definition.type, definition);
    this.#stylesController?.invalidate();
  }

  #forgetReplacedUnknownElements(changeSet: ChangeSet, previous: RecordCollectionView): void {
    if (this.#unresolvedUnknown.size === 0) {
      return;
    }

    for (const operation of changeSet.ops) {
      const kind = operation.op === 'put' ? operation.record.kind : operation.kind;

      if (kind !== 'element') {
        continue;
      }

      const key = recordKey('element', operation.op === 'put' ? operation.record.id : operation.id);

      if (!this.#records.has(key) || previous.get(key) === undefined) {
        this.#unresolvedUnknown.delete(key);
      }
    }
  }

  #resolveCapabilities(id: ElementId): ElementCapabilities {
    const record = this.#records.get(recordKey('element', id));

    if (record?.kind !== 'element') {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    const definition = this.#definitions.get(record.type);

    if (!this.#isKnownElement(record) || definition === undefined) {
      return UNKNOWN_ELEMENT_CAPABILITIES;
    }

    const base = this.#definitionCapabilities(record, definition);
    return record.aspectLocked === true && base.resize === 'free'
      ? Object.freeze({ ...base, resize: 'uniform' })
      : base;
  }

  #definitionCapabilities(
    record: ElementRecord,
    definition: ElementDefinition,
  ): ElementCapabilities {
    if (definition.capabilities === undefined) {
      return DEFAULT_CAPABILITIES;
    }

    try {
      const custom = definition.capabilities(record);
      const resize = custom.resize;
      return Object.freeze({
        select: custom.select ?? DEFAULT_CAPABILITIES.select,
        move: custom.move ?? DEFAULT_CAPABILITIES.move,
        resize:
          resize === 'free' || resize === 'uniform' || resize === 'none'
            ? resize
            : DEFAULT_CAPABILITIES.resize,
        rotate: custom.rotate ?? DEFAULT_CAPABILITIES.rotate,
        flip: custom.flip ?? DEFAULT_CAPABILITIES.flip,
        duplicate: custom.duplicate ?? DEFAULT_CAPABILITIES.duplicate,
        delete: custom.delete ?? DEFAULT_CAPABILITIES.delete,
        bindable: custom.bindable ?? DEFAULT_CAPABILITIES.bindable,
      });
    } catch (error) {
      this.#eventHub.report(error, `capabilities:${record.type}`);
      return DEFAULT_CAPABILITIES;
    }
  }

  #isKnownElement(record: ElementRecord): boolean {
    const definition = this.#definitions.get(record.type);

    return (
      definition !== undefined &&
      record.typeVersion <= definition.version &&
      !this.#unresolvedUnknown.has(recordKey('element', record.id))
    );
  }

  #serializeSnapshot(policy?: 'error' | 'omit' | 'keep'): DocumentSnapshot {
    const snapshot = this.#createSnapshot();
    const mode = policy ?? this.assets.settings().pendingAssets;
    const pending = new Set<string>(this.#assetController.pendingIds());

    if (pending.size === 0 || mode === 'keep') {
      return snapshot;
    }

    if (mode === 'error') {
      throw new PendingAssetsError([...pending]);
    }

    const records = snapshot.records.filter((record) => {
      if (record.kind === 'asset') {
        return !pending.has(record.id);
      }

      return (
        record.kind !== 'element' ||
        !this.#assetController.assetsOf(record).some((id) => pending.has(id))
      );
    });
    return Object.freeze({ ...snapshot, records: Object.freeze(records) });
  }

  #createSnapshot(): DocumentSnapshot {
    this.#assertActive();

    const snapshot: {
      format: typeof DOCUMENT_FORMAT;
      formatVersion: typeof DOCUMENT_FORMAT_VERSION;
      id: ReturnType<typeof asDocumentId>;
      meta?: JsonObject;
      records: readonly DocumentRecord[];
      types?: Readonly<Record<string, number>>;
    } = {
      format: DOCUMENT_FORMAT,
      formatVersion: DOCUMENT_FORMAT_VERSION,
      id: this.#documentId,
      records: sortRecords([...this.#records.values()]),
    };

    if (this.#metadata.meta !== undefined) {
      snapshot.meta = this.#metadata.meta;
    }

    if (this.#metadata.types !== undefined) {
      snapshot.types = this.#metadata.types;
    }

    return deepFreeze(snapshot);
  }

  #metadataFromSnapshot(snapshot: DocumentSnapshot): DocumentMetadata {
    const metadata: {
      meta?: JsonObject;
      types?: Readonly<Record<string, number>>;
    } = {};

    if (snapshot.meta !== undefined) {
      metadata.meta = snapshot.meta;
    }

    if (snapshot.types !== undefined) {
      metadata.types = snapshot.types;
    }

    return deepFreeze(metadata);
  }

  #changesSince(revision: number): readonly ChangeSet[] {
    this.#assertActive();

    if (!Number.isInteger(revision) || revision < 0 || revision > this.#revisionValue) {
      throw new ValidationError(`Invalid document revision "${revision}".`);
    }

    if (revision < this.#oldestRetainedRevision) {
      throw new RevisionUnavailableError(
        `Changes before revision ${this.#oldestRetainedRevision} are no longer retained.`,
      );
    }

    return this.#changeLog
      .filter((entry) => entry.revision > revision)
      .map((entry) => entry.changeSet);
  }

  #normalizeRecord(record: unknown): DocumentRecord {
    return normalizeRecord(record, this.#definitions);
  }

  /** Font ids of the document's text and labels (without the implicit `core.sans`). */
  #usedFonts(): Set<string> {
    const fonts = new Set<string>();

    for (const record of this.#records.values()) {
      const family = fontOfRecord(record);

      if (family !== undefined) {
        fonts.add(family);
      }
    }

    return fonts;
  }

  #nextId(): string {
    return asElementId(this.#idGenerator());
  }

  #rememberTransaction(id: string): void {
    this.#seenTransactions.add(id);

    while (this.#seenTransactions.size > this.#maxChangeLogEntries * 2) {
      const oldest = this.#seenTransactions.values().next().value as string | undefined;

      if (oldest === undefined) {
        break;
      }

      this.#seenTransactions.delete(oldest);
    }
  }

  #publishRejected(id: string, error: Error): void {
    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.#publishRejected(id, error));
      return;
    }

    this.#eventHub.dispatchBatch([createInternalEvent('transaction.rejected', { id, error })]);
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new DisposedError();
    }
  }
}

function sortRecords<RecordType extends DocumentRecord>(
  records: readonly RecordType[],
): RecordType[] {
  return [...records].sort(compareRecords);
}

export function createEditor<const Definitions extends readonly ElementDefinition[] = readonly []>(
  options: CreateEditorOptions<Definitions> = {},
): Editor<Definitions> {
  const editor = new EditorInstance(options);

  for (const plugin of options.plugins ?? []) {
    editor.plugins.install(plugin);
  }

  return editor;
}

export { CHANGE_SET_FORMAT, CHANGE_SET_FORMAT_VERSION };
