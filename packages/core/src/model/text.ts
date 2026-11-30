import { maxLength, object, optional, picklist, pipe, string, transform } from 'valibot';
import { defineElement } from './elements.js';
import { MAX_TEXT_LENGTH, normalizeText } from './label.js';
import { TEXT_STYLE_KEYS } from './style.js';
import type { ElementRecord } from './types.js';

export const TEXT_TYPE = 'core.text';

export type TextSizing = 'auto' | 'fixed';

export interface TextProps {
  readonly text: string;
  /** `auto`: the box fits the unwrapped text. `fixed`: text wraps at `w`; `h` fits. */
  readonly sizing: TextSizing;
}

export const textSchema = object({
  text: pipe(string(), maxLength(MAX_TEXT_LENGTH), transform(normalizeText)),
  sizing: optional(picklist(['auto', 'fixed']), 'auto'),
});

export function readTextProps(element: Pick<ElementRecord, 'props'>): TextProps {
  const props = element.props;
  const text: unknown =
    props !== null && typeof props === 'object' ? Reflect.get(props, 'text') : undefined;
  const sizing: unknown =
    props !== null && typeof props === 'object' ? Reflect.get(props, 'sizing') : undefined;
  return {
    text: typeof text === 'string' ? text : '',
    sizing: sizing === 'fixed' ? 'fixed' : 'auto',
  };
}

export function isTextElement(element: Pick<ElementRecord, 'type'>): boolean {
  return element.type === TEXT_TYPE;
}

export const textElement = defineElement({
  type: TEXT_TYPE,
  version: 1,
  schema: textSchema,
  defaults: (): TextProps => ({ text: '', sizing: 'auto' }),
  geometry: {
    shape: (element) => ({ kind: 'rect', x: 0, y: 0, width: element.w, height: element.h }),
    filled: () => true,
  },
  capabilities: () => ({ bindable: true }),
  style: { keys: TEXT_STYLE_KEYS },
});
