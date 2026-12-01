import type { ElementRecord } from '@drawback/core';
import { useEditor } from '@drawback/react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useLatest } from '../../hooks/use-latest.js';
import { useUi } from '../../stores/ui-context.js';
import {
  applyGeometry,
  geometryOf,
  type GeometryChangeOptions,
  type GeometryField,
} from './geometry.js';

function format(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function GeometryInput({
  field,
  glyph,
  label,
  value,
  disabled,
  onChange,
}: {
  readonly field: GeometryField;
  readonly glyph: string;
  readonly label: string;
  readonly value: number;
  readonly disabled: boolean;
  readonly onChange: (value: number, options?: GeometryChangeOptions) => void;
}): ReactNode {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const scrub = useRef<{ x: number; start: number; mergeKey: string } | undefined>(undefined);
  // Escape blurs the input; the blur must not commit the draft it just dropped.
  const cancelled = useRef(false);
  const shown = format(value);
  const shiftStep = field === 'angle' ? 15 : 10;
  const input = useRef<HTMLInputElement>(null);
  const latest = useLatest({ value, onChange });

  // The wheel changes a focused field by 1 per notch. React's wheel listener is passive, so a
  // native one is needed to keep the panel from scrolling.
  useEffect(() => {
    const element = input.current;

    if (element === null) {
      return undefined;
    }

    const onWheel = (event: WheelEvent): void => {
      if (element.ownerDocument.activeElement !== element || event.deltaY === 0) {
        return;
      }

      event.preventDefault();
      setDraft(undefined);
      latest.current.onChange(latest.current.value + (event.deltaY < 0 ? 1 : -1), {
        history: 'merge',
        mergeKey: `ui.geometry.wheel.${field}`,
      });
    };

    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [field, latest]);

  const commit = (): void => {
    if (cancelled.current) {
      cancelled.current = false;
    } else if (draft !== undefined && draft.trim() !== shown) {
      const next = Number(draft.trim().replace(',', '.'));

      if (draft.trim() !== '' && Number.isFinite(next)) {
        onChange(next);
      }
    }

    setDraft(undefined);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      commit();
    } else if (event.key === 'Escape') {
      // Revert without leaving the panel's keyboard handling to close anything else.
      event.stopPropagation();
      cancelled.current = true;
      setDraft(undefined);
      event.currentTarget.blur();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = (event.shiftKey ? shiftStep : 1) * (event.key === 'ArrowUp' ? 1 : -1);
      setDraft(undefined);
      onChange(value + step);
    }
  };

  // Dragging the label left or right changes the value; the whole drag is one undo step.
  const onPointerDown = (event: PointerEvent<HTMLSpanElement>): void => {
    if (disabled || event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    scrub.current = {
      x: event.clientX,
      start: value,
      mergeKey: `ui.geometry.${field}.${event.timeStamp}`,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLSpanElement>): void => {
    const gesture = scrub.current;

    if (gesture === undefined) {
      return;
    }

    // Shift snaps to whole steps (15° or 10 units) instead of single units.
    const step = event.shiftKey ? shiftStep : 1;
    const next = Math.round((gesture.start + event.clientX - gesture.x) / step) * step;
    onChange(field === 'w' || field === 'h' ? Math.max(1, next) : next, {
      history: 'merge',
      mergeKey: gesture.mergeKey,
    });
  };

  const endScrub = (): void => {
    scrub.current = undefined;
  };

  return (
    <label className="db-geometry-field">
      <span
        className="db-geometry-glyph"
        aria-hidden="true"
        data-scrub={disabled ? undefined : ''}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
      >
        {glyph}
      </span>
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        aria-label={label}
        data-testid={`geometry-${field}`}
        value={draft ?? shown}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}

/** X, Y, width, height and (for one element) angle of the selection, editable in place. */
export function GeometryFields({
  elements,
}: {
  readonly elements: readonly ElementRecord[];
}): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const geometry = geometryOf(editor, elements);

  if (geometry === undefined) {
    return null;
  }

  const change =
    (field: GeometryField) =>
    (value: number, options?: GeometryChangeOptions): void => {
      // Read the records again: a scrub changes them between pointer moves.
      const current = elements
        .map((element) => editor.elements.get(element.id))
        .filter((element) => element !== undefined);
      applyGeometry(editor, current, field, value, options);
    };

  const fields: readonly (readonly [GeometryField, string, string, number | undefined])[] = [
    ['x', 'X', t('properties.x'), geometry.x],
    ['y', 'Y', t('properties.y'), geometry.y],
    ['w', 'W', t('properties.width'), geometry.w],
    ['h', 'H', t('properties.height'), geometry.h],
    ['angle', '∠', t('properties.angle'), geometry.angle],
  ];

  return (
    <div
      className="db-geometry"
      data-testid="geometry"
    >
      {fields.map(([field, glyph, label, value]) =>
        value === undefined ? null : (
          <GeometryInput
            key={field}
            field={field}
            glyph={glyph}
            label={label}
            value={value}
            disabled={!geometry.editable.has(field)}
            onChange={change(field)}
          />
        ),
      )}
    </div>
  );
}
