import type { AnyEditor, FontCategory, FontDescriptor, FontId } from '@drawback/core';
import { useEditor, useEditorValue } from '@drawback/react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { Icon } from '../icons.js';
import { Choice, Popover, cx } from '../primitives.js';

/** The three quick picks next to the font picker, like Excalidraw's. */
export const QUICK_FONTS: readonly { readonly id: FontId; readonly icon: string }[] = [
  { id: 'core.hand', icon: 'fontHand' },
  { id: 'core.sans', icon: 'fontSans' },
  { id: 'core.mono', icon: 'fontMono' },
];

const CATEGORY_ICONS: Readonly<Record<FontCategory, string>> = {
  sans: 'fontSans',
  serif: 'fontSerif',
  mono: 'fontMono',
  hand: 'fontHand',
  display: 'fontDisplay',
};

type Translate = ReturnType<typeof useUi>['t'];

/** Role name of a built-in id ("Hand-drawn"), else the font's own name. */
export function fontRoleLabel(editor: AnyEditor, t: Translate, id: FontId): string {
  const translated = t(`font.${id}`);
  return translated === `font.${id}` ? fontName(editor.fonts.get(id), t, id) : translated;
}

/** The font's own name ("Inter"), falling back to the role name for system stacks. */
function fontName(font: FontDescriptor | undefined, t: Translate, id: FontId): string {
  if (font?.label !== undefined) {
    return font.label;
  }

  const translated = t(`font.${id}`);
  return translated === `font.${id}` ? (font?.family ?? id) : translated;
}

function previewFont(editor: AnyEditor, id: FontId): string {
  return editor.fonts.css({ family: id, size: 15, weight: 400, style: 'normal' });
}

interface PickerEntry {
  readonly id: FontId;
  readonly label: string;
  readonly icon: string;
  readonly section: 'scene' | 'available';
}

export interface FontPickerProps {
  /** Current font; `undefined` when mixed. */
  readonly value: FontId | undefined;
  readonly onChange: (id: FontId) => void;
}

/**
 * Searchable list of every registered font, with the fonts the document uses first. Each name
 * is drawn in its own font. Arrow keys move, Enter picks.
 */
export function FontPicker({ value, onChange }: FontPickerProps): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const listId = useId();
  const [query, setQuery] = useState('');
  // The row the arrow keys moved to; `undefined` starts on the current font (or the first match).
  const [activeId, setActiveId] = useState<FontId | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const fonts = useEditorValue((current) => current.fonts.list(), { events: ['font.status'] });
  const used = useEditorValue((current) => current.fonts.used(), {
    events: ['document.change', 'document.load'],
    equals: (left, right) =>
      left.length === right.length && left.every((id, index) => id === right[index]),
  });

  // Load every listed font so the names render in their own faces.
  useEffect(() => {
    void editor.fonts.load(fonts.map((font) => font.id));
  }, [editor, fonts]);

  const entries = useMemo((): readonly PickerEntry[] => {
    const needle = query.trim().toLocaleLowerCase();
    const inScene = new Set(used);
    const all = fonts.map((font): PickerEntry => ({
      id: font.id,
      label: fontName(font, t, font.id),
      icon: CATEGORY_ICONS[font.category ?? 'sans'],
      section: inScene.has(font.id) ? 'scene' : 'available',
    }));
    const matches = all.filter(
      (entry) => needle === '' || entry.label.toLocaleLowerCase().includes(needle),
    );
    const byLabel = (left: PickerEntry, right: PickerEntry) =>
      left.label.localeCompare(right.label);
    return [
      ...matches.filter((entry) => entry.section === 'scene').sort(byLabel),
      ...matches.filter((entry) => entry.section === 'available').sort(byLabel),
    ];
  }, [fonts, used, query, t]);

  const moved = entries.findIndex((entry) => entry.id === activeId);
  const current = entries.findIndex((entry) => entry.id === value);
  const active = moved >= 0 ? moved : query === '' && current >= 0 ? current : 0;
  const activate = (index: number): void => {
    setActiveId(entries[index]?.id);
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${index}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  };
  // Brings the current font into view when the list mounts.
  const revealCurrent = useCallback((node: HTMLDivElement | null) => {
    node?.scrollIntoView({ block: 'nearest' });
  }, []);

  const optionId = (index: number) => `${listId}-${index}`;
  const sections = [
    { id: 'scene', title: t('font.inScene') },
    { id: 'available', title: t('font.available') },
  ] as const;

  return (
    <div
      className="db-font-picker"
      data-testid="font-picker-panel"
    >
      <label className="db-font-search">
        <Icon name="search" />
        <input
          type="search"
          value={query}
          placeholder={t('font.search')}
          aria-label={t('font.search')}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={entries.length === 0 ? undefined : optionId(active)}
          data-autofocus=""
          data-testid="font-search"
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveId(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;

              if (entries.length > 0) {
                activate((active + step + entries.length) % entries.length);
              }
            } else if (event.key === 'Enter') {
              const entry = entries[active];

              if (entry !== undefined) {
                event.preventDefault();
                onChange(entry.id);
              }
            }
          }}
        />
      </label>
      <div
        ref={list}
        id={listId}
        className="db-font-list"
        role="listbox"
        aria-label={t('properties.fontFamily')}
      >
        {entries.length === 0 && <p className="db-font-empty">{t('font.none')}</p>}
        {sections.map((section) => {
          const items = entries
            .map((entry, index) => ({ entry, index }))
            .filter(({ entry }) => entry.section === section.id);

          if (items.length === 0) {
            return null;
          }

          return (
            <div
              key={section.id}
              role="group"
              aria-label={section.title}
            >
              <div
                className="db-font-section"
                aria-hidden
              >
                {section.title}
              </div>
              {items.map(({ entry, index }) => (
                <div
                  key={entry.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={entry.id === value}
                  className={cx(
                    'db-font-option',
                    index === active && 'db-active',
                    entry.id === value && 'db-selected',
                  )}
                  data-index={index}
                  data-testid={`font-option-${entry.id}`}
                  ref={entry.id === value ? revealCurrent : undefined}
                  onPointerMove={() => {
                    if (index !== active) {
                      setActiveId(entry.id);
                    }
                  }}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => onChange(entry.id)}
                >
                  <Icon name={entry.icon} />
                  <span style={{ font: previewFont(editor, entry.id) }}>{entry.label}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface FontFamilyFieldProps {
  readonly value: FontId | undefined;
  readonly onChange: (id: FontId) => void;
  readonly testId?: string;
}

/**
 * Quick picks for the hand-drawn, normal and code fonts, then a button that opens the
 * {@link FontPicker}. The button is highlighted while any other font is set.
 */
export function FontFamilyField({ value, onChange, testId }: FontFamilyFieldProps): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const quick = QUICK_FONTS.some((font) => font.id === value);
  const other = value !== undefined && !quick;
  const title =
    value === undefined || quick
      ? t('font.more')
      : t('font.current', { name: fontName(editor.fonts.get(value), t, value) });
  return (
    <div
      className="db-color-field"
      data-testid={testId}
    >
      <Choice
        label={t('properties.fontFamily')}
        value={value}
        options={QUICK_FONTS.map((font) => ({
          value: font.id,
          label: fontRoleLabel(editor, t, font.id),
          icon: font.icon,
        }))}
        onChange={onChange}
      />
      <span
        className="db-color-divider"
        aria-hidden
      />
      <button
        ref={anchor}
        type="button"
        className="db-choice-option db-choice-square"
        aria-label={title}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-pressed={other}
        data-testid="font-picker-toggle"
        onClick={() => setOpen(!open)}
      >
        <Icon name="fontPicker" />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        placement="right-start"
        label={t('properties.fontFamily')}
        testId="font-picker"
      >
        <FontPicker
          value={value}
          onChange={(id) => {
            onChange(id);
            setOpen(false);
          }}
        />
      </Popover>
    </div>
  );
}
