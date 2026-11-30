import { ValidationError } from '../errors.js';
import type { JsonObject, JsonValue } from './types.js';

export const MAX_TEXT_LENGTH = 100_000;
const NAMESPACED_KEY = /^[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9-]+)+$/;

/** A label owned by its element: text inside shapes, or along a connector path. */
export interface ElementLabel {
  readonly text: string;
  /** Connector labels: 0–1 along the path. */
  readonly position?: number;
  /** Connector labels: perpendicular offset in world units. */
  readonly offset?: number;
  readonly [key: `${string}.${string}`]: JsonValue | undefined;
}

/** Normalizes line endings and strips control characters except `\n` and `\t`. */
export function normalizeText(text: string): string {
  let normalized = '';

  for (const character of text.replace(/\r\n?/g, '\n')) {
    const code = character.charCodeAt(0);

    if ((code >= 0x20 && code !== 0x7f) || character === '\n' || character === '\t') {
      normalized += character;
    }
  }

  if (normalized.length > MAX_TEXT_LENGTH) {
    throw new ValidationError(`Text exceeds ${MAX_TEXT_LENGTH} characters.`);
  }

  return normalized;
}

export function validateLabel(value: JsonValue, context: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${context}.label must be an object with a text field.`);
  }

  const result: Record<string, JsonValue> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      continue;
    }

    switch (key) {
      case 'text':
        if (typeof entry !== 'string') {
          throw new ValidationError(`${context}.label.text must be a string.`);
        }

        result.text = normalizeText(entry);
        break;
      case 'position':
        if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0 || entry > 1) {
          throw new ValidationError(`${context}.label.position must be between 0 and 1.`);
        }

        result.position = entry;
        break;
      case 'offset':
        if (typeof entry !== 'number' || !Number.isFinite(entry) || Math.abs(entry) > 1e6) {
          throw new ValidationError(`${context}.label.offset must be a finite number.`);
        }

        result.offset = entry;
        break;
      default:
        if (!NAMESPACED_KEY.test(key)) {
          throw new ValidationError(
            `${context}.label.${key} is not a known label key; extension keys must be namespaced.`,
          );
        }

        result[key] = entry;
    }
  }

  if (typeof result.text !== 'string') {
    throw new ValidationError(`${context}.label.text must be a string.`);
  }

  return result;
}

export function labelText(label: unknown): string | undefined {
  if (label === null || typeof label !== 'object' || Array.isArray(label)) {
    return undefined;
  }

  const text: unknown = Reflect.get(label, 'text');
  return typeof text === 'string' ? text : undefined;
}
