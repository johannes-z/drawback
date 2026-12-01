import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import {
  COLOR_GRID,
  COLOR_SHADES,
  DEFAULT_SHADE,
  familyColor,
  familyOf,
  hasShades,
  isDarkColor,
  normalizeHex,
  type ColorKind,
} from './colors.js';
import { useUi } from '../../stores/ui-context.js';
import { Choice, IconButton, Popover, cx } from '../primitives.js';

/**
 * The browser's EyeDropper (Chromium only): a magnifier that picks a color from anywhere on
 * screen. `undefined` where unsupported, so the button is hidden there.
 */
function eyeDropperOpener(): (() => Promise<string | undefined>) | undefined {
  const EyeDropper: unknown =
    typeof window === 'undefined' ? undefined : Reflect.get(window, 'EyeDropper');

  if (typeof EyeDropper !== 'function') {
    return undefined;
  }

  return async () => {
    const dropper = new (EyeDropper as new () => { open(): Promise<{ sRGBHex?: unknown }> })();
    const result = await dropper.open();
    return typeof result.sRGBHex === 'string' ? result.sRGBHex : undefined;
  };
}

/** A color chip; transparent shows a checkerboard, `undefined` (mixed values) a hatch. */
export function Swatch({ color }: { readonly color: string | undefined }): ReactNode {
  return (
    <span
      className={cx(
        'db-swatch',
        color === 'transparent' && 'db-swatch-transparent',
        color === undefined && 'db-swatch-mixed',
      )}
      style={color === undefined || color === 'transparent' ? undefined : { background: color }}
    />
  );
}

export interface ColorPickerProps {
  readonly label: string;
  /** Current color; `undefined` when the selection has mixed values. */
  readonly value: string | undefined;
  /** Which shade the grid offers: dark for strokes, light for backgrounds. */
  readonly kind: ColorKind;
  readonly onChange: (value: string) => void;
}

/**
 * Excalidraw-style color picker: the color grid (keys q–t, a–g, z–b), the active color's
 * shades (Shift+1–5; none for transparent, white and black) and a hex code input with a
 * pipette that copies a color from the screen (EyeDropper, where the browser has it).
 */
export function ColorPicker({ label, value, kind, onChange }: ColorPickerProps): ReactNode {
  const { t } = useUi();
  const active = familyOf(value);
  const shades =
    active !== undefined && hasShades(active.family) ? COLOR_SHADES[active.family] : [];
  // Picking a family keeps the shade of the current color, like Excalidraw.
  const shade = active?.shade ?? DEFAULT_SHADE[kind];
  const hex = value === undefined ? undefined : normalizeHex(value);
  // What the user is typing; `undefined` shows the current color.
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const shown = draft ?? (hex ?? '').slice(1);
  const eyeDropper = eyeDropperOpener();

  const onHotkey = useEffectEvent((event: globalThis.KeyboardEvent): void => {
    const target = event.target;
    const typing =
      (target instanceof HTMLInputElement && target.type !== 'color') ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable);

    if (typing || event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
      return;
    }

    // Shift+1–5 pick a shade; `code` because Shift turns `key` into "!" etc. on most layouts.
    const digit = /^(?:Digit|Numpad)([1-5])$/.exec(event.code)?.[1];
    const color =
      event.shiftKey && digit !== undefined
        ? shades[Number(digit) - 1]
        : event.shiftKey
          ? undefined
          : (() => {
              const cell = COLOR_GRID.find((entry) => entry.key === event.key.toLowerCase());
              return cell === undefined ? undefined : familyColor(cell.family, shade);
            })();

    if (color !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      onChange(color);
    }
  });

  // While the picker is open its hotkeys win over canvas shortcuts (e.g. "a" for arrows),
  // wherever focus is, except while typing in a text field.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => onHotkey(event);
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const root = useRef<HTMLDivElement>(null);
  const activeFamily = active?.family;

  // Keep keyboard focus on the active color as hotkeys change it (unless typing a hex code).
  useEffect(() => {
    const focused = document.activeElement;

    if (
      root.current !== null &&
      focused instanceof HTMLElement &&
      root.current.contains(focused) &&
      !(focused instanceof HTMLInputElement)
    ) {
      root.current.querySelector<HTMLElement>('.db-color-grid [aria-checked="true"]')?.focus();
    }
  }, [activeFamily]);

  return (
    <div
      ref={root}
      className="db-color-picker"
    >
      <h4 className="db-color-picker-title">{label}</h4>
      <span className="db-caption">{t('color.colors')}</span>
      <div
        className="db-color-grid"
        role="radiogroup"
        aria-label={t('color.colors')}
      >
        {COLOR_GRID.map(({ key, family }) => {
          const color = familyColor(family, shade);
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={active?.family === family}
              aria-label={`${t(`color.name.${family}`)} (${key.toUpperCase()})`}
              title={`${t(`color.name.${family}`)} — ${key.toUpperCase()}`}
              className={cx('db-color-cell', isDarkColor(color) && 'db-on-dark')}
              data-testid={`color-${family}`}
              data-autofocus={active?.family === family ? '' : undefined}
              onClick={() => onChange(color)}
            >
              <Swatch color={color} />
              <span className="db-color-key">{key}</span>
            </button>
          );
        })}
      </div>
      <span className="db-caption">{t('color.shades')}</span>
      {shades.length === 0 ? (
        <p
          className="db-color-no-shades"
          data-testid="color-no-shades"
        >
          {t('color.noShades')}
        </p>
      ) : (
        <div
          className="db-color-shades"
          role="radiogroup"
          aria-label={t('color.shades')}
        >
          {shades.map((color, index) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={active?.shade === index}
              aria-label={`${t('color.shade', { index: index + 1 })} (Shift+${index + 1})`}
              title={`${t('color.shade', { index: index + 1 })} — Shift+${index + 1}`}
              className={cx('db-color-cell', isDarkColor(color) && 'db-on-dark')}
              data-testid={`color-shade-${index + 1}`}
              onClick={() => onChange(color)}
            >
              <Swatch color={color} />
              <span className="db-color-key">⇧{index + 1}</span>
            </button>
          ))}
        </div>
      )}
      <span className="db-caption">{t('color.hex')}</span>
      <div className="db-color-hex">
        <span aria-hidden>#</span>
        <input
          type="text"
          value={shown}
          spellCheck={false}
          maxLength={7}
          aria-label={t('color.hex')}
          data-testid="color-hex"
          placeholder={value === undefined ? t('properties.mixed') : ''}
          onChange={(event) => {
            setDraft(event.target.value.replace(/^#/, ''));
            const next = normalizeHex(event.target.value);

            if (next !== undefined && event.target.value.replace(/^#/, '').length === 6) {
              onChange(next);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              const next = normalizeHex(shown);

              if (next !== undefined) {
                onChange(next);
              }

              setDraft(undefined);
            }
          }}
          onBlur={() => {
            const next = normalizeHex(shown);

            if (next !== undefined && next !== hex) {
              onChange(next);
            }

            // Invalid input falls back to the current color.
            setDraft(undefined);
          }}
        />
        {eyeDropper !== undefined && (
          <IconButton
            icon="pipette"
            label={t('color.picker')}
            testId="color-eyedropper"
            onClick={() => {
              // Magnifier to pick a color from anywhere on screen; Escape cancels (AbortError).
              eyeDropper()
                .then((picked) => {
                  const next = picked === undefined ? undefined : normalizeHex(picked);

                  if (next !== undefined) {
                    onChange(next);
                  }
                })
                .catch(() => undefined);
            }}
          />
        )}
      </div>
    </div>
  );
}

export interface ColorFieldProps {
  readonly label: string;
  /** Current color; `undefined` when mixed. */
  readonly value: string | undefined;
  /** Quick picks next to the picker button (e.g. `STROKE_COLORS`, `FILL_COLORS`). */
  readonly palette: readonly string[];
  readonly onChange: (value: string) => void;
  /** Which shades the picker grid offers (default `'stroke'`). */
  readonly kind?: ColorKind;
  readonly testId?: string;
  readonly disabled?: boolean;
}

/**
 * Quick-pick swatches, then the current color as a button that opens the {@link ColorPicker}
 * (Excalidraw's stroke and background controls).
 */
export function ColorField({
  label,
  value,
  palette,
  onChange,
  kind = 'stroke',
  testId,
  disabled,
}: ColorFieldProps): ReactNode {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="db-color-field"
      data-testid={testId}
    >
      <Choice
        label={label}
        value={value}
        disabled={disabled}
        options={palette.map((color) => ({
          value: color,
          label: color === 'transparent' ? t('value.none') : color,
          swatch: color,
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
        className="db-choice-option db-swatch-option db-color-current"
        aria-label={t('color.open', { label })}
        title={t('color.open', { label })}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        data-testid="color-picker-toggle"
        onClick={() => setOpen(!open)}
      >
        <Swatch color={value} />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        placement="right-start"
        label={label}
        testId="color-picker"
      >
        <ColorPicker
          label={label}
          value={value}
          kind={kind}
          onChange={onChange}
        />
      </Popover>
    </div>
  );
}
