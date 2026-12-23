import type { CSSProperties, ReactNode } from 'react';
import { useUi } from '../stores/ui-context.js';

/** `value` in percent; `undefined` shows the mixed state. */
export function OpacitySlider({
  label,
  testId,
  value,
  onChange,
}: {
  readonly label: string;
  readonly testId: string;
  readonly value: number | undefined;
  readonly onChange: (percent: number) => void;
}): ReactNode {
  const { t } = useUi();
  return (
    <label className="db-range">
      <input
        type="range"
        min={0}
        max={100}
        step={10}
        value={value ?? 100}
        style={{ '--db-range-fill': `${value ?? 100}%` } as CSSProperties}
        aria-label={label}
        data-testid={testId}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span>{value === undefined ? t('properties.mixed') : `${value}%`}</span>
    </label>
  );
}

export function toOpacity(percent: number): number {
  return Math.max(0, Math.min(1, percent / 100));
}
