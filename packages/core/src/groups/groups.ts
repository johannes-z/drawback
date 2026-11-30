import { NotFoundError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import { asElementId, type ElementId, type GroupId } from '../model/ids.js';
import type { GroupPatch } from '../model/record-inputs.js';
import type { DocumentRecord, ElementRecord, GroupRecord } from '../model/types.js';
import type { ChangeSet } from '../tx/change-set.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  document: true;
  elements: true;
  events: 'on';
  transact: true;
}>;

export interface GroupTreeNode {
  readonly group: GroupRecord;
  readonly children: readonly GroupTreeNode[];
  readonly elements: readonly ElementId[];
}

export interface GroupsApi {
  group(
    ids: readonly ElementId[],
    options?: { readonly name?: string; readonly parentId?: GroupId },
  ): GroupId;
  ungroup(groupId: GroupId): readonly ElementId[];
  get(id: GroupId): GroupRecord | undefined;
  list(): readonly GroupRecord[];
  tree(): readonly GroupTreeNode[];
  members(id: GroupId, options?: { readonly deep?: boolean }): readonly ElementId[];
  ancestors(elementId: ElementId): readonly GroupId[];
  outermost(elementId: ElementId): GroupId | undefined;
  rename(id: GroupId, name: string): void;
  setLocked(id: GroupId, locked: boolean): void;
  update(id: GroupId, patch: GroupPatch): void;
  delete(id: GroupId, options?: { readonly members?: 'keep' | 'delete' }): void;
  subscribe(listener: (event: { readonly ids: readonly GroupId[] }) => void): () => void;
}

export interface GroupDependencies {
  /** Render order of two elements (layer, then order key). */
  compare(left: ElementRecord, right: ElementRecord): number;
}

export class GroupController {
  readonly api: GroupsApi;

  readonly #host: EditingHost<HostEditor>;
  readonly #dependencies: GroupDependencies;
  // Membership indexes, kept in step with committed changes.
  readonly #groupOf = new Map<ElementId, GroupId>();
  readonly #elementsOf = new Map<GroupId, Set<ElementId>>();
  readonly #parentOf = new Map<GroupId, GroupId>();
  readonly #childrenOf = new Map<GroupId, Set<GroupId>>();

  constructor(host: EditingHost<HostEditor>, dependencies: GroupDependencies) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.api = {
      group: (ids, options) => this.#group(ids, options ?? {}),
      ungroup: (groupId) => this.#ungroup(groupId),
      get: (id) => this.#get(id),
      list: () => this.#list(),
      tree: () => this.#tree(),
      members: (id, options) => this.#members(id, options?.deep ?? false),
      ancestors: (elementId) => this.#ancestors(elementId),
      outermost: (elementId) => this.#ancestors(elementId).at(-1),
      rename: (id, name) => this.#update(id, { name }),
      setLocked: (id, locked) => this.#update(id, { locked }),
      update: (id, patch) => this.#update(id, patch),
      delete: (id, options) => this.#delete(id, options?.members ?? 'keep'),
      subscribe: (listener) => this.#host.editor.events.on('group.change', listener),
    };
  }

  rebuild(records: Iterable<DocumentRecord>): void {
    this.#groupOf.clear();
    this.#elementsOf.clear();
    this.#parentOf.clear();
    this.#childrenOf.clear();

    for (const record of records) {
      if (record.kind === 'element') {
        this.#indexElement(record.id, record.groupId);
      } else if (record.kind === 'group') {
        this.#indexGroup(record.id, record.parentId);
      }
    }
  }

  handleDocumentChange(changeSet: ChangeSet): void {
    const editor = this.#host.editor;

    for (const operation of changeSet.ops) {
      const kind = operation.op === 'put' ? operation.record.kind : operation.kind;
      const id = operation.op === 'put' ? operation.record.id : operation.id;

      if (kind === 'element') {
        this.#indexElement(asElementId(id), editor.elements.get(asElementId(id))?.groupId);
      } else if (kind === 'group') {
        const group = this.#get(id as GroupId);
        this.#indexGroup(id as GroupId, group?.parentId, group === undefined);
      }
    }
  }

  #indexElement(id: ElementId, groupId: GroupId | undefined): void {
    const previous = this.#groupOf.get(id);

    if (previous === groupId) {
      return;
    }

    if (previous !== undefined) {
      this.#elementsOf.get(previous)?.delete(id);
      this.#groupOf.delete(id);
    }

    if (groupId !== undefined) {
      this.#groupOf.set(id, groupId);
      let members = this.#elementsOf.get(groupId);

      if (members === undefined) {
        members = new Set();
        this.#elementsOf.set(groupId, members);
      }

      members.add(id);
    }
  }

  #indexGroup(id: GroupId, parentId: GroupId | undefined, deleted = false): void {
    const previous = this.#parentOf.get(id);

    if (previous !== undefined) {
      this.#childrenOf.get(previous)?.delete(id);
      this.#parentOf.delete(id);
    }

    if (deleted || parentId === undefined) {
      return;
    }

    this.#parentOf.set(id, parentId);
    let children = this.#childrenOf.get(parentId);

    if (children === undefined) {
      children = new Set();
      this.#childrenOf.set(parentId, children);
    }

    children.add(id);
  }

  #get(id: GroupId): GroupRecord | undefined {
    const record = this.#host.editor.document.get('group', id);
    return record?.kind === 'group' ? record : undefined;
  }

  #list(): readonly GroupRecord[] {
    return this.#host.editor.document
      .query({ kind: 'group' })
      .filter((record): record is GroupRecord => record.kind === 'group');
  }

  #tree(): readonly GroupTreeNode[] {
    const groups = this.#list();
    const build = (group: GroupRecord): GroupTreeNode =>
      Object.freeze({
        group,
        children: Object.freeze(groups.filter((child) => child.parentId === group.id).map(build)),
        elements: Object.freeze(this.#members(group.id, false)),
      });
    return Object.freeze(groups.filter((group) => group.parentId === undefined).map(build));
  }

  #descendants(id: GroupId): readonly GroupId[] {
    const result: GroupId[] = [id];

    for (let index = 0; index < result.length; index += 1) {
      result.push(...(this.#childrenOf.get(result[index] as GroupId) ?? []));
    }

    return result;
  }

  /** Members in render order, from the index: O(members · log members), not O(document). */
  #members(id: GroupId, deep: boolean): readonly ElementId[] {
    this.#require(id);
    const editor = this.#host.editor;
    const records: ElementRecord[] = [];

    for (const groupId of deep ? this.#descendants(id) : [id]) {
      for (const elementId of this.#elementsOf.get(groupId) ?? []) {
        const element = editor.elements.get(elementId);

        if (element !== undefined) {
          records.push(element);
        }
      }
    }

    return records.sort(this.#dependencies.compare).map((element) => element.id);
  }

  #ancestors(elementId: ElementId): readonly GroupId[] {
    const element = this.#host.editor.elements.get(elementId);

    if (element === undefined) {
      throw new NotFoundError(`Element "${elementId}" does not exist.`);
    }

    const result: GroupId[] = [];
    let groupId = element.groupId;

    while (groupId !== undefined && !result.includes(groupId)) {
      result.push(groupId);
      groupId = this.#get(groupId)?.parentId;
    }

    return result;
  }

  #group(
    ids: readonly ElementId[],
    options: { readonly name?: string; readonly parentId?: GroupId },
  ): GroupId {
    if (options.parentId !== undefined) {
      this.#require(options.parentId);
    }

    const elementTargets = new Set<ElementId>();
    const groupTargets = new Set<GroupId>();

    for (const id of ids) {
      const chain = this.#ancestors(id);

      if (options.parentId === undefined) {
        const top = chain.at(-1);

        if (top === undefined) {
          elementTargets.add(id);
        } else {
          groupTargets.add(top);
        }

        continue;
      }

      const index = chain.indexOf(options.parentId);

      if (index < 0) {
        throw new ValidationError(`Element "${id}" is not inside group "${options.parentId}".`);
      }

      const child = chain[index - 1];

      if (child === undefined) {
        elementTargets.add(id);
      } else {
        groupTargets.add(child);
      }
    }

    if (elementTargets.size + groupTargets.size < 2) {
      throw new ValidationError('Grouping requires at least two elements or groups.');
    }

    return this.#host.editor.transact(
      (transaction) => {
        const groupId = transaction.groups.create({
          ...(options.name === undefined ? {} : { name: options.name }),
          ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
        });

        for (const id of elementTargets) {
          transaction.elements.update(id, { groupId });
        }

        for (const id of groupTargets) {
          transaction.groups.update(id, { parentId: groupId });
        }

        return groupId;
      },
      { label: 'Group' },
    );
  }

  #ungroup(groupId: GroupId): readonly ElementId[] {
    const group = this.#require(groupId);
    const members = this.#members(groupId, true);
    const direct = this.#members(groupId, false).flatMap((id) => {
      const element = this.#host.editor.elements.get(id);
      return element === undefined ? [] : [element];
    });
    const childGroups = this.#list().filter((child) => child.parentId === groupId);

    this.#host.editor.transact(
      (transaction) => {
        for (const element of direct) {
          transaction.elements.update(element.id, { groupId: group.parentId });
        }

        for (const child of childGroups) {
          transaction.groups.update(child.id, { parentId: group.parentId });
        }

        transaction.groups.delete(groupId);
      },
      { label: 'Ungroup' },
    );

    return members.map((id) => asElementId(id));
  }

  #update(id: GroupId, patch: GroupPatch): void {
    this.#require(id);
    this.#host.editor.transact((transaction) => transaction.groups.update(id, patch), {
      label: 'Update group',
    });
  }

  #delete(id: GroupId, members: 'keep' | 'delete'): void {
    if (members === 'keep') {
      this.#ungroup(id);
      return;
    }

    this.#require(id);
    const groups = this.#descendants(id);
    const elements = this.#members(id, true);
    this.#host.editor.transact(
      (transaction) => {
        for (const element of elements) {
          transaction.elements.delete(element);
        }

        for (const group of [...groups].reverse()) {
          if (transaction.groups.get(group) !== undefined) {
            transaction.groups.delete(group);
          }
        }
      },
      { label: 'Delete group' },
    );
  }

  #require(id: GroupId): GroupRecord {
    const group = this.#get(id);

    if (group === undefined) {
      throw new NotFoundError(`Group "${id}" does not exist.`);
    }

    return group;
  }
}
