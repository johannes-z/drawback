import { useEditor } from '@drawback/react';
import { useMemo, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';

import { Dialog, formatShortcut } from '../../components/primitives.js';

const ARROWS = '←↑→↓';
const ARROW_KEYS = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];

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

/** Searchable list of tool shortcuts and keymap bindings with command labels. */
export function ShortcutsDialog(): ReactNode {
  const editor = useEditor();
  const { t, isOpen, setOpen } = useUi();
  const [query, setQuery] = useState('');
  const open = isOpen('shortcuts');
  const sections = useMemo(() => {
    if (!open) {
      return [];
    }

    const tools = editor.tools
      .list()
      .filter((tool) => tool.shortcuts.length > 0)
      .map((tool) => {
        const translated = t(`tool.${tool.id}`);
        return {
          id: tool.id,
          label: translated === `tool.${tool.id}` ? (tool.label ?? tool.id) : translated,
          keys: tool.shortcuts,
        };
      });
    const commands = new Map<string, { id: string; label: string; keys: string[] }>();

    for (const binding of editor.input.keymap.list()) {
      const label = editor.commands.label(binding.commandId);

      // Tool keys are already listed per tool above.
      if (label === undefined || binding.commandId === 'core.tool.activate') {
        continue;
      }

      const entry = commands.get(binding.commandId) ?? { id: binding.commandId, label, keys: [] };

      if (!entry.keys.includes(binding.shortcut)) {
        entry.keys.push(binding.shortcut);
      }

      commands.set(binding.commandId, entry);
    }

    const needle = query.trim().toLowerCase();
    const filter = <Entry extends { label: string }>(entries: readonly Entry[]) =>
      entries.filter((entry) => needle === '' || entry.label.toLowerCase().includes(needle));
    return [
      { title: t('shortcuts.tools'), entries: filter(tools) },
      { title: t('shortcuts.commands'), entries: filter([...commands.values()]) },
    ];
  }, [editor, open, query, t]);

  return (
    <Dialog
      open={open}
      onClose={() => setOpen('shortcuts', false)}
      title={t('shortcuts.title')}
      testId="shortcuts-dialog"
      wide
    >
      <label className="nx-search">
        <input
          type="search"
          placeholder={t('shortcuts.search')}
          aria-label={t('shortcuts.search')}
          value={query}
          data-testid="shortcuts-search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="nx-shortcuts">
        {sections.map((section) => (
          <section key={section.title}>
            <h3 className="nx-section-title">{section.title}</h3>
            <dl>
              {section.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="nx-shortcut-row"
                >
                  <dt>{entry.label}</dt>
                  <dd>
                    {compactArrows(entry.keys).map((key) => (
                      <kbd key={key}>{formatShortcut(key)}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
