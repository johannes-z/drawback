import { toError, ValidationError } from '../errors.js';
import { operationId, operationKind, type ChangeSet } from '../tx/change-set.js';
import type { RecordCollectionView } from '../tx/staging.js';
import {
  DEFAULT_CAPABILITIES,
  UNKNOWN_ELEMENT_CAPABILITIES,
  type ElementCapabilities,
  type ElementDefinition,
} from './elements.js';
import { normalizeRecord, recordKey } from './records.js';
import type { DocumentRecord, ElementRecord } from './types.js';

const CUSTOM_TYPE_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;

/** The registered element types, and which elements of the document they can interpret. */
export class TypeRegistry {
  readonly #definitions = new Map<string, ElementDefinition>();
  readonly #coreTypes: ReadonlySet<string>;
  /** Keys of elements whose type is registered but whose props did not validate. */
  readonly #unresolved = new Set<string>();
  readonly #report: (error: unknown, context: string) => void;

  constructor(
    core: readonly ElementDefinition[],
    custom: readonly ElementDefinition[],
    report: (error: unknown, context: string) => void,
  ) {
    this.#report = report;
    this.#coreTypes = new Set(core.map((definition) => definition.type));

    for (const definition of [...core, ...custom]) {
      this.register(definition);
    }
  }

  /** Live view of the definitions by type. */
  get definitions(): ReadonlyMap<string, ElementDefinition> {
    return this.#definitions;
  }

  register(definition: ElementDefinition, replace = false): void {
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
  }

  /** Elements of `type` that its definition accepts, normalized; the others stay unknown. */
  revive(
    type: string,
    records: ReadonlyMap<string, DocumentRecord>,
  ): ReadonlyMap<string, DocumentRecord> {
    const revived = new Map<string, DocumentRecord>();

    for (const [key, record] of records) {
      if (record.kind !== 'element' || record.type !== type) {
        continue;
      }

      try {
        revived.set(key, normalizeRecord(record, this.#definitions));
        this.#unresolved.delete(key);
      } catch (error) {
        this.#unresolved.add(key);
        this.#report(toError(error), `element type revival "${type}"`);
      }
    }

    return revived;
  }

  unregister(type: string, records: ReadonlyMap<string, DocumentRecord>): boolean {
    const removed = this.#definitions.delete(type);

    if (removed) {
      for (const [key, record] of records) {
        if (record.kind === 'element' && record.type === type) {
          this.#unresolved.add(key);
        }
      }
    }

    return removed;
  }

  /** Whether the element can be interpreted; unknown elements are only carried along. */
  isKnown(record: ElementRecord): boolean {
    const definition = this.#definitions.get(record.type);

    return (
      definition !== undefined &&
      record.typeVersion === definition.version &&
      !this.#unresolved.has(recordKey('element', record.id))
    );
  }

  /** The definition that applies to `element`, `undefined` for unknown elements. */
  definitionFor(element: ElementRecord): ElementDefinition | undefined {
    return this.isKnown(element) ? this.#definitions.get(element.type) : undefined;
  }

  isUnresolved(key: string): boolean {
    return this.#unresolved.has(key);
  }

  clearUnresolved(): void {
    this.#unresolved.clear();
  }

  /** Elements created or deleted by a change are judged anew. */
  handleChange(
    changeSet: ChangeSet,
    previous: RecordCollectionView,
    records: ReadonlyMap<string, DocumentRecord>,
  ): void {
    if (this.#unresolved.size === 0) {
      return;
    }

    for (const operation of changeSet.ops) {
      const key = recordKey(operationKind(operation), operationId(operation));

      if (!records.has(key) || previous.get(key) === undefined) {
        this.#unresolved.delete(key);
      }
    }
  }

  capabilities(record: ElementRecord): ElementCapabilities {
    const definition = this.definitionFor(record);

    if (definition === undefined) {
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
      this.#report(error, `capabilities:${record.type}`);
      return DEFAULT_CAPABILITIES;
    }
  }

  dispose(): void {
    this.#definitions.clear();
    this.#unresolved.clear();
  }
}
