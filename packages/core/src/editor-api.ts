/** The public editor contracts; `editor.ts` implements them. Types only. */
import type { AssetsApi } from './assets/assets.js';
import type { BindingsApi } from './bindings/bindings.js';
import type { ClipboardApi } from './clipboard/clipboard.js';
import type { CommandDefinition, CommandsApi } from './commands/commands.js';
import type {
  ElementCreateEvent,
  ElementDeleteEvent,
  ElementUpdateEvent,
  EventApi,
  LayerChangeEvent,
} from './events.js';
import type { FontsApi } from './fonts/fonts.js';
import type { FramesApi } from './frames/frames.js';
import type { BoundsKind, Box, Point } from './geometry/types.js';
import type { GridApi } from './grid/grid.js';
import type { GroupsApi } from './groups/groups.js';
import type { HistoryApi } from './history/history.js';
import type { ImagesApi } from './image/images.js';
import type { InputApi, Platform } from './input/types.js';
import type { InteractionsApi } from './interactions/interactions.js';
import type { IoApi } from './io/io.js';
import type { LaserApi } from './laser/laser.js';
import type { LayerApi } from './layers/layers.js';
import type { LinearApi } from './linear/linear.js';
import type { LinksApi } from './links/links.js';
import type { MaskDefinition } from './masks/masks.js';
import type { builtinElements } from './model/builtins.js';
import type {
  ElementCapabilities,
  ElementDefinition,
  ElementDescription,
} from './model/elements.js';
import type { FreedrawProps } from './model/freedraw.js';
import type { ElementId, IdGenerator, LayerId } from './model/ids.js';
import type { ArrowProps, LineProps } from './model/linear.js';
import type {
  TransactionAssetsApi,
  TransactionGroupsApi,
  TransactionLayersApi,
  TransactionSettingsApi,
} from './model/record-inputs.js';
import type { StandardSchemaInput } from './model/schema.js';
import type { ElementStyleDefaults } from './model/style.js';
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
import type { ModesApi } from './modes/modes.js';
import type { OrderApi } from './order/ordering.js';
import type { OverlaysApi } from './overlays/overlays.js';
import type { PermissionsApi, RecordLookup } from './permissions/permissions.js';
import type { EditorPlugin, PluginsApi } from './plugins/plugins.js';
import type { PresenceApi } from './presence/presence.js';
import type { RuntimeInvalidation } from './runtime/element-runtime.js';
import type { LayerTreeNode } from './scene/order.js';
import type { ElementGeometryResult, HitTestOptions, IntersectingOptions } from './scene/scene.js';
import type { SelectionApi } from './selection/selection.js';
import type { SnappingApi } from './snapping/snapping.js';
import type { StylesApi } from './styles/styles.js';
import type { ProjectionOptions } from './sync/projection.js';
import type { TextApi } from './text/text.js';
import type { ToolDefinition, ToolsApi } from './tools/tools.js';
import type { TransformApi } from './transform/transform.js';
import { type ChangeOrigin, type ChangeSet } from './tx/change-set.js';
import type { FrameScheduler, ViewportApi } from './viewport/types.js';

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
  /**
   * @deprecated Has no effect: `query` is a raw data API and always includes elements hidden by
   * `core.view` (ADR 0004). Use `inRenderOrder` for permission-filtered results.
   */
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
  /** Fields merged into new elements' `data` (e.g. the creator's id); `undefined` stops it. */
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

/** How history records a commit; `amend` folds its patches into the entries that created the records. */
export type HistoryMode = 'record' | 'skip' | 'merge' | 'amend';

export interface TransactionOptions {
  readonly origin?: ChangeOrigin;
  readonly id?: string;
  readonly label?: string;
  readonly history?: HistoryMode;
  readonly mergeKey?: string;
  readonly previewId?: string;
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
  /** With `trust: 'checked'`, checks permissions as this actor; pass `undefined` for anonymous. */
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
  /** What `actor` may see of the just-committed change set; call it before the next commit. */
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
  /** Also run for checked remote changes; never for `load` or authoritative remote changes. */
  readonly trusted?: boolean;
}

export interface TransactionsApi {
  /** Registers a veto that runs after permission checks and before the change applies. */
  onBeforeCommit(hook: CommitHook, options?: CommitHookOptions): () => void;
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
