import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { isShownShortcut, keyLabel, shortcutParts } from '../lib/keyboard-layout.js';
import { useUi } from '../stores/ui-context.js';
import { Icon } from './icons.js';

export function cx(...names: readonly (string | false | undefined | null)[]): string {
  return names.filter(Boolean).join(' ');
}

export interface IconButtonProps {
  readonly icon: string;
  readonly label: string;
  /** Shortcut(s) for the tooltip; several are joined ("R or 2"). Formatted for the platform. */
  readonly shortcut?: string | readonly string[] | undefined;
  readonly onClick?: () => void;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly testId?: string;
  readonly className?: string;
  readonly tabIndex?: number;
  readonly children?: ReactNode;
}

/** Square icon button with an accessible label and a tooltip that shows the shortcut. */
export function IconButton({
  icon,
  label,
  shortcut,
  onClick,
  pressed,
  disabled,
  danger,
  testId,
  className,
  tabIndex,
  children,
}: IconButtonProps): ReactNode {
  const { t } = useUi();
  const keys = (typeof shortcut === 'string' ? [shortcut] : (shortcut ?? []))
    .filter(isShownShortcut)
    .map((key) => formatShortcut(key))
    .filter((key): key is string => key !== undefined && key !== '');
  const title =
    keys.length === 0
      ? label
      : t('shortcut.hint', { label, shortcut: keys.join(t('shortcut.or')) });
  return (
    <button
      type="button"
      className={cx('db-icon-button', danger && 'db-danger', className)}
      aria-label={label}
      title={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      tabIndex={tabIndex}
    >
      <Icon name={icon} />
      {children}
    </button>
  );
}

export function Island({
  children,
  className,
  label,
  testId,
  role,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly label?: string;
  readonly testId?: string;
  readonly role?: string;
}): ReactNode {
  return (
    <div
      className={cx('db-island', className)}
      aria-label={label}
      role={role}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** The keys of `Mod+Shift+Z` as labelled on the user's platform and keyboard. */
export function shortcutKeys(shortcut: string): string[] {
  const mac = isMac();
  const parts = shortcutParts(shortcut);
  return parts.map((part) =>
    part === 'Mod'
      ? mac
        ? '⌘'
        : 'Ctrl'
      : part === 'Shift' && mac
        ? '⇧'
        : part === 'Alt' && mac
          ? '⌥'
          : keyLabel(part, parts.includes('Shift')),
  );
}

/** Formats `Mod+Shift+Z` for the platform (⌘⇧Z on macOS). */
export function formatShortcut(shortcut: string | undefined): string | undefined {
  return shortcut === undefined ? undefined : shortcutKeys(shortcut).join(isMac() ? '' : '+');
}

function focusables(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ];
}

/** Moves focus among items with the arrow keys (roving focus for toolbars and menus). */
export function handleRovingKeys(
  event: KeyboardEvent<HTMLElement>,
  orientation: 'horizontal' | 'vertical',
): void {
  const root = event.currentTarget;
  const field = event.target;

  // Arrow keys belong to text, number and select fields (menus can hold settings fields).
  if (
    field instanceof HTMLSelectElement ||
    field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(field.type))
  ) {
    return;
  }

  const items = focusables(root);
  const index = items.findIndex((item) => item === document.activeElement);
  const next = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
  const previous = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
  let target: number | undefined;

  if (event.key === next) {
    target = (index + 1) % items.length;
  } else if (event.key === previous) {
    // From the container itself (index -1), going back wraps to the last item.
    target = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
  } else if (event.key === 'Home') {
    target = 0;
  } else if (event.key === 'End') {
    target = items.length - 1;
  }

  const item = target === undefined ? undefined : items[target];

  if (item !== undefined) {
    event.preventDefault();
    item.focus();
  }
}

export function Portal({ children }: { readonly children: ReactNode }): ReactNode {
  const { portalContainer } = useUi();
  return portalContainer === null ? null : createPortal(children, portalContainer);
}

function useDismiss(
  open: boolean,
  refs: readonly RefObject<HTMLElement | null>[],
  onClose: () => void,
): void {
  // Effect events read the latest refs and callback without re-subscribing on every render.
  const onPointer = useEffectEvent((event: PointerEvent): void => {
    const target = event.target;

    if (!(target instanceof Node)) {
      return;
    }

    // Popovers opened from inside this one (a color picker in a menu) portal after it.
    const nested = (target instanceof Element ? target : target.parentElement)?.closest(
      '.db-popover',
    );
    const own = refs[0]?.current;
    const inChild =
      nested != null &&
      own != null &&
      nested !== own &&
      (own.compareDocumentPosition(nested) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

    if (!inChild && !refs.some((ref) => ref.current?.contains(target))) {
      onClose();
    }
  });
  const onKey = useEffectEvent((event: globalThis.KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  });

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const pointer = (event: PointerEvent): void => onPointer(event);
    const key = (event: globalThis.KeyboardEvent): void => onKey(event);
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
}

export interface PopoverProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly anchor: RefObject<HTMLElement | null>;
  readonly placement?: 'bottom-start' | 'bottom-end' | 'right-start' | 'top-start' | 'top-end';
  readonly label: string;
  readonly role?: 'dialog' | 'menu';
  readonly testId?: string;
  readonly children: ReactNode;
}

/** Floating panel next to an anchor, portaled into the editor root. */
export function Popover({
  open,
  onClose,
  anchor,
  placement = 'bottom-start',
  label,
  role = 'dialog',
  testId,
  children,
}: PopoverProps): ReactNode {
  const { portalContainer } = useUi();
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  useDismiss(open, [ref, anchor], onClose);

  useLayoutEffect(() => {
    if (!open || anchor.current === null || portalContainer === null || ref.current === null) {
      return;
    }

    const container = portalContainer.getBoundingClientRect();
    const box = anchor.current.getBoundingClientRect();
    const panel = ref.current.getBoundingClientRect();
    let left =
      placement === 'right-start'
        ? box.right + 8
        : placement === 'bottom-end' || placement === 'top-end'
          ? box.right - panel.width
          : box.left;
    let top =
      placement === 'right-start'
        ? box.top
        : placement === 'top-start' || placement === 'top-end'
          ? box.top - panel.height - 8
          : box.bottom + 8;
    left = Math.max(container.left + 8, Math.min(left, container.right - panel.width - 8));
    top = Math.max(container.top + 8, Math.min(top, container.bottom - panel.height - 8));
    setStyle({ left: left - container.left, top: top - container.top });
  }, [open, anchor, portalContainer, placement]);

  // Focus once the panel is positioned: focusing it while still `visibility: hidden` is ignored.
  const positioned = style.visibility !== 'hidden';

  useEffect(() => {
    if (!open || !positioned) {
      return undefined;
    }

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Content can mark its preferred first focus (e.g. the active color) with data-autofocus.
    const preferred = ref.current?.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)');
    (preferred ?? focusables(ref.current ?? document.body)[0])?.focus();
    return () => {
      // The focused item is gone with the panel; a click elsewhere has already moved the focus.
      if (document.activeElement === document.body) {
        previous?.focus({ preventScroll: true });
      }
    };
  }, [open, positioned]);

  if (!open) {
    return null;
  }

  return (
    <Portal>
      <div
        ref={ref}
        className="db-popover db-island"
        role={role}
        aria-label={label}
        style={style}
        data-testid={testId}
        onKeyDown={role === 'menu' ? (event) => handleRovingKeys(event, 'vertical') : undefined}
      >
        {children}
      </div>
    </Portal>
  );
}

export interface MenuEntry {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly separatorBefore?: boolean;
  /** Set for toggle items: shows a check mark while true. */
  readonly checked?: boolean;
  readonly onSelect: () => void;
}

export function MenuItems({
  entries,
  onDone,
}: {
  readonly entries: readonly MenuEntry[];
  readonly onDone: () => void;
}): ReactNode {
  // Phones have no keyboard: shortcut hints are noise there.
  const { compact } = useUi();
  return entries.map((entry) => (
    <div
      key={entry.id}
      className="db-menu-group"
    >
      {entry.separatorBefore === true && (
        <div
          className="db-separator"
          role="separator"
        />
      )}
      <button
        type="button"
        role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
        {...(entry.checked === undefined ? {} : { 'aria-checked': entry.checked })}
        className={cx('db-menu-item', entry.danger && 'db-danger')}
        disabled={entry.disabled}
        data-testid={`menu-item-${entry.id}`}
        onClick={() => {
          onDone();
          entry.onSelect();
        }}
      >
        {entry.checked === true ? (
          <Icon name="check" />
        ) : entry.icon === undefined ? (
          <span className="db-menu-icon" />
        ) : (
          <Icon name={entry.icon} />
        )}
        <span className="db-menu-label">{entry.label}</span>
        {!compact && entry.shortcut !== undefined && <kbd>{formatShortcut(entry.shortcut)}</kbd>}
      </button>
    </div>
  ));
}

export interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly testId?: string;
  readonly wide?: boolean;
  readonly children: ReactNode;
}

/** Modal dialog inside the editor: traps focus, closes on Escape, restores focus. */
export function Dialog({ open, onClose, title, testId, wide, children }: DialogProps): ReactNode {
  const { t } = useUi();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = ref.current ?? document.body;
    (root.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(root)[0])?.focus();
    // Catch Escape outside the dialog too: Safari doesn't focus clicked buttons, downloads blur.
    const onDocumentKey = (event: globalThis.KeyboardEvent): void => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !(event.target instanceof Node && ref.current?.contains(event.target) === true)
      ) {
        close();
      }
    };
    document.addEventListener('keydown', onDocumentKey);
    return () => {
      document.removeEventListener('keydown', onDocumentKey);
      previous?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key !== 'Tab' || ref.current === null) {
      return;
    }

    const items = focusables(ref.current);
    const first = items[0];
    const last = items.at(-1);

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <Portal>
      <div
        className="db-dialog-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            // Else the press would take the focus the closing dialog gives back.
            event.preventDefault();
            onClose();
          }
        }}
      >
        <div
          ref={ref}
          className={cx('db-dialog db-island', wide && 'db-dialog-wide')}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-testid={testId}
          onKeyDown={onKeyDown}
        >
          <header className="db-dialog-header">
            <h2 id={titleId}>{title}</h2>
            <IconButton
              icon="close"
              label={t('dialog.close')}
              onClick={onClose}
              testId="dialog-close"
            />
          </header>
          <div className="db-dialog-body">{children}</div>
        </div>
      </div>
    </Portal>
  );
}

export interface ChoiceOption<Value extends string | number> {
  readonly value: Value;
  /** Accessible name and tooltip. */
  readonly label: string;
  readonly icon?: string;
  /** Short text shown in a square button instead of an icon (e.g. "S", "XL"). */
  readonly glyph?: string;
  readonly swatch?: string;
}

/** Row of toggle buttons for one value; `undefined` value shows no selection (mixed). */
export function Choice<Value extends string | number>({
  label,
  value,
  options,
  onChange,
  testId,
  disabled,
  segmented,
}: {
  readonly label: string;
  readonly value: Value | undefined;
  readonly options: readonly ChoiceOption<Value>[];
  readonly onChange: (value: Value) => void;
  readonly testId?: string;
  readonly disabled?: boolean | undefined;
  /** One framed control with a filled active segment (settings), instead of separate buttons. */
  readonly segmented?: boolean;
}): ReactNode {
  return (
    <div
      className={cx('db-choice', segmented === true && 'db-segmented')}
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      onKeyDown={(event) => handleRovingKeys(event, 'horizontal')}
    >
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          aria-label={option.label}
          title={option.label}
          disabled={disabled}
          className={cx(
            'db-choice-option',
            option.swatch !== undefined && 'db-swatch-option',
            (option.icon !== undefined || option.glyph !== undefined) && 'db-choice-square',
          )}
          data-value={String(option.value)}
          onClick={() => onChange(option.value)}
        >
          {option.swatch !== undefined ? (
            <span
              className={cx('db-swatch', option.swatch === 'transparent' && 'db-swatch-none')}
              style={option.swatch === 'transparent' ? undefined : { background: option.swatch }}
            />
          ) : option.icon !== undefined ? (
            <Icon name={option.icon} />
          ) : option.glyph !== undefined ? (
            <span
              className="db-choice-glyph"
              aria-hidden
            >
              {option.glyph}
            </span>
          ) : (
            <span className="db-choice-text">{option.label}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  const id = useId();
  return (
    <section
      className="db-section"
      aria-labelledby={id}
    >
      <h3
        id={id}
        className="db-section-title"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}
