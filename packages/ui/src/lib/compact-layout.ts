/**
 * Compact (phone) layout rules. Pure so they can be unit tested; the editor measures its root and
 * feeds the size in.
 */

/** Editors at most this wide use the compact layout. */
export const COMPACT_MAX_WIDTH = 640;
/** Touch editors at most this tall (phones in landscape) use it too. */
export const COMPACT_MAX_HEIGHT = 500;

export interface LayoutSize {
  readonly width: number;
  readonly height: number;
  /** Whether the primary pointer is coarse (touch). */
  readonly coarsePointer: boolean;
}

/**
 * Narrow editors, and short ones on touch devices, are compact. Short editors with a mouse (an
 * embed in a desktop page) keep the regular layout, which only needs width.
 */
export function isCompactLayout({ width, height, coarsePointer }: LayoutSize): boolean {
  if (width <= 0 || height <= 0) {
    // Not laid out yet (hidden or detached): keep the regular layout.
    return false;
  }

  return width <= COMPACT_MAX_WIDTH || (coarsePointer && height <= COMPACT_MAX_HEIGHT);
}

/** Panels shown as the bottom sheet in the compact layout; only one is open at a time. */
const SHEET_PANELS: readonly string[] = ['layers', 'properties'];

/**
 * The open panel set after opening or closing `panel`. In the compact layout, opening a sheet
 * panel closes the other sheet panels, since they share the same space.
 */
export function nextOpenPanels<P extends string>(
  current: ReadonlySet<P>,
  panel: P,
  open: boolean,
  compact: boolean,
): ReadonlySet<P> {
  const exclusive = compact && open && SHEET_PANELS.includes(panel);

  if (current.has(panel) === open && !(exclusive && hasOtherSheet(current, panel))) {
    return current;
  }

  const next = new Set(current);

  if (open) {
    next.add(panel);
  } else {
    next.delete(panel);
  }

  if (exclusive) {
    for (const other of current) {
      if (other !== panel && SHEET_PANELS.includes(other)) {
        next.delete(other);
      }
    }
  }

  return next;
}

/** The open panel set without sheet panels (on entering the compact layout). */
export function withoutSheets<P extends string>(current: ReadonlySet<P>): ReadonlySet<P> {
  if (![...current].some((panel) => SHEET_PANELS.includes(panel))) {
    return current;
  }

  return new Set([...current].filter((panel) => !SHEET_PANELS.includes(panel)));
}

function hasOtherSheet(current: ReadonlySet<string>, panel: string): boolean {
  return [...current].some((other) => other !== panel && SHEET_PANELS.includes(other));
}

/**
 * Compact toolbar slots, in order (like Excalidraw on phones). A slot is one tool or a group of
 * related tools that share a button: it shows the group's last used tool and opens a popover with
 * the others. Every tool not listed here goes into the "more tools" menu.
 */
const COMPACT_TOOLBAR: readonly (string | ToolGroupSpec)[] = [
  'core.hand',
  'core.select',
  'core.freedraw',
  'core.eraser',
  { id: 'shapes', tools: ['core.rectangle', 'core.diamond', 'core.ellipse'] },
  { id: 'linear', tools: ['core.arrow', 'core.line'] },
];

export interface ToolGroupSpec {
  readonly id: string;
  readonly tools: readonly string[];
}

/** Tools ordered at or after this go into the regular toolbar's "more tools" menu. */
const OVERFLOW_ORDER = 900;
/** Too narrow even for this many tools, the editor takes the compact layout instead. */
const MIN_REGULAR_TOOLS = 3;

export type ToolbarSlot<T> =
  | { readonly kind: 'tool'; readonly tool: T }
  | { readonly kind: 'group'; readonly id: string; readonly tools: readonly T[] };

/**
 * Splits ordered toolbar tools into toolbar slots and the "more tools" menu. The regular toolbar
 * shows every tool ordered below `OVERFLOW_ORDER` as its own button, except the last `collapse` of
 * them (down to `MIN_REGULAR_TOOLS`), which lead the menu where the row is too narrow; `collapsible`
 * says how many more could go. The compact one follows `COMPACT_TOOLBAR`, where a group with a
 * single available tool becomes a plain button and an empty one disappears. Both keep the input
 * order in the menu.
 */
export function splitToolbar<T extends { readonly id: string; readonly order: number }>(
  tools: readonly T[],
  compact: boolean,
  collapse = 0,
): {
  readonly slots: readonly ToolbarSlot<T>[];
  readonly overflow: readonly T[];
  readonly collapsible: number;
} {
  if (!compact) {
    const own = tools.filter((tool) => tool.order < OVERFLOW_ORDER);
    const kept = Math.min(MIN_REGULAR_TOOLS, own.length);
    const shown = own.slice(0, Math.max(own.length - collapse, kept));
    return {
      slots: shown.map((tool) => ({ kind: 'tool', tool })),
      overflow: [
        ...own.slice(shown.length),
        ...tools.filter((tool) => tool.order >= OVERFLOW_ORDER),
      ],
      collapsible: shown.length - kept,
    };
  }

  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  const placed = new Set<string>();
  const slots: ToolbarSlot<T>[] = [];

  for (const spec of COMPACT_TOOLBAR) {
    const ids = typeof spec === 'string' ? [spec] : spec.tools;
    const members = ids.flatMap((id) => byId.get(id) ?? []);
    members.forEach((tool) => placed.add(tool.id));

    const [first] = members;

    if (first !== undefined && (members.length === 1 || typeof spec === 'string')) {
      slots.push({ kind: 'tool', tool: first });
    } else if (members.length > 1 && typeof spec !== 'string') {
      slots.push({ kind: 'group', id: spec.id, tools: members });
    }
  }

  return { slots, overflow: tools.filter((tool) => !placed.has(tool.id)), collapsible: 0 };
}

/**
 * The tool a group button shows: the active tool when it belongs to the group, else the one used
 * last, else the group's first.
 */
export function groupFace(
  members: readonly string[],
  active: string | undefined,
  last: string | undefined,
): string | undefined {
  if (active !== undefined && members.includes(active)) {
    return active;
  }

  return last !== undefined && members.includes(last) ? last : members[0];
}
