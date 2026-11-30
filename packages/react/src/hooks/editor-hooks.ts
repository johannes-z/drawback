import type {
  AnyEditor,
  EditorEventName,
  ElementId,
  ElementRecord,
  GridConfig,
  LayerRecord,
  PermissionTarget,
  PresenceEntry,
  PresentationState,
  SnapSettings,
  StyleSummary,
  ToolInfo,
  ViewportState,
} from '@drawback/core';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useEditor } from '../stores/editor-context.js';
import { deepEqual, shallowEqual } from '../utils/equality.js';

export interface EditorValueOptions<Value> {
  /** Recompute only on these events (default: every event). */
  readonly events?: readonly EditorEventName[];
  /** Re-render only when this reports a change (default: `shallowEqual`). */
  readonly equals?: (left: Value, right: Value) => boolean;
}

/**
 * Subscribes to editor state through a selector. The selector runs after editor events;
 * the component re-renders only when the selected value changes according to `equals`.
 * Keep selectors cheap: they run on pointer-move events too.
 */
export function useEditorValue<Value>(
  selector: (editor: AnyEditor) => Value,
  options: EditorValueOptions<Value> = {},
): Value {
  const editor = useEditor();
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const equals = options.equals ?? (shallowEqual as (left: Value, right: Value) => boolean);
  const equalsRef = useRef(equals);
  equalsRef.current = equals;
  const cache = useRef<{ readonly editor: AnyEditor; readonly value: Value } | undefined>(
    undefined,
  );
  const eventKey = options.events?.join('|');

  const subscribe = useCallback(
    (notify: () => void) => {
      if (eventKey === undefined) {
        return editor.events.onAny(notify);
      }

      const stops = (eventKey.split('|') as EditorEventName[]).map((name) =>
        editor.events.on(name, notify),
      );
      return () => {
        for (const stop of stops) {
          stop();
        }
      };
    },
    [editor, eventKey],
  );

  const getSnapshot = useCallback((): Value => {
    const next = selectorRef.current(editor);
    const previous = cache.current;

    if (
      previous !== undefined &&
      previous.editor === editor &&
      equalsRef.current(previous.value, next)
    ) {
      return previous.value;
    }

    cache.current = { editor, value: next };
    return next;
  }, [editor]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const SELECTION_EVENTS = ['selection.change', 'document.change', 'document.load'] as const;

export function useSelection(): readonly ElementId[] {
  return useEditorValue((editor) => editor.selection.get(), { events: SELECTION_EVENTS });
}

export function useSelectedElements(): readonly ElementRecord[] {
  return useEditorValue(
    (editor) =>
      editor.selection
        .get()
        .map((id) => editor.elements.get(id))
        .filter((element): element is ElementRecord => element !== undefined),
    { events: SELECTION_EVENTS },
  );
}

export function useElement(id: ElementId | undefined): ElementRecord | undefined {
  return useEditorValue((editor) => (id === undefined ? undefined : editor.elements.get(id)), {
    events: ['document.change', 'document.load'],
    equals: Object.is,
  });
}

const TOOL_EVENTS = ['tool.change', 'mode.change', 'permissions.change'] as const;

export function useActiveTool(): string {
  return useEditorValue((editor) => editor.tools.active(), { events: TOOL_EVENTS });
}

export function useToolLocked(): boolean {
  return useEditorValue((editor) => editor.tools.locked(), { events: TOOL_EVENTS });
}

export function useTools(): readonly ToolInfo[] {
  return useEditorValue((editor) => editor.tools.list(), {
    events: TOOL_EVENTS,
    equals: deepEqual,
  });
}

export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export function useHistoryState(): HistoryState {
  return useEditorValue(
    (editor) => ({ canUndo: editor.history.canUndo(), canRedo: editor.history.canRedo() }),
    { events: ['history.change', 'document.load', 'mode.change', 'permissions.change'] },
  );
}

export function useViewport(): ViewportState {
  return useEditorValue((editor) => editor.viewport.get(), { events: ['viewport.change'] });
}

/** Style summary of the given elements (default: the selection), with mixed values. */
export function useStyleSummary(ids?: readonly ElementId[]): StyleSummary {
  const key = ids?.join('|');
  return useEditorValue(
    (editor) => editor.styles.get(key === undefined ? editor.selection.get() : ids),
    {
      events: [...SELECTION_EVENTS, 'tool.change', 'style.defaults.change'],
      equals: deepEqual,
    },
  );
}

export function useLayers(): readonly LayerRecord[] {
  return useEditorValue((editor) => editor.layers.list(), {
    events: ['layer.change', 'document.change', 'document.load'],
  });
}

export function useActiveLayer(): string {
  return useEditorValue((editor) => editor.layers.active(), {
    events: ['layer.active', 'layer.change', 'document.load'],
  });
}

export function useMode(): string {
  return useEditorValue((editor) => editor.modes.current(), { events: ['mode.change'] });
}

export function usePresentation(): PresentationState {
  return useEditorValue((editor) => editor.modes.presentation(), { events: ['mode.change'] });
}

export function useGrid(): { readonly config: GridConfig; readonly visible: boolean } {
  return useEditorValue(
    (editor) => ({ config: editor.grid.get(), visible: editor.grid.visible() }),
    { events: ['grid.change', 'document.load'] },
  );
}

export function useSnapping(): SnapSettings {
  return useEditorValue((editor) => editor.snapping.settings(), {
    events: ['snapping.change'],
    equals: deepEqual,
  });
}

export function useBackground(): string | undefined {
  return useEditorValue((editor) => editor.document.background(), {
    events: ['document.change', 'document.load'],
  });
}

export function usePermission(capability: string, target?: PermissionTarget): boolean {
  const key = typeof target === 'object' ? JSON.stringify(target) : target;
  return useEditorValue(
    (editor) => editor.permissions.can(capability, key === undefined ? undefined : target),
    {
      events: ['permissions.change', 'mode.change', 'document.change', 'document.load'],
    },
  );
}

export interface CommandState {
  readonly enabled: boolean;
  readonly label: string | undefined;
  readonly shortcuts: readonly string[];
  /** Runs the command; returns whether it ran. */
  readonly run: (args?: unknown) => boolean;
}

/**
 * Events after which a command's state is re-checked. High-frequency events (pointer moves,
 * gesture updates, presence, overlays) are left out: `canRun` checks should not depend on them.
 */
export const COMMAND_EVENTS: readonly EditorEventName[] = Object.freeze([
  'command.change',
  'document.change',
  'document.load',
  'selection.change',
  'tool.change',
  'mode.change',
  'permissions.change',
  'history.change',
  'layer.active',
  'layer.change',
  'group.change',
  'clipboard.copy',
  'text.editing',
  'frame.editing',
  'interaction.start',
  'interaction.commit',
  'interaction.cancel',
  'image.crop',
  'linear.edit',
  'grid.change',
  'snapping.change',
  'style.defaults.change',
  'viewport.change',
]);

/**
 * State of a registered command; `enabled` follows its `canRun` check, re-checked after the
 * {@link COMMAND_EVENTS} (or the given `events`).
 */
export function useCommand(
  id: string,
  args?: unknown,
  events: readonly EditorEventName[] = COMMAND_EVENTS,
): CommandState {
  const editor = useEditor();
  const argsKey = args === undefined ? undefined : JSON.stringify(args);
  const state = useEditorValue(
    (current) => ({
      enabled: current.commands.has(id) && current.commands.canExecute(id, args),
      label: current.commands.label(id),
      shortcuts: current.commands.shortcutsFor(id),
    }),
    { equals: deepEqual, events },
  );
  const run = useCallback(
    (runArgs?: unknown) =>
      editor.commands.has(id) &&
      editor.commands.execute(
        id,
        runArgs ?? (argsKey === undefined ? undefined : JSON.parse(argsKey)),
      ),
    [editor, id, argsKey],
  );
  return { ...state, run };
}

export function usePresence(): readonly PresenceEntry[] {
  return useEditorValue((editor) => editor.presence.list(), { events: ['presence.change'] });
}
