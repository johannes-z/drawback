import { toError } from './errors.js';
import type { LinkOpenEvent } from './links/links.js';
import type { IoExportEvent, IoImportEvent } from './io/io.js';
import type {
  ClipboardCopyEvent,
  ClipboardFallbackEvent,
  ClipboardPasteEvent,
} from './clipboard/clipboard.js';
import type { GridChangeEvent } from './grid/grid.js';
import type { SnappingChangeEvent } from './snapping/snapping.js';
import type { AssetStateEvent, AssetUnreferencedEvent, AssetUploadEvent } from './assets/assets.js';
import type { ImageCropEvent } from './image/images.js';
import type { TextEditingEvent } from './text/text.js';
import type { FrameEditingEvent } from './frames/frames.js';
import type { PluginChangeEvent } from './plugins/plugins.js';
import type { FontStatusEvent } from './fonts/fonts.js';
import type { ChangeSet } from './tx/change-set.js';
import type { DocumentSnapshot, ElementRecord } from './model/types.js';
import type { ElementId, LayerId } from './model/ids.js';
import type { ViewportChangeEvent } from './viewport/types.js';
import type { SelectionChangeEvent } from './selection/selection.js';
import type {
  InteractionCommitEvent,
  InteractionEvent,
  InteractionPreviewEvent,
} from './interactions/interactions.js';
import type { CursorChangeEvent, PointerMoveEvent } from './input/types.js';
import type { ToolChangeEvent } from './tools/tools.js';
import type { HistoryChangeEvent, HistoryConflictEvent } from './history/history.js';
import type { PermissionsChangeEvent } from './permissions/permissions.js';
import type { ModeChangeEvent } from './modes/modes.js';
import type { GroupId } from './model/ids.js';
import type { InteractionConflictEvent } from './interactions/interactions.js';
import type { RemotePreviewEvent } from './interactions/remote.js';
import type { OverlayChangeEvent } from './overlays/overlays.js';
import type { PresenceChangeEvent } from './presence/presence.js';
import type { LaserChangeEvent } from './laser/laser.js';
import type { StyleDefaultsChangeEvent } from './styles/styles.js';
import type { BindingChangeEvent } from './bindings/bindings.js';
import type { LinearEditEvent } from './linear/linear.js';

export interface DocumentChangeEvent {
  readonly changeSet: ChangeSet;
  readonly revision: number;
}

export interface TransactionCommitEvent extends DocumentChangeEvent {
  readonly label?: string;
  readonly history?: 'record' | 'skip' | 'merge' | 'amend';
  readonly mergeKey?: string;
}

export interface ElementCreateEvent {
  readonly element: ElementRecord;
  readonly changeSet: ChangeSet;
  readonly revision: number;
}

export interface ElementUpdateEvent {
  readonly element: ElementRecord;
  readonly previous: ElementRecord;
  readonly changeSet: ChangeSet;
  readonly revision: number;
}

export interface ElementDeleteEvent {
  readonly element: ElementRecord;
  readonly changeSet: ChangeSet;
  readonly revision: number;
}

export interface TransactionRejectedEvent {
  readonly id: string;
  readonly error: Error;
}

export interface DocumentLoadEvent {
  readonly snapshot: DocumentSnapshot;
  readonly keepHistory?: boolean;
}

export interface RuntimeChangeEvent {
  readonly ids: readonly ElementId[];
}

export interface ElementTypeChangeEvent {
  readonly type: string;
  readonly change: 'register' | 'unregister';
  readonly ids: readonly ElementId[];
}

export interface LayerActiveEvent {
  readonly layerId: LayerId;
  readonly previous: LayerId | undefined;
}

export interface GroupChangeEvent {
  readonly ids: readonly GroupId[];
  readonly changeSet: ChangeSet;
}

export interface LayerChangeEvent {
  readonly ids: readonly LayerId[];
  readonly changeSet: ChangeSet;
}

export interface EditorErrorEvent {
  readonly error: Error;
  readonly context: string;
}

export interface CommandChangeEvent {
  /** The command, for `register` and `unregister`. */
  readonly id?: string;
  readonly reason: 'register' | 'unregister' | 'keymap';
}

export interface EditorEventMap {
  'element.create': ElementCreateEvent;
  'element.update': ElementUpdateEvent;
  'element.delete': ElementDeleteEvent;
  'document.change': DocumentChangeEvent;
  'document.load': DocumentLoadEvent;
  'viewport.change': ViewportChangeEvent;
  'element.runtime': RuntimeChangeEvent;
  'element.type': ElementTypeChangeEvent;
  'layer.change': LayerChangeEvent;
  'selection.change': SelectionChangeEvent;
  'permissions.change': PermissionsChangeEvent;
  'interaction.conflict': InteractionConflictEvent;
  'interaction.remote': RemotePreviewEvent;
  'overlay.change': OverlayChangeEvent;
  'presence.change': PresenceChangeEvent;
  'laser.change': LaserChangeEvent;
  'text.editing': TextEditingEvent;
  /** A command was registered or unregistered, or key bindings changed. */
  'command.change': CommandChangeEvent;
  /** A plugin was installed or uninstalled (`editor.plugins`). */
  'plugin.change': PluginChangeEvent;
  'frame.editing': FrameEditingEvent;
  'font.status': FontStatusEvent;
  'asset.state': AssetStateEvent;
  'asset.unreferenced': AssetUnreferencedEvent;
  'asset.upload': AssetUploadEvent;
  'image.crop': ImageCropEvent;
  'grid.change': GridChangeEvent;
  'clipboard.copy': ClipboardCopyEvent;
  'clipboard.paste': ClipboardPasteEvent;
  'clipboard.fallback': ClipboardFallbackEvent;
  'io.import': IoImportEvent;
  'io.export': IoExportEvent;
  'snapping.change': SnappingChangeEvent;
  'style.defaults.change': StyleDefaultsChangeEvent;
  'binding.change': BindingChangeEvent;
  'linear.edit': LinearEditEvent;
  'mode.change': ModeChangeEvent;
  'layer.active': LayerActiveEvent;
  'group.change': GroupChangeEvent;
  'interaction.start': InteractionEvent;
  'interaction.update': InteractionEvent;
  'interaction.commit': InteractionCommitEvent;
  'interaction.cancel': InteractionEvent;
  'interaction.preview': InteractionPreviewEvent;
  'tool.change': ToolChangeEvent;
  'history.change': HistoryChangeEvent;
  'history.conflict': HistoryConflictEvent;
  'cursor.change': CursorChangeEvent;
  'pointer.move': PointerMoveEvent;
  'transaction.commit': TransactionCommitEvent;
  'transaction.rejected': TransactionRejectedEvent;
  'link.open': LinkOpenEvent;
  error: EditorErrorEvent;
}

export type EditorEventName = keyof EditorEventMap;
export type EditorEventListener<EventName extends EditorEventName> = (
  event: EditorEventMap[EventName],
) => void;

interface ListenerEntry {
  active: boolean;
  callback: (event: unknown) => void;
}

interface InternalEvent {
  readonly name: EditorEventName;
  readonly value: EditorEventMap[EditorEventName];
}

function surfaceUnhandledError(error: Error): void {
  const queue = Reflect.get(globalThis, 'queueMicrotask');

  if (typeof queue === 'function') {
    Reflect.apply(queue, globalThis, [
      () => {
        throw error;
      },
    ]);
    return;
  }

  void Promise.resolve().then(() => {
    throw error;
  });
}

export interface EventApi {
  on<EventName extends EditorEventName>(
    name: EventName,
    listener: EditorEventListener<EventName>,
  ): () => void;
  /**
   * Called for every dispatched event after its specific listeners. Per-element events
   * (`element.create/update/delete`) are only produced when something listens to them by name.
   */
  onAny(listener: AnyEventListener): () => void;
  onError(listener: (event: EditorErrorEvent) => void): () => void;
  reportError(error: Error, context: string): void;
}

export type AnyEventListener = <EventName extends EditorEventName>(
  name: EventName,
  event: EditorEventMap[EventName],
) => void;

export class EventHub implements EventApi {
  readonly #listeners = new Map<EditorEventName, Set<ListenerEntry>>();
  readonly #anyListeners = new Set<{
    active: boolean;
    callback: AnyEventListener;
  }>();
  #dispatching = false;
  #disposed = false;
  readonly #afterDispatchQueue: Array<() => void> = [];

  on<EventName extends EditorEventName>(
    name: EventName,
    listener: EditorEventListener<EventName>,
  ): () => void {
    if (this.#disposed) {
      throw new Error('The event hub has been disposed.');
    }

    const entry: ListenerEntry = {
      active: true,
      callback: (event) => listener(event as EditorEventMap[EventName]),
    };
    const entries = this.#listeners.get(name) ?? new Set<ListenerEntry>();
    entries.add(entry);
    this.#listeners.set(name, entries);

    return () => {
      entry.active = false;
      entries.delete(entry);
    };
  }

  onAny(listener: AnyEventListener): () => void {
    if (this.#disposed) {
      throw new Error('The event hub has been disposed.');
    }

    const entry = { active: true, callback: listener };
    this.#anyListeners.add(entry);
    return () => {
      entry.active = false;
      this.#anyListeners.delete(entry);
    };
  }

  onError(listener: (event: EditorErrorEvent) => void): () => void {
    return this.on('error', listener);
  }

  reportError(error: Error, context: string): void {
    this.#dispatchError(error, context);
  }

  get isDispatching(): boolean {
    return this.#dispatching;
  }

  hasListeners(name: EditorEventName): boolean {
    return (this.#listeners.get(name)?.size ?? 0) > 0;
  }

  afterDispatch(callback: () => void): void {
    if (this.#disposed) {
      return;
    }

    if (this.#dispatching) {
      this.#afterDispatchQueue.push(callback);
      return;
    }

    callback();
  }

  dispatchBatch(events: readonly InternalEvent[], beforeEvents?: () => void): void {
    if (this.#disposed) {
      return;
    }

    if (this.#dispatching) {
      throw new Error('Event batches cannot be dispatched reentrantly.');
    }

    this.#dispatching = true;

    try {
      if (beforeEvents !== undefined) {
        this.#runCallback(beforeEvents, 'before event dispatch');
      }

      for (const event of events) {
        this.#dispatchOne(event);
      }
    } finally {
      this.#dispatching = false;
    }

    const callbacks = this.#afterDispatchQueue.splice(0);

    for (const callback of callbacks) {
      this.#runCallback(callback, 'deferred transaction');
    }
  }

  report(error: unknown, context: string): void {
    this.#dispatchError(error, context);
  }

  dispose(): void {
    this.#disposed = true;
    this.#afterDispatchQueue.length = 0;

    for (const entries of this.#listeners.values()) {
      for (const entry of entries) {
        entry.active = false;
      }

      entries.clear();
    }

    this.#listeners.clear();

    for (const entry of this.#anyListeners) {
      entry.active = false;
    }

    this.#anyListeners.clear();
  }

  #dispatchOne(event: InternalEvent): void {
    const entries = this.#listeners.get(event.name);

    if (entries !== undefined) {
      for (const entry of [...entries]) {
        if (!entry.active) {
          continue;
        }

        try {
          entry.callback(event.value);
        } catch (error) {
          this.#dispatchError(error, `event listener "${event.name}"`);
        }
      }
    }

    if (this.#anyListeners.size === 0) {
      return;
    }

    for (const entry of [...this.#anyListeners]) {
      if (!entry.active) {
        continue;
      }

      try {
        entry.callback(event.name, event.value as never);
      } catch (error) {
        this.#dispatchError(error, 'any-event listener');
      }
    }
  }

  #runCallback(callback: () => void, context: string): void {
    try {
      callback();
    } catch (error) {
      this.#dispatchError(error, context);
    }
  }

  #dispatchError(error: unknown, context: string): void {
    const normalizedError = toError(error);
    const entries = this.#listeners.get('error');

    if (entries === undefined || entries.size === 0) {
      surfaceUnhandledError(normalizedError);
      return;
    }

    for (const entry of [...entries]) {
      if (!entry.active) {
        continue;
      }

      try {
        entry.callback({ error: normalizedError, context });
      } catch (listenerError) {
        const reportedError = toError(listenerError);
        surfaceUnhandledError(reportedError);
      }
    }
  }
}

export function createInternalEvent<EventName extends EditorEventName>(
  name: EventName,
  value: EditorEventMap[EventName],
): InternalEvent {
  return { name, value };
}
