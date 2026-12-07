import type { Translate } from './i18n.js';

export function toolLabel(
  t: Translate,
  id: string,
  label?: string,
  fallbackLabel?: string,
): string {
  const translated = t(`tool.${id}`);
  return label ?? (translated === `tool.${id}` ? (fallbackLabel ?? id) : translated);
}
