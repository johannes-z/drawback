import type { AnyEditor, ElementId, ElementRecord, Point } from '@drawback/core';
import type { ComponentType, ReactNode } from 'react';
import type { Translate } from './i18n.js';

export interface ToolbarItem {
  readonly id: string;
  /** Position among tools; built-ins use 100–1000 in steps of 100. */
  readonly order: number;
  render(): ReactNode;
}

export interface PropertyEditorProps {
  readonly editor: AnyEditor;
  /** Selected elements of the editor's type. */
  readonly elements: readonly ElementRecord[];
}

export interface ContextMenuContext {
  readonly editor: AnyEditor;
  /** Element under the pointer, if any (already selected by the menu). */
  readonly element?: ElementRecord;
  readonly selection: readonly ElementId[];
  readonly world: Point;
  readonly t: Translate;
}

export interface ContextMenuItem {
  readonly id: string;
  /** Lower numbers come first; built-ins use 100–1000. Items with equal `group` are separated from others. */
  readonly order?: number;
  readonly group?: string;
  readonly label: string | ((context: ContextMenuContext) => string);
  readonly shortcut?: string;
  readonly danger?: boolean;
  when?(context: ContextMenuContext): boolean;
  enabled?(context: ContextMenuContext): boolean;
  /** Makes the item a toggle: rendered as a checkbox item with a check mark while true. */
  checked?(context: ContextMenuContext): boolean;
  run(context: ContextMenuContext): void;
}

export type IconComponent = ComponentType<{
  readonly size?: number;
  /**
   * Stroke width on a 24-unit grid (Lucide's convention, so Lucide icons can be registered as is);
   * the built-in set converts it to its 20-unit grid. Custom icons may ignore it.
   */
  readonly strokeWidth?: number;
  readonly 'aria-hidden'?: boolean;
}>;

interface Collection<Value> {
  register(value: Value): () => void;
  list(): readonly Value[];
}

export interface UiRegistry {
  readonly toolbar: Collection<ToolbarItem>;
  readonly contextMenu: Collection<ContextMenuItem>;
  readonly propertyEditors: {
    register(type: string, component: ComponentType<PropertyEditorProps>): () => void;
    get(type: string): ComponentType<PropertyEditorProps> | undefined;
    types(): readonly string[];
  };
  readonly icons: {
    register(id: string, component: IconComponent): () => void;
    get(id: string): IconComponent | undefined;
  };
  /** Bumps on every registration change. */
  version(): number;
  subscribe(listener: () => void): () => void;
}

/** Per-editor registrations for toolbar items, context menu items, property editors and icons. */
export function createUiRegistry(): UiRegistry {
  let version = 0;
  const listeners = new Set<() => void>();
  const changed = (): void => {
    version += 1;

    for (const listener of [...listeners]) {
      listener();
    }
  };
  const collection = <Value extends { readonly id: string }>(): Collection<Value> => {
    const values = new Map<string, Value>();
    return {
      register: (value) => {
        values.set(value.id, value);
        changed();
        return () => {
          if (values.get(value.id) === value) {
            values.delete(value.id);
            changed();
          }
        };
      },
      list: () => [...values.values()],
    };
  };
  const map = <Value>() => {
    const values = new Map<string, Value>();
    return {
      register: (key: string, value: Value) => {
        values.set(key, value);
        changed();
        return () => {
          if (values.get(key) === value) {
            values.delete(key);
            changed();
          }
        };
      },
      get: (key: string) => values.get(key),
      keys: () => [...values.keys()],
    };
  };
  const editors = map<ComponentType<PropertyEditorProps>>();
  const icons = map<IconComponent>();

  return {
    toolbar: collection<ToolbarItem>(),
    contextMenu: collection<ContextMenuItem>(),
    propertyEditors: { register: editors.register, get: editors.get, types: editors.keys },
    icons: { register: icons.register, get: icons.get },
    version: () => version,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Sorts by `order`, then id, so equal orders are deterministic. */
export function byOrder<Value extends { readonly id: string; readonly order?: number }>(
  values: readonly Value[],
): Value[] {
  return [...values].sort(
    (left, right) =>
      (left.order ?? 500) - (right.order ?? 500) ||
      (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
  );
}
