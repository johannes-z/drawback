import { useActiveTool, useCommand, useEditor, useToolLocked, useTools } from '@drawback/react';
import type { ToolInfo } from '@drawback/core';
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { byOrder } from '../../lib/registry.js';
import { toolLabel } from '../../lib/tool-label.js';
import { groupFace, splitToolbar } from '../../lib/compact-layout.js';
import {
  IconButton,
  Island,
  MenuItems,
  Popover,
  handleRovingKeys,
  type MenuEntry,
} from '../../components/primitives.js';

const TOOL_ORDER: Readonly<Record<string, number>> = {
  'core.hand': 100,
  'core.select': 200,
  'core.rectangle': 300,
  'core.diamond': 310,
  'core.ellipse': 320,
  'core.arrow': 400,
  'core.line': 410,
  'core.freedraw': 500,
  'core.text': 510,
  'core.eraser': 600,
  'core.image': 900,
  'core.frame': 910,
  'core.laser': 920,
};

const GROUP_BREAKS = new Set([300, 400, 500, 600]);

/** Toolbar button with a menu of the less used tools; pressed while one of them is active. */
function ToolOverflow({ tools }: { readonly tools: readonly ToolInfo[] }): ReactNode {
  const editor = useEditor();
  const active = useActiveTool();
  const { t, compact } = useUi();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const entries: MenuEntry[] = tools.map((tool) => {
    return {
      id: tool.id,
      label: toolLabel(t, tool.id, undefined, tool.label),
      icon: tool.id,
      shortcut: tool.shortcuts[0],
      onSelect: () => editor.tools.activate(tool.id),
    };
  });

  return (
    <>
      <span
        ref={anchor}
        className="db-anchor"
      >
        <IconButton
          icon="more"
          label={t('toolbar.more')}
          pressed={open || tools.some((tool) => tool.id === active)}
          onClick={() => setOpen(!open)}
          testId="tool-overflow"
          className="db-tool"
        />
      </span>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        // The compact toolbar sits at the bottom edge.
        placement={compact ? 'top-end' : 'bottom-end'}
        label={t('toolbar.more')}
        role="menu"
        testId="tool-overflow-menu"
      >
        <MenuItems
          entries={entries}
          onDone={() => setOpen(false)}
        />
      </Popover>
    </>
  );
}

export interface ToolButtonProps {
  readonly id: string;
  /** Overrides the catalog label `tool.<id>`. */
  readonly label?: string;
  /** Used when the catalog has no `tool.<id>` entry (e.g. the tool definition's label). */
  readonly fallbackLabel?: string;
  readonly icon?: string;
  /** Primary shortcut, shown as the hint on the button. */
  readonly shortcut?: string;
  /** All shortcuts for the tooltip ("R or 2"); defaults to `shortcut`. */
  readonly shortcuts?: readonly string[];
  readonly showShortcut?: boolean;
}

export function ToolButton({
  id,
  label,
  fallbackLabel,
  icon,
  shortcut,
  shortcuts,
  showShortcut = true,
}: ToolButtonProps): ReactNode {
  const editor = useEditor();
  const active = useActiveTool();
  const { t, compact } = useUi();
  const name = toolLabel(t, id, label, fallbackLabel);
  return (
    <IconButton
      icon={icon ?? id}
      label={name}
      shortcut={shortcuts ?? shortcut}
      pressed={active === id}
      onClick={() => editor.tools.activate(id)}
      testId={`tool-${id}`}
      className="db-tool"
    >
      {/* Shortcut hints are a deliberate choice (unlike Excalidraw); keep them. See CLAUDE.md. */}
      {showShortcut && !compact && shortcut !== undefined && (
        <span className="db-tool-key">{shortcut}</span>
      )}
    </IconButton>
  );
}

/**
 * Compact toolbar button for related tools (shapes, lines), like Excalidraw on phones: it shows
 * the group's active or last used tool, and a tap activates that tool and opens a popover with
 * the others. Tapping it again while active toggles the popover.
 */
function ToolGroupButton({
  id,
  tools,
}: {
  readonly id: string;
  readonly tools: readonly ToolInfo[];
}): ReactNode {
  const editor = useEditor();
  const active = useActiveTool();
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState<string | undefined>(undefined);
  const anchor = useRef<HTMLSpanElement>(null);
  const members = tools.map((tool) => tool.id);
  const face = groupFace(members, active, last);
  const faceTool = tools.find((tool) => tool.id === face);
  const inGroup = members.includes(active);

  // Remember the group's tool once another tool takes over, so the button keeps showing it.
  if (inGroup && last !== active) {
    setLast(active);
  }

  if (face === undefined) {
    return null;
  }

  const label = toolLabel(t, face, undefined, faceTool?.label);
  return (
    <>
      <span
        ref={anchor}
        className="db-anchor"
      >
        <IconButton
          icon={face}
          label={label}
          pressed={inGroup}
          onClick={() => {
            if (active === face) {
              setOpen(!open);
            } else {
              editor.tools.activate(face);
              setOpen(true);
            }
          }}
          testId={`tool-group-${id}`}
          className="db-tool"
        />
      </span>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        placement="top-start"
        label={label}
        testId={`tool-group-${id}-menu`}
      >
        <div
          className="db-row db-tool-group"
          onKeyDown={(event) => handleRovingKeys(event, 'horizontal')}
        >
          {tools.map((tool) => (
            <IconButton
              key={tool.id}
              icon={tool.id}
              label={toolLabel(t, tool.id, undefined, tool.label)}
              pressed={active === tool.id}
              onClick={() => {
                editor.tools.activate(tool.id);
                setOpen(false);
              }}
              testId={`tool-${tool.id}`}
              className="db-tool"
            />
          ))}
        </div>
      </Popover>
    </>
  );
}

export function ToolLockButton(): ReactNode {
  const locked = useToolLocked();
  const lock = useCommand('core.tool.toggleLock');
  const { t } = useUi();
  return (
    <IconButton
      icon={locked ? 'lock' : 'unlock'}
      label={t('toolbar.lock')}
      shortcut={lock.shortcuts}
      pressed={locked}
      onClick={() => lock.run()}
      testId="tool-lock"
    />
  );
}

export interface ToolbarProps {
  readonly start?: ReactNode;
  readonly end?: ReactNode;
  /** Widest the regular toolbar may be; past it, its last tools move into the "more tools" menu. */
  readonly maxWidth?: number;
  /** How much wider than `maxWidth` the toolbar still is with its fewest tools; 0 once it fits. */
  readonly onShortfall?: (shortfall: number) => void;
}

const outerWidth = (element: Element | null, gap: number): number => {
  if (element === null) {
    return 0;
  }

  const style = getComputedStyle(element);
  return (
    element.getBoundingClientRect().width +
    Number.parseFloat(style.marginLeft) +
    Number.parseFloat(style.marginRight) +
    gap
  );
};

/** Tools in fixed group order plus custom items by `order`; arrow keys move between them. */
export function Toolbar({ start, end, maxWidth, onShortfall }: ToolbarProps): ReactNode {
  const tools = useTools();
  const { t, registry, isHidden, compact } = useUi();
  const available = tools.filter((tool) => tool.available && !isHidden(`tool:${tool.id}`));
  const ordered = byOrder(
    available.map((tool, index) => ({
      id: tool.id,
      order: TOOL_ORDER[tool.id] ?? 800 + index,
      tool,
    })),
  );
  const [collapse, setCollapse] = useState(0);
  const fitting = !compact && maxWidth !== undefined;
  const split = splitToolbar(ordered, compact, fitting ? collapse : 0);
  const items = useRef<HTMLDivElement>(null);

  // Measured before paint, one tool at a time, so the row never shows wrapped or cut off.
  useLayoutEffect(() => {
    const row = items.current;
    const island = row?.parentElement;

    if (!fitting || row === null || island === null || island === undefined) {
      return;
    }

    const width = island.getBoundingClientRect().width;

    if (width > maxWidth) {
      if (split.collapsible > 0) {
        setCollapse(collapse + 1);
      } else {
        onShortfall?.(Math.ceil(width - maxWidth));
      }

      return;
    }

    onShortfall?.(0);
    const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
    // A tool coming back may bring a group separator with it.
    const step =
      outerWidth(row.querySelector('.db-tool'), gap) +
      outerWidth(row.querySelector('.db-separator'), gap);

    if (collapse > 0 && width + step <= maxWidth) {
      setCollapse(collapse - 1);
    }
  });
  const overflow = split.overflow.map((entry) => entry.tool);
  const entries = byOrder([
    ...split.slots.map((slot, index) => {
      // Compact keeps the phone order; custom items still sort after the tools.
      if (slot.kind === 'group') {
        return {
          id: `group:${slot.id}`,
          order: index,
          render: () => (
            <ToolGroupButton
              id={slot.id}
              tools={slot.tools.map((entry) => entry.tool)}
            />
          ),
        };
      }

      const { tool } = slot.tool;
      return {
        id: tool.id,
        order: compact ? index : slot.tool.order,
        render: () => (
          <ToolButton
            id={tool.id}
            {...(tool.label === undefined ? {} : { fallbackLabel: tool.label })}
            {...(tool.shortcuts[0] === undefined
              ? {}
              : { shortcut: tool.shortcuts[0], shortcuts: tool.shortcuts })}
          />
        ),
      };
    }),
    ...registry.toolbar.list().filter((item) => !isHidden(`toolbar:${item.id}`)),
  ]);
  let previousOrder = 0;
  return (
    <Island
      className="db-toolbar"
      label={t('toolbar.label')}
      role="toolbar"
      testId="toolbar"
    >
      <div
        ref={items}
        className="db-toolbar-items"
        onKeyDown={(event) => handleRovingKeys(event, 'horizontal')}
      >
        {start}
        {!compact && !isHidden('toolLock') && (
          <>
            <ToolLockButton />
            <div className="db-separator db-vertical" />
          </>
        )}
        {entries.map((entry) => {
          // The compact toolbar is a single short row without group separators.
          const breakBefore =
            !compact &&
            [...GROUP_BREAKS].some((limit) => previousOrder < limit && entry.order >= limit);
          previousOrder = entry.order;
          return (
            <Fragment key={entry.id}>
              {breakBefore && <div className="db-separator db-vertical" />}
              {entry.render()}
            </Fragment>
          );
        })}
        {end}
        {overflow.length > 0 && (
          <>
            {!compact && <div className="db-separator db-vertical" />}
            <ToolOverflow tools={overflow} />
          </>
        )}
      </div>
    </Island>
  );
}
