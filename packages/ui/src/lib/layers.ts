import {
  DEFAULT_LAYER_NAME,
  toError,
  type AnyEditor,
  type LayerId,
  type LayerRecord,
} from '@drawback/core';
import type { Translate } from './i18n.js';
import type { ContextMenuContext, ContextMenuItem } from './registry.js';

/** The layer and every layer nested in it. */
export function layerSubtree(editor: AnyEditor, id: LayerId): ReadonlySet<LayerId> {
  const layers = editor.layers.list();
  const subtree = new Set<LayerId>([id]);
  let grew = true;

  while (grew) {
    grew = false;

    for (const layer of layers) {
      if (layer.parentId !== undefined && subtree.has(layer.parentId) && !subtree.has(layer.id)) {
        subtree.add(layer.id);
        grew = true;
      }
    }
  }

  return subtree;
}

/** A layer can go when `core.delete` allows it and it would not take every layer with it. */
export function canDeleteLayer(editor: AnyEditor, id: LayerId): boolean {
  return (
    editor.permissions.can('core.delete', { layer: id }) &&
    editor.layers.list().length > layerSubtree(editor, id).size
  );
}

/** Deletes a layer with its nested layers and all their elements, asking first when any exist. */
export function deleteLayer(editor: AnyEditor, id: LayerId, question: string): void {
  const subtree = layerSubtree(editor, id);
  const filled =
    subtree.size > 1 ||
    editor.elements.query({ includeHidden: true }).some((element) => subtree.has(element.layerId));

  if (filled && typeof confirm === 'function' && !confirm(question)) {
    return;
  }

  try {
    editor.layers.delete(id, { elements: 'delete' });
  } catch (error) {
    editor.events.reportError(toError(error), 'delete layer');
  }
}

/**
 * Deletes every element, also locked and hidden ones, and every layer, leaving one new empty layer.
 * What `core.delete` protects stays, with the layers it is in.
 */
export function resetCanvas(editor: AnyEditor): void {
  const { elements, layers, permissions } = editor;
  const all = elements.query({ includeHidden: true });
  const deletable = all.filter(
    ({ id }) => elements.capabilities(id).delete && permissions.can('core.delete', id),
  );
  const deleted = new Set(deletable);
  const kept = new Set<LayerId>([
    ...all.filter((element) => !deleted.has(element)).map((element) => element.layerId),
    ...layers
      .list()
      .filter(({ id }) => !permissions.can('core.delete', { layer: id }))
      .map(({ id }) => id),
  ]);
  const replace = kept.size === 0 && permissions.can('core.manage-layers');
  const first = layers.list().find((layer) => layer.parentId === undefined);

  if (kept.size === 0 && !replace && first !== undefined) {
    kept.add(first.id);
  }

  // Also visits the parents it adds.
  for (const id of kept) {
    const parentId = layers.get(id)?.parentId;

    if (parentId !== undefined) {
      kept.add(parentId);
    }
  }

  editor.transact(
    (transaction) => {
      if (replace) {
        transaction.layers.create({ name: DEFAULT_LAYER_NAME });
      }

      for (const { id } of deletable) {
        transaction.elements.delete(id);
      }

      for (const { id } of layers.list().filter((layer) => !kept.has(layer.id))) {
        transaction.layers.delete(id);
      }
    },
    { label: 'Reset canvas' },
  );
}

/** An item of a layer row's menu; `context.layer` is always set there. */
function layerItem(
  id: string,
  label: ContextMenuItem['label'],
  order: number,
  group: string,
  run: (editor: AnyEditor, layer: LayerRecord) => unknown,
  options: {
    readonly shortcut?: string;
    readonly enabled?: (editor: AnyEditor, layer: LayerRecord) => boolean;
    readonly when?: (editor: AnyEditor, layer: LayerRecord) => boolean;
    readonly danger?: boolean;
  } = {},
): ContextMenuItem {
  const enabled = options.enabled;
  const when = options.when;
  return {
    id,
    order,
    group,
    target: 'layer',
    label,
    ...(options.shortcut === undefined ? {} : { shortcut: options.shortcut }),
    ...(options.danger === undefined ? {} : { danger: options.danger }),
    when: (context) =>
      context.layer !== undefined && (when?.(context.editor, context.layer) ?? true),
    ...(enabled === undefined
      ? {}
      : {
          enabled: (context: ContextMenuContext) =>
            context.layer !== undefined && enabled(context.editor, context.layer),
        }),
    run: (context) => {
      if (context.layer === undefined) {
        return;
      }

      const report = (error: unknown) => context.editor.events.reportError(toError(error), id);

      try {
        void Promise.resolve(run(context.editor, context.layer)).catch(report);
      } catch (error) {
        report(error);
      }
    },
  };
}

const canLockLayer = (editor: AnyEditor, layer: LayerRecord): boolean =>
  editor.permissions.can('core.lock', { layer: layer.id });

/**
 * Built-in items of a layer row's menu in the layers panel; their shortcuts also work while the row
 * has focus. `isHidden` drops `layers:delete`.
 */
export function layerMenuItems(
  t: Translate,
  isHidden?: (id: string) => boolean,
): ContextMenuItem[] {
  return [
    layerItem(
      'core.layer.cut',
      t('action.cut'),
      100,
      'clipboard',
      (editor, layer) => editor.clipboard.cutLayerToSystem(layer.id),
      { shortcut: 'Mod+X', enabled: (editor, layer) => canDeleteLayer(editor, layer.id) },
    ),
    layerItem(
      'core.layer.copy',
      t('action.copy'),
      110,
      'clipboard',
      (editor, layer) => editor.clipboard.copyLayerToSystem(layer.id),
      { shortcut: 'Mod+C' },
    ),
    layerItem(
      'core.layer.paste',
      t('action.paste'),
      120,
      'clipboard',
      (editor, layer) => editor.clipboard.pasteFromSystem({ layerId: layer.id }),
      {
        shortcut: 'Mod+V',
        enabled: (editor, layer) => editor.permissions.can('core.create', { layer: layer.id }),
      },
    ),
    layerItem(
      'core.layer.duplicate',
      t('action.duplicate'),
      610,
      'edit',
      (editor, layer) => editor.layers.duplicate(layer.id, { withElements: true }),
      {
        shortcut: 'Mod+D',
        enabled: (editor, layer) =>
          editor.permissions.can(
            'core.manage-layers',
            layer.parentId === undefined ? undefined : { layer: layer.parentId },
          ),
      },
    ),
    layerItem(
      'core.layer.lock',
      (context) => (context.layer?.locked === true ? t('layers.unlock') : t('layers.lock')),
      620,
      'edit',
      (editor, layer) => editor.layers.setLocked(layer.id, !layer.locked),
      { shortcut: 'Mod+Shift+L', enabled: canLockLayer },
    ),
    layerItem(
      'core.layer.visibility',
      (context) => (context.layer?.hidden === true ? t('layers.show') : t('layers.hide')),
      630,
      'edit',
      (editor, layer) => editor.layers.setVisible(layer.id, layer.hidden),
      { shortcut: 'Mod+Shift+H', enabled: canLockLayer },
    ),
    layerItem(
      'core.layer.delete',
      t('layers.delete'),
      900,
      'danger',
      (editor, layer) =>
        deleteLayer(editor, layer.id, t('layers.deleteConfirm', { name: layer.name })),
      {
        shortcut: 'Delete',
        danger: true,
        when: (editor, layer) =>
          isHidden?.('layers:delete') !== true && canDeleteLayer(editor, layer.id),
      },
    ),
  ];
}

/** Whether a key event is `shortcut` (`Mod+Shift+L` style; Backspace also counts as Delete). */
export function matchesShortcut(
  event: {
    readonly key: string;
    readonly code: string;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly altKey: boolean;
    readonly shiftKey: boolean;
  },
  shortcut: string,
): boolean {
  const parts = shortcut.split('+');
  const key = (parts.pop() ?? '').toLowerCase();
  const modifiers = new Set(parts.map((part) => part.toLowerCase()));
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = modifiers.has('mod');
  const pressed = event.key.toLowerCase();
  const keyMatches =
    pressed === key ||
    (key === 'delete' && pressed === 'backspace') ||
    event.code.toLowerCase() === `key${key}`;
  return (
    keyMatches &&
    event.ctrlKey === (modifiers.has('ctrl') || (mod && !mac)) &&
    event.metaKey === (modifiers.has('meta') || (mod && mac)) &&
    event.altKey === modifiers.has('alt') &&
    event.shiftKey === modifiers.has('shift')
  );
}

/** Runs the enabled layer menu item whose shortcut the event is; returns whether one ran. */
export function runLayerShortcut(
  event: Parameters<typeof matchesShortcut>[0],
  items: readonly ContextMenuItem[],
  context: ContextMenuContext,
): boolean {
  const item = items.find(
    (entry) =>
      entry.target === 'layer' &&
      entry.shortcut !== undefined &&
      matchesShortcut(event, entry.shortcut) &&
      (entry.when?.(context) ?? true),
  );

  if (item === undefined) {
    return false;
  }

  if (item.enabled?.(context) ?? true) {
    item.run(context);
  }

  return true;
}
