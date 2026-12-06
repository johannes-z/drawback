import { AssetController, type AssetsApi } from './assets/assets.js';
import { type BindingsApi, BindingsController } from './bindings/bindings.js';
import { bindingDerivation } from './bindings/derivation.js';
import { type ClipboardApi, ClipboardController } from './clipboard/clipboard.js';
import { bindDefaultShortcuts, registerBuiltinCommands } from './commands/builtin.js';
import { CommandRegistry, type CommandsApi } from './commands/commands.js';
import type { EditingHost } from './editing-host.js';
import type {
  AnyEditor,
  CreateEditorOptions,
  DocumentApi,
  Editor,
  ElementApi,
  LayerReadApi,
  SyncApi,
  TransactionApi,
  TransactionOptions,
  TransactionsApi,
} from './editor-api.js';
import { createElementApi } from './elements/elements.js';
import { NotFoundError } from './errors.js';
import {
  type EditorEventMap,
  type EditorEventName,
  type EventApi,
  EventHub,
  createInternalEvent,
} from './events.js';
import { FontController, type FontsApi, usedFonts } from './fonts/fonts.js';
import { frameDerivation } from './frames/derivation.js';
import { type FramesApi, FramesController } from './frames/frames.js';
import { type GridApi, GridController } from './grid/grid.js';
import { emptyGroupDerivation } from './groups/cleanup.js';
import { GroupController, type GroupsApi } from './groups/groups.js';
import { type HistoryApi, HistoryController } from './history/history.js';
import { imageDerivation } from './image/derivation.js';
import { type ImagesApi, ImagesController } from './image/images.js';
import { Keymap } from './input/keymap.js';
import { detectPlatform } from './input/platform.js';
import { InputController } from './input/router.js';
import type { InputApi } from './input/types.js';
import { InteractionController, type InteractionsApi } from './interactions/interactions.js';
import { type IoApi, IoController } from './io/io.js';
import { type LaserApi, LaserController } from './laser/laser.js';
import { type LayerApi, LayerController } from './layers/layers.js';
import { type LinearApi, LinearController } from './linear/linear.js';
import { LinkController, type LinksApi } from './links/links.js';
import { MaskRegistry } from './masks/masks.js';
import { builtinElements } from './model/builtins.js';
import type { ElementDefinition } from './model/elements.js';
import { type ElementId, asElementId, createRandomId } from './model/ids.js';
import { IMAGE_TYPE, createImageElement } from './model/image.js';
import { normalizeRecord, normalizeSnapshot } from './model/records.js';
import { TypeRegistry } from './model/type-registry.js';
import type { ElementRecord } from './model/types.js';
import { ModeController, type ModesApi } from './modes/modes.js';
import { type OrderApi, OrderController } from './order/ordering.js';
import { OverlayController, type OverlaysApi } from './overlays/overlays.js';
import { PermissionController, type PermissionsApi } from './permissions/permissions.js';
import { PluginController, type PluginsApi } from './plugins/plugins.js';
import { type PresenceApi, PresenceController } from './presence/presence.js';
import { ElementRuntimeStore } from './runtime/element-runtime.js';
import { SceneIndex } from './scene/scene.js';
import { type SelectionApi, SelectionController } from './selection/selection.js';
import { type SnappingApi, SnappingController } from './snapping/snapping.js';
import { type StylesApi, StylesController } from './styles/styles.js';
import { projectPreview, type ProjectionHost } from './sync/projection.js';
import { textDerivation } from './text/derivation.js';
import { type TextApi, TextController } from './text/text.js';
import { builtinTools } from './tools/builtin.js';
import { ToolController, type ToolsApi } from './tools/tools.js';
import { type TransformApi, TransformController } from './transform/transform.js';
import type { CommitDerivation } from './tx/derivation.js';
import { DocumentSteps } from './tx/document-steps.js';
import { DocumentStore } from './tx/document-store.js';
import { createDocumentApi, createProjectionHost, createSyncApi } from './tx/document.js';
import { RecordWriter } from './tx/record-writer.js';
import { TransactionController } from './tx/transactions.js';
import type { ViewportApi } from './viewport/types.js';
import { ViewportController, createDefaultFrameScheduler } from './viewport/viewport.js';

export type * from './editor-api.js';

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
  readonly #assetController: AssetController;
  readonly #imagesController: ImagesController;
  readonly #fontController: FontController;
  readonly #textController: TextController;
  readonly #stylesController: StylesController;
  readonly #bindingsController: BindingsController;
  readonly #framesController: FramesController;
  readonly #groupController: GroupController;
  readonly #pluginController: PluginController;
  /** Steps run on every local commit, in order (see `tx/derivation.ts`). */
  readonly #commitDerivations: readonly CommitDerivation[];
  readonly #linearController: LinearController;
  readonly #runtimeStore = new ElementRuntimeStore();
  readonly #types: TypeRegistry;
  readonly #store: DocumentStore;
  readonly #transactionController: TransactionController<Definitions>;
  readonly #scene: SceneIndex;
  readonly #viewportController: ViewportController;
  readonly #interactionController: InteractionController;
  readonly #selectionController: SelectionController;
  readonly #historyController: HistoryController;
  readonly #inputController: InputController;
  #pendingSelection: readonly ElementId[] | undefined;
  readonly #permissionController: PermissionController;
  readonly #layerController: LayerController;
  readonly #overlayController: OverlayController;
  readonly #presenceController: PresenceController;

  constructor(options: CreateEditorOptions<Definitions>) {
    this.events = this.#eventHub;
    const idGenerator = options.idGenerator ?? createRandomId;
    const maskRegistry = new MaskRegistry(options.masks ?? [], (error, context) =>
      this.#eventHub.report(error, context),
    );

    this.#types = new TypeRegistry(
      builtinElements.map((definition) =>
        definition.type === IMAGE_TYPE ? createImageElement(maskRegistry) : definition,
      ),
      options.elements ?? [],
      (error, context) => this.#eventHub.report(error, context),
    );
    const nextId = (): string => asElementId(idGenerator());
    this.#store = new DocumentStore(options.document, options.maxChangeLogEntries, {
      types: this.#types,
      events: this.#eventHub,
      runtime: this.#runtimeStore,
      nextId,
      onChange: (changeSet, previous, records) => {
        this.#scene.applyChanges(changeSet, previous, records);
        this.#permissionController.handleDocumentChange(changeSet);
      },
      onLoad: (records) => {
        this.#permissionController.clearCache();
        this.#scene.rebuild(records);
        this.#scene.invalidate();
      },
    });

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
      // Servers have no user whose keyboard matters.
      platform:
        options.platform ?? (Reflect.has(globalThis, 'document') ? detectPlatform() : 'other'),
      emit: (name, value) => this.#emitEvent(name, value),
      nextId,
      report: (error, context) => this.#eventHub.report(error, context),
    };
    this.#stylesController = new StylesController(
      host,
      {
        definitionOf: (type) => this.#types.definitions.get(type),
        onDefaultsChange: () => this.#scene.rebuild(this.#store.records),
      },
      options.styleDefaults,
    );
    this.styles = this.#stylesController.api;
    const writer = new RecordWriter({
      types: this.#types,
      nextId,
      materializeStyle: (type, style) => this.#stylesController.materialize(type, style),
      creationLayer: () => this.#layerController.creationLayer(),
    });
    this.#fontController = new FontController(host, () => usedFonts(this.#store.records.values()));
    this.fonts = this.#fontController.api;
    this.#textController = new TextController(host, {
      definitionOf: (type) => this.#types.definitions.get(type),
      styleChain: (type) => this.#stylesController.chain(type),
      fonts: this.fonts,
      onLayoutChange: () => this.#scene.rebuild(this.#store.records),
    });
    this.text = this.#textController.api;
    this.#assetController = new AssetController(host, {
      definitionOf: (type) => this.#types.definitions.get(type),
      records: () => this.#store.records.values(),
    });
    this.assets = this.#assetController.api;
    this.#scene = new SceneIndex(
      {
        getDefinition: (element) => this.#types.definitionFor(element),
        getZoom: () => this.#viewportController.api.get().zoom,
        reportError: (error, context) => this.#eventHub.report(error, context),
        getStyleDefaults: (element) => this.#stylesController.chain(element.type),
        getLabelBox: (element) =>
          this.#types.isKnown(element) ? this.#textController.labelBox(element) : undefined,
      },
      this.#store.records,
    );
    this.viewport = this.#viewportController.api;
    this.links = new LinkController(host).api;

    let modeController: ModeController | undefined;
    this.#permissionController = new PermissionController(
      host,
      () => modeController?.restrictionSet() ?? this.#permissionController.api.set([]),
    );
    this.permissions = this.#permissionController.api;
    const transactions = new TransactionController<Definitions>({
      store: this.#store,
      types: this.#types,
      events: this.#eventHub,
      writer,
      permissions: this.#permissionController,
      text: this.#textController,
      derivations: () => this.#commitDerivations,
      nextId,
    });
    this.#transactionController = transactions;
    this.transactions = transactions.api;
    this.elements = createElementApi({
      store: this.#store,
      types: this.#types,
      scene: this.#scene,
      events: this.#eventHub,
      runtime: this.#runtimeStore,
      writer,
      transactions,
      onTypeRegistered: () => this.#stylesController.invalidate(),
    });
    const projectionHost = (): ProjectionHost =>
      createProjectionHost(this.#store, this.#permissionController, this.#assetController);
    this.document = createDocumentApi({
      store: this.#store,
      types: this.#types,
      events: this.#eventHub,
      transactions,
      assets: this.#assetController,
      projectionHost,
    });
    this.sync = createSyncApi(this.#store, transactions, projectionHost);
    this.#layerController = new LayerController(host, this.#createLayerApi());
    this.layers = this.#layerController.api;
    this.#groupController = new GroupController(host, {
      compare: (left, right) => this.#scene.layers.compareElements(left, right),
    });
    this.#groupController.rebuild(this.#store.records.values());
    this.groups = this.#groupController.api;
    this.order = new OrderController(host).api;
    this.#scene.setViewFilter((element) => this.#permissionController.viewable(element));
    this.#interactionController = new InteractionController(host);
    this.interactions = {
      ...this.#interactionController.api,
      project: (preview, actor, options) =>
        projectPreview(projectionHost(), preview, actor, options),
    };
    this.#bindingsController = new BindingsController(host, (element) =>
      this.#types.definitionFor(element),
    );
    this.bindings = this.#bindingsController.api;
    this.#bindingsController.rebuild(this.#store.records.values());
    this.#framesController = new FramesController(host);
    this.frames = this.#framesController.api;
    this.#framesController.rebuild(this.#store.records.values());
    this.#interactionController.setMaterializer((type, style) =>
      this.#stylesController.materialize(type, style),
    );
    this.#interactionController.setNormalizer((base, record) =>
      this.#types.isKnown(record) ? this.#textController.normalize(base, record) : undefined,
    );
    this.#interactionController.setDeriver((previews) => {
      // Frame children move first, so connectors bound to them follow too.
      const frameDerived = this.#framesController.derivePreviews(previews);

      if (frameDerived.size === 0) {
        return this.#bindingsController.derivePreviews(previews);
      }

      const combined = new Map(previews);

      for (const [id, patch] of frameDerived) {
        const record = this.#store.element(id);

        if (record !== undefined) {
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
      definitionOf: (type) => this.#types.definitions.get(type),
      revision: () => this.#store.revision,
    }).api;
    this.clipboard = new ClipboardController(host, {
      definitionOf: (type) => this.#types.definitions.get(type),
      normalize: (record) => normalizeRecord(record, this.#types.definitions),
    }).api;
    this.io = new IoController(host, {
      definitionOf: (type) => this.#types.definitions.get(type),
      migrateSnapshot: (snapshot) => normalizeSnapshot(snapshot, this.#types.definitions),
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
    const toolController = new ToolController(
      host,
      keymapProxy.api,
      () => {
        this.interactions.cancel();
      },
      () => inputController?.refreshCursor(),
    );
    this.tools = toolController.api;
    inputController = new InputController(
      host,
      toolController,
      this.selection,
      this.interactions,
      this.commands,
      keymapProxy,
    );
    this.#inputController = inputController;
    this.input = inputController.api;
    this.#linearController = new LinearController(host);
    this.linear = this.#linearController.api;
    this.#imagesController = new ImagesController(host, this.#assetController, maskRegistry, () =>
      this.#scene.rebuild(this.#store.records),
    );
    // Order: image size, text box, frame children, then connectors follow; empty groups last.
    this.#commitDerivations = [
      imageDerivation(this.#imagesController),
      textDerivation(this.#textController),
      frameDerivation(this.#framesController),
      bindingDerivation(this.#bindingsController),
      emptyGroupDerivation,
    ];
    this.images = this.#imagesController.api;
    this.#selectionController.setHandleOverride(
      (records, boxHandles) =>
        this.#imagesController.handles(records) ??
        this.#linearController.handles(records, boxHandles),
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

    const documentSteps = this.#createDocumentSteps();
    this.#eventHub.on('document.change', (event) => documentSteps.change(event.changeSet));
    this.#eventHub.on('document.load', (event) => documentSteps.load(event));
    this.#eventHub.on('font.status', () => {
      this.#textController.invalidate();
      this.#scene.rebuild(this.#store.records);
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
    options?: TransactionOptions,
  ): Result {
    return this.#transactionController.transact(operation, options);
  }

  dispose(): void {
    if (this.#store.disposed) {
      return;
    }

    this.#transactionController.assertIdle(
      'The editor cannot be disposed from inside a transaction.',
    );

    if (this.#eventHub.isDispatching) {
      this.#eventHub.afterDispatch(() => this.dispose());
      return;
    }

    // Plugin cleanups may still use the editor.
    this.#pluginController.dispose();
    this.#store.dispose();
    this.#types.dispose();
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

  /** Internal reactions to document changes and loads, in order (see `tx/document-steps.ts`). */
  #createDocumentSteps(): DocumentSteps {
    return new DocumentSteps(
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
          {
            id: 'bindings',
            run: () => this.#bindingsController.rebuild(this.#store.records.values()),
          },
          { id: 'frames', run: () => this.#framesController.rebuild(this.#store.records.values()) },
          { id: 'groups', run: () => this.#groupController.rebuild(this.#store.records.values()) },
          { id: 'linear', run: () => this.linear.exit() },
          {
            id: 'permissions',
            run: () => {
              this.#permissionController.clearCache();
              this.#scene.invalidate();
            },
          },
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
  }

  #createLayerApi(): LayerReadApi {
    return {
      get: (id) => {
        this.#store.assertActive();
        return this.#scene.layers.get(id);
      },
      list: () => {
        this.#store.assertActive();
        return this.#scene.layers.list();
      },
      tree: () => {
        this.#store.assertActive();
        return this.#scene.layers.tree();
      },
      effective: (id) => {
        this.#store.assertActive();

        if (this.#scene.layers.get(id) === undefined) {
          throw new NotFoundError(`Layer "${id}" does not exist.`);
        }

        return this.#scene.layers.effective(id);
      },
      subscribe: (listener) => this.#eventHub.on('layer.change', listener),
    };
  }

  #emitEvent<EventName extends EditorEventName>(
    name: EventName,
    value: EditorEventMap[EventName],
  ): void {
    if (this.#store.disposed) {
      return;
    }

    this.#eventHub.afterDispatch(() =>
      this.#eventHub.dispatchBatch([createInternalEvent(name, value)]),
    );
  }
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
