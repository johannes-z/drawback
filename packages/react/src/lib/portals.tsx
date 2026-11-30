import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface PortalEntry {
  readonly id: number;
  readonly key: object;
  readonly host: HTMLElement;
  readonly node: ReactNode;
}

/** HTML element views rendered as portals from the provider tree. */
export class PortalRegistry {
  private entries = new Map<object, PortalEntry>();
  private nextId = 0;
  private snapshot: readonly PortalEntry[] = [];
  private readonly listeners = new Set<() => void>();

  set(key: object, host: HTMLElement, node: ReactNode): void {
    const id = this.entries.get(key)?.id ?? (this.nextId += 1);
    this.entries.set(key, { id, key, host, node });
    this.publish();
  }

  delete(key: object): void {
    if (this.entries.delete(key)) {
      this.publish();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): readonly PortalEntry[] => this.snapshot;

  private publish(): void {
    this.snapshot = [...this.entries.values()];

    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

const registries = new WeakMap<Element, PortalRegistry>();

export function attachPortalRegistry(root: Element, registry: PortalRegistry): () => void {
  registries.set(root, registry);
  return () => {
    if (registries.get(root) === registry) {
      registries.delete(root);
    }
  };
}

export function findPortalRegistry(node: Element): PortalRegistry | undefined {
  let current: Element | null = node;

  while (current !== null) {
    const registry = registries.get(current);

    if (registry !== undefined) {
      return registry;
    }

    current = current.parentElement;
  }

  return undefined;
}

export function PortalHost({ registry }: { readonly registry: PortalRegistry }): ReactNode {
  const entries = useSyncExternalStore(
    registry.subscribe,
    registry.getSnapshot,
    registry.getSnapshot,
  );
  return entries.map((entry) => (
    <PortalSlot
      key={entry.id}
      entry={entry}
    />
  ));
}

function PortalSlot({ entry }: { readonly entry: PortalEntry }): ReactNode {
  return createPortal(entry.node, entry.host);
}
