import { useActiveTool, useCommand, useEditor, useToolLocked, useTools } from '@drawback/react';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { byOrder } from '../../lib/registry.js';
import {
  IconButton,
  Island,
  MenuItems,
  Popover,
  cx,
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
  'core.image': 520,
  'core.eraser': 600,
  'core.frame': 690,
  'core.laser': 700,
};

const GROUP_BREAKS = new Set([300, 400, 500, 600]);

/** Tools listed in the toolbar's "more tools" menu instead of as buttons (like Excalidraw). */
const OVERFLOW_TOOLS: ReadonlySet<string> = new Set(['core.image', 'core.frame', 'core.laser']);

type ToolInfo = ReturnType<typeof useTools>[number];

/** Toolbar button with a menu of the less used tools; pressed while one of them is active. */
function ToolOverflow({ tools }: { readonly tools: readonly ToolInfo[] }): ReactNode {
  const editor = useEditor();
  const active = useActiveTool();
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const entries: MenuEntry[] = tools.map((tool) => {
    const translated = t(`tool.${tool.id}`);
    return {
      id: tool.id,
      label: translated === `tool.${tool.id}` ? (tool.label ?? tool.id) : translated,
      icon: tool.id,
      shortcut: tool.shortcuts[0],
      onSelect: () => editor.tools.activate(tool.id),
    };
  });
  return (
    <>
      <span
        ref={anchor}
        className="nx-anchor"
      >
        <IconButton
          icon="more"
          label={t('toolbar.more')}
          pressed={open || tools.some((tool) => tool.id === active)}
          onClick={() => setOpen(!open)}
          testId="tool-overflow"
          className="nx-tool"
        />
      </span>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        placement="bottom-end"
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
  const { t } = useUi();
  const translated = t(`tool.${id}`);
  const name = label ?? (translated === `tool.${id}` ? (fallbackLabel ?? id) : translated);
  return (
    <IconButton
      icon={icon ?? id}
      label={name}
      shortcut={shortcuts ?? shortcut}
      pressed={active === id}
      onClick={() => editor.tools.activate(id)}
      testId={`tool-${id}`}
      className="nx-tool"
    >
      {/* Shortcut hints are a deliberate choice (unlike Excalidraw); keep them. See CLAUDE.md. */}
      {showShortcut && shortcut !== undefined && <span className="nx-tool-key">{shortcut}</span>}
    </IconButton>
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
}

/**
 * Available tools in a fixed group order (unknown custom tools after the built-ins), plus
 * registered toolbar items placed by `order`. Arrow keys move between buttons.
 */
export function Toolbar({ start, end }: ToolbarProps): ReactNode {
  const tools = useTools();
  const { t, registry, isHidden } = useUi();
  const available = tools.filter((tool) => tool.available && !isHidden(`tool:${tool.id}`));
  const visible = available.filter((tool) => !OVERFLOW_TOOLS.has(tool.id));
  const overflow = available.filter((tool) => OVERFLOW_TOOLS.has(tool.id));
  const entries = byOrder([
    ...visible.map((tool, index) => ({
      id: tool.id,
      order: TOOL_ORDER[tool.id] ?? 800 + index,
      render: () => (
        <ToolButton
          id={tool.id}
          {...(tool.label === undefined ? {} : { fallbackLabel: tool.label })}
          {...(tool.shortcuts[0] === undefined
            ? {}
            : { shortcut: tool.shortcuts[0], shortcuts: tool.shortcuts })}
        />
      ),
    })),
    ...registry.toolbar.list().filter((item) => !isHidden(`toolbar:${item.id}`)),
  ]);
  let previousOrder = 0;
  return (
    <Island
      className="nx-toolbar"
      label={t('toolbar.label')}
      role="toolbar"
      testId="toolbar"
    >
      <div
        className="nx-toolbar-items"
        onKeyDown={(event) => handleRovingKeys(event, 'horizontal')}
      >
        {start}
        {!isHidden('toolLock') && <ToolLockButton />}
        <div className="nx-separator nx-vertical" />
        {entries.map((entry) => {
          const breakBefore = [...GROUP_BREAKS].some(
            (limit) => previousOrder < limit && entry.order >= limit,
          );
          previousOrder = entry.order;
          return (
            <Fragment key={entry.id}>
              {breakBefore && <div className={cx('nx-separator', 'nx-vertical')} />}
              {entry.render()}
            </Fragment>
          );
        })}
        {end}
        {overflow.length > 0 && (
          <>
            <div className="nx-separator nx-vertical" />
            <ToolOverflow tools={overflow} />
          </>
        )}
      </div>
    </Island>
  );
}
