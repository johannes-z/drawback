import { DuplicateIdError, ValidationError } from '../errors.js';

export type CapabilityTarget = 'element' | 'layer' | 'group' | 'editor';

export interface CapabilityInfo {
  readonly id: string;
  readonly label?: string;
  readonly targets: readonly CapabilityTarget[];
  readonly builtin: boolean;
}

export interface CapabilityRegistration {
  readonly label?: string;
  readonly targets?: readonly CapabilityTarget[];
}

const CAPABILITY_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const ALL_TARGETS: readonly CapabilityTarget[] = ['element', 'layer', 'group', 'editor'];

export const CORE_CAPABILITIES: readonly (readonly [string, readonly CapabilityTarget[]])[] = [
  ['core.view', ['element', 'layer', 'group']],
  ['core.select', ['element']],
  ['core.create', ['layer', 'editor']],
  ['core.move', ['element']],
  ['core.resize', ['element']],
  ['core.rotate', ['element']],
  ['core.flip', ['element']],
  ['core.edit.style', ['element']],
  ['core.edit.content', ['element']],
  ['core.edit.data', ['element', 'layer', 'group']],
  ['core.delete', ['element', 'layer', 'group']],
  ['core.duplicate', ['element']],
  ['core.reorder', ['element', 'layer']],
  ['core.move-layer', ['element']],
  ['core.group', ['element', 'group', 'editor']],
  ['core.lock', ['element', 'layer', 'group']],
  ['core.manage-layers', ['layer', 'editor']],
  ['core.rename', ['layer']],
  ['core.manage-permissions', ALL_TARGETS],
  ['core.interact', ['element']],
  ['core.bind', ['element']],
  ['core.export', ['element', 'layer']],
  ['core.transient.laser', ['editor']],
  ['core.edit.assets', ['editor']],
  ['core.manage-grid', ['editor']],
  ['core.manage-canvas', ['editor']],
];

export class CapabilityRegistry {
  readonly #indices = new Map<string, number>();
  readonly #infos: CapabilityInfo[] = [];

  constructor() {
    for (const [id, targets] of CORE_CAPABILITIES) {
      this.#add(id, { targets }, true);
    }
  }

  register(id: string, options: CapabilityRegistration = {}): void {
    if (id.startsWith('core.')) {
      throw new ValidationError('The "core." capability namespace is reserved.');
    }

    this.#add(id, options, false);
  }

  index(id: string): number | undefined {
    return this.#indices.get(id);
  }

  size(): number {
    return this.#infos.length;
  }

  list(): readonly CapabilityInfo[] {
    return [...this.#infos];
  }

  idAt(index: number): string | undefined {
    return this.#infos[index]?.id;
  }

  has(id: string): boolean {
    return this.#indices.has(id);
  }

  builtinIds(): readonly string[] {
    return this.#infos.filter((info) => info.builtin).map((info) => info.id);
  }

  #add(id: string, options: CapabilityRegistration, builtin: boolean): void {
    if (!CAPABILITY_PATTERN.test(id)) {
      throw new ValidationError(`Capability "${id}" must be a namespaced lowercase identifier.`);
    }

    if (this.#indices.has(id)) {
      throw new DuplicateIdError(`Capability "${id}" is already registered.`);
    }

    this.#indices.set(id, this.#infos.length);
    this.#infos.push(
      Object.freeze({
        id,
        targets: Object.freeze([...(options.targets ?? ALL_TARGETS)]),
        builtin,
        ...(options.label === undefined ? {} : { label: options.label }),
      }),
    );
  }
}

export class CapabilitySet {
  readonly #registry: CapabilityRegistry;
  readonly #bits: Uint32Array;

  private constructor(registry: CapabilityRegistry, bits: Uint32Array) {
    this.#registry = registry;
    this.#bits = bits;
    Object.freeze(this);
  }

  static empty(registry: CapabilityRegistry): CapabilitySet {
    return new CapabilitySet(registry, new Uint32Array(Math.ceil(registry.size() / 32) || 1));
  }

  static from(registry: CapabilityRegistry, ids: Iterable<string>): CapabilitySet {
    const bits = new Uint32Array(Math.ceil(registry.size() / 32) || 1);

    for (const id of ids) {
      const index = registry.index(id);

      if (index !== undefined) {
        bits[index >>> 5] = (bits[index >>> 5] ?? 0) | (1 << (index & 31));
      }
    }

    return new CapabilitySet(registry, bits);
  }

  has(id: string): boolean {
    const index = this.#registry.index(id);

    if (index === undefined) {
      return false;
    }

    return ((this.#bits[index >>> 5] ?? 0) & (1 << (index & 31))) !== 0;
  }

  with(...ids: readonly string[]): CapabilitySet {
    return CapabilitySet.from(this.#registry, [...this.toArray(), ...ids]);
  }

  without(...ids: readonly string[]): CapabilitySet {
    const removed = new Set(ids);
    return CapabilitySet.from(
      this.#registry,
      this.toArray().filter((id) => !removed.has(id)),
    );
  }

  union(other: CapabilitySet): CapabilitySet {
    return CapabilitySet.from(this.#registry, [...this.toArray(), ...other.toArray()]);
  }

  minus(other: CapabilitySet): CapabilitySet {
    return this.without(...other.toArray());
  }

  toArray(): readonly string[] {
    const result: string[] = [];

    for (let index = 0; index < this.#registry.size(); index += 1) {
      if (((this.#bits[index >>> 5] ?? 0) & (1 << (index & 31))) !== 0) {
        const id = this.#registry.idAt(index);

        if (id !== undefined) {
          result.push(id);
        }
      }
    }

    return result;
  }

  get size(): number {
    return this.toArray().length;
  }
}
