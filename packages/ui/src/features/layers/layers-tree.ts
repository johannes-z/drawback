import type {
  AnyEditor,
  ElementId,
  ElementRecord,
  GroupId,
  GroupRecord,
  LayerId,
  LayerRecord,
} from '@drawback/core';

interface RowBase {
  /** Stable key, also used for expansion state. */
  readonly key: string;
  readonly depth: number;
  readonly expandable: boolean;
  readonly expanded: boolean;
}

export interface LayerRow extends RowBase {
  readonly kind: 'layer';
  readonly record: LayerRecord;
  readonly active: boolean;
}

export interface GroupRow extends RowBase {
  readonly kind: 'group';
  readonly record: GroupRecord;
  readonly layerId: LayerId;
  readonly members: readonly ElementId[];
}

export interface ElementRow extends RowBase {
  readonly kind: 'element';
  readonly record: ElementRecord;
  readonly label: string;
  readonly icon: string;
}

export type TreeRow = LayerRow | GroupRow | ElementRow;

export interface LayerTreeSource {
  readonly layers: readonly {
    readonly layer: LayerRecord;
    readonly children: readonly LayerTreeSourceNode[];
  }[];
  readonly activeLayer: LayerId | undefined;
  /** Elements of a layer from top to bottom. */
  elementsOf(layerId: LayerId): readonly ElementRecord[];
  /** Group chain of an element, innermost first. */
  groupsOf(elementId: ElementId): readonly GroupId[];
  group(id: GroupId): GroupRecord | undefined;
  describe(element: ElementRecord): { readonly label: string; readonly icon: string };
}

export interface LayerTreeSourceNode {
  readonly layer: LayerRecord;
  readonly children: readonly LayerTreeSourceNode[];
}

export interface BuildOptions {
  /** Keys of expanded rows; layers are expanded unless listed in `collapsed`. */
  readonly expanded: ReadonlySet<string>;
  readonly collapsed: ReadonlySet<string>;
  /** Case-insensitive name filter; matching rows and their parents stay visible and expanded. */
  readonly query?: string;
  readonly type?: string;
}

type RowData<Row> = Row extends TreeRow ? Omit<Row, 'depth' | 'expanded' | 'expandable'> : never;

interface Node {
  readonly row: RowData<TreeRow>;
  readonly children: Node[];
  readonly matches: boolean;
  /** Has element rows that were not built because the layer is collapsed. */
  readonly hasMore?: boolean;
}

export const layerKey = (id: LayerId): string => `layer:${id}`;
export const groupKey = (layerId: LayerId, id: GroupId): string => `group:${layerId}:${id}`;
export const elementKey = (id: ElementId): string => `element:${id}`;

/**
 * Flattens layers (top layer first), groups and elements (topmost first) into visible rows.
 * A group appears in each layer that holds some of its members, at its topmost member.
 */
export function buildLayerRows(source: LayerTreeSource, options: BuildOptions): TreeRow[] {
  const query = options.query?.trim().toLowerCase() ?? '';
  const filtering = query !== '' || options.type !== undefined;
  const matchesText = (text: string | undefined): boolean =>
    query === '' || (text ?? '').toLowerCase().includes(query);

  const buildLayer = (node: LayerTreeSourceNode): Node => {
    const layer = node.layer;
    const children: Node[] = [...node.children].reverse().map(buildLayer);
    const groupNodes = new Map<GroupId, Node & { readonly members: ElementId[] }>();
    // A collapsed layer shows no element rows: skip describing its elements unless searching.
    const skipElements = !filtering && options.collapsed.has(layerKey(layer.id));
    const elements = skipElements ? [] : source.elementsOf(layer.id);

    for (const element of elements) {
      const description = source.describe(element);
      const matches =
        matchesText(description.label) &&
        (options.type === undefined || element.type === options.type);
      let parent: Node[] = children;
      const chain = [...source.groupsOf(element.id)].reverse();

      for (const groupId of chain) {
        let groupNode = groupNodes.get(groupId);

        if (groupNode === undefined) {
          const record = source.group(groupId);

          if (record === undefined) {
            continue;
          }

          const members: ElementId[] = [];
          const created = {
            row: {
              kind: 'group' as const,
              key: groupKey(layer.id, groupId),
              record,
              layerId: layer.id,
              members,
            },
            children: [],
            matches: query !== '' && matchesText(record.name),
            members,
          };
          groupNodes.set(groupId, created);
          parent.push(created);
          groupNode = created;
        }

        groupNode.members.push(element.id);
        parent = groupNode.children;
      }

      parent.push({
        row: {
          kind: 'element',
          key: elementKey(element.id),
          record: element,
          label: description.label,
          icon: description.icon,
        },
        children: [],
        matches,
      });
    }

    return {
      row: {
        kind: 'layer',
        key: layerKey(layer.id),
        record: layer,
        active: layer.id === source.activeLayer,
      },
      children,
      matches: query !== '' && options.type === undefined && matchesText(layer.name),
      ...(skipElements && source.elementsOf(layer.id).length > 0 ? { hasMore: true } : {}),
    };
  };

  const visible = (node: Node): boolean =>
    !filtering || node.matches || node.children.some(visible);

  const rows: TreeRow[] = [];
  const flatten = (node: Node, depth: number): void => {
    if (!visible(node)) {
      return;
    }

    const expandable = node.children.length > 0 || node.hasMore === true;
    const key = node.row.key;
    const expanded =
      expandable &&
      (filtering ||
        (node.row.kind === 'layer' ? !options.collapsed.has(key) : options.expanded.has(key)));
    rows.push({ ...node.row, depth, expandable, expanded } as TreeRow);

    if (expanded) {
      for (const child of node.children) {
        flatten(child, depth + 1);
      }
    }
  };

  for (const node of [...source.layers].reverse().map(buildLayer)) {
    flatten(node, 0);
  }

  return rows;
}

/** Index range of rows to render for a scroll position (inclusive start, exclusive end). */
export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  count: number,
  overscan = 6,
): { readonly start: number; readonly end: number } {
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan);
  return { start, end: Math.max(start, end) };
}

/** Tree source backed by the public editor API. */
export function editorTreeSource(editor: AnyEditor): LayerTreeSource {
  // Built per layer on first use, so collapsed layers cost nothing.
  const byLayer = new Map<string, readonly ElementRecord[]>();

  return {
    layers: editor.layers.tree(),
    activeLayer: editor.layers.active(),
    elementsOf: (layerId) => {
      let elements = byLayer.get(layerId);

      if (elements === undefined) {
        elements = [
          ...editor.elements.inRenderOrder({ layerId: layerId as never, includeHidden: true }),
        ].reverse();
        byLayer.set(layerId, elements);
      }

      return elements;
    },
    groupsOf: (elementId) => editor.groups.ancestors(elementId),
    group: (id) => editor.groups.get(id),
    describe: (element) =>
      editor.elements.describe(element.id) ?? { label: element.type, icon: 'element' },
  };
}
