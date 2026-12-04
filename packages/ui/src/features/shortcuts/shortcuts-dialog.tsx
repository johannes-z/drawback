import { useEditor } from '@drawback/react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { CANVAS_PROPERTIES_COMMAND } from '../../lib/commands.js';
import { isShownShortcut } from '../../lib/keyboard-layout.js';
import { useUi } from '../../stores/ui-context.js';

import { Dialog, shortcutKeys } from '../../components/primitives.js';

const ARROWS = '←↑→↓';
const ARROW_KEYS = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];

/** Built-in commands listed under "View" instead of "Editor". */
const VIEW_COMMANDS: ReadonlySet<string> = new Set([
  'core.zoomIn',
  'core.zoomOut',
  'core.resetZoom',
  'core.zoomToFit',
  'core.zoomToSelection',
  'core.zen.toggle',
  'core.view.toggle',
  'core.grid.toggle',
  'core.snapping.toggle',
  'core.snapping.objects.toggle',
  CANVAS_PROPERTIES_COMMAND,
]);

/** Replaces the four arrow keys with one `←↑→↓` entry per modifier combination. */
function compactArrows(keys: readonly string[]): string[] {
  const result: string[] = [];

  for (const key of keys) {
    const arrow = ARROW_KEYS.find((name) => key.endsWith(name));
    const prefix = arrow === undefined ? '' : key.slice(0, -arrow.length);

    if (arrow === undefined || !ARROW_KEYS.every((name) => keys.includes(prefix + name))) {
      result.push(key);
    } else if (!result.includes(prefix + ARROWS)) {
      result.push(prefix + ARROWS);
    }
  }

  return result;
}

interface ShortcutEntry {
  readonly id: string;
  readonly label: string;
  readonly keys: readonly string[];
}

/** Searchable list of tool shortcuts and keymap bindings with command labels. */
export function ShortcutsDialog(): ReactNode {
  const { t, isOpen, setOpen } = useUi();
  return (
    <Dialog
      open={isOpen('shortcuts')}
      onClose={() => setOpen('shortcuts', false)}
      title={t('shortcuts.title')}
      testId="shortcuts-dialog"
      wide
    >
      <ShortcutsList />
    </Dialog>
  );
}

/** Keeps the dialog's size (and scrollbar) while a search shortens the list. */
function holdSize(body: HTMLElement | null, hold: boolean): void {
  if (body !== null) {
    body.style.overflowY = hold && body.scrollHeight > body.clientHeight ? 'scroll' : '';
    body.style.flexBasis = hold ? `${body.getBoundingClientRect().height}px` : '';
  }
}

function ShortcutsList(): ReactNode {
  const editor = useEditor();
  const { t, compact } = useUi();
  const [query, setQuery] = useState('');
  const columns = useMemo(() => {
    const sections = new Map<string, ShortcutEntry[]>();
    const add = (title: string, entry: ShortcutEntry): void => {
      sections.set(title, [...(sections.get(title) ?? []), entry]);
    };

    for (const tool of editor.tools.list()) {
      if (tool.shortcuts.length > 0) {
        const translated = t(`tool.${tool.id}`);
        const label = translated === `tool.${tool.id}` ? (tool.label ?? tool.id) : translated;
        add(t('shortcuts.tools'), { id: tool.id, label, keys: tool.shortcuts });
      }
    }

    const commands = new Map(editor.commands.list().map((command) => [command.id, command]));

    for (const id of new Set(editor.input.keymap.list().map((binding) => binding.commandId))) {
      const command = commands.get(id);

      // Tool keys are already listed per tool above.
      if (command?.label !== undefined && id !== 'core.tool.activate') {
        const title = VIEW_COMMANDS.has(id)
          ? 'shortcuts.view'
          : /^(core|ui)\./.test(id)
            ? 'shortcuts.commands'
            : 'shortcuts.other';
        const translated = t(`command.${id}`);
        add(command.category ?? t(title), {
          id,
          label: translated === `command.${id}` ? command.label : translated,
          keys: editor.commands.shortcutsFor(id),
        });
      }
    }

    // Each section goes to the shorter column.
    const layout = [0, 1].map(() => ({
      rows: 0,
      sections: [] as { title: string; entries: ShortcutEntry[] }[],
    }));

    for (const [title, entries] of sections) {
      const column = layout.reduce((best, next) => (next.rows < best.rows ? next : best));
      column.rows += entries.length;
      column.sections.push({ title, entries });
    }

    return layout.map((column) => column.sections);
  }, [editor, t]);
  const needle = query.trim().toLowerCase();
  const shown = columns.map((sections) =>
    sections
      .map(({ title, entries }) => ({
        title,
        entries: entries.filter((entry) => entry.label.toLowerCase().includes(needle)),
      }))
      .filter((section) => section.entries.length > 0),
  );

  return (
    <>
      <label className="db-search">
        <input
          type="search"
          placeholder={t('shortcuts.search')}
          aria-label={t('shortcuts.search')}
          value={query}
          data-testid="shortcuts-search"
          // On phones, focusing the field would open the keyboard over the list.
          data-autofocus={compact ? undefined : true}
          onChange={(event) => {
            const value = event.target.value;

            if ((query === '') !== (value === '')) {
              holdSize(event.target.closest<HTMLElement>('.db-dialog-body'), value !== '');
            }

            setQuery(value);
          }}
        />
      </label>
      {shown.flat().length === 0 && <p className="db-caption">{t('layers.noMatches')}</p>}
      <div className="db-shortcuts">
        {shown.map((sections, column) => (
          <div key={column}>
            {sections.map((section) => (
              <section key={section.title}>
                <h3>{section.title}</h3>
                <dl>
                  {section.entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="db-shortcut-row"
                      data-testid={`shortcut-${entry.id}`}
                    >
                      <dt>{entry.label}</dt>
                      <dd>
                        {compactArrows(entry.keys.filter(isShownShortcut)).map(
                          (shortcut, index) => (
                            <Fragment key={shortcut}>
                              {index > 0 && <span>{t('shortcut.or').trim()}</span>}
                              <span className="db-shortcut-keys">
                                {shortcutKeys(shortcut).map((key) => (
                                  <kbd key={key}>{key}</kbd>
                                ))}
                              </span>
                            </Fragment>
                          ),
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
