import { ValidationError } from '../errors.js';
import type { GridType } from '../grid/math.js';
import type { LayerId } from './ids.js';
import { isColor, isNamespacedStyleKey } from './style.js';
import type { JsonObject } from './types.js';

export const SETTINGS_ID = 'document';

/**
 * Where the grid is drawn: under every element, over every element (still below the editor's own
 * UI), or right above the elements of one layer and its sublayers.
 */
export type GridPlacement = 'background' | 'overlay' | { readonly aboveLayer: LayerId };

/** Document grid: logical geometry plus how it is drawn. */
export interface GridConfig {
  readonly type: GridType;
  /** Square/dot: cell edge. Hex: outer radius. World units. */
  readonly size: number;
  readonly origin: { readonly x: number; readonly y: number };
  /** Radians. */
  readonly rotation: number;
  readonly visible: boolean;
  readonly color: string;
  readonly opacity: number;
  /** Screen pixels. */
  readonly lineWidth: number;
  /** Major line every N cells; hex: super-hexes of radius N - 1. 1 = none. */
  readonly majorEvery?: number;
  /** Major line color (defaults to `color`); minor lines use `color` at reduced opacity. */
  readonly majorColor?: string;
  /** Defaults to `'background'`; a layer that does not exist also draws it under every element. */
  readonly placement?: GridPlacement;
}

export const DEFAULT_GRID: GridConfig = Object.freeze({
  type: 'square',
  size: 20,
  origin: Object.freeze({ x: 0, y: 0 }),
  rotation: 0,
  visible: true,
  color: '#868e9666',
  opacity: 1,
  lineWidth: 1,
  majorEvery: 5,
});

export const NO_GRID: GridConfig = Object.freeze({ ...DEFAULT_GRID, type: 'none' });

const GRID_TYPES: readonly GridType[] = ['none', 'square', 'dot', 'hex-pointy', 'hex-flat'];

function finiteIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function validateGrid(value: unknown, context: string): GridConfig {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${context}.grid must be an object.`);
  }

  const grid = value as Record<string, unknown>;

  for (const key of Object.keys(grid)) {
    if (
      ![
        'type',
        'size',
        'origin',
        'rotation',
        'visible',
        'color',
        'opacity',
        'lineWidth',
        'majorEvery',
        'majorColor',
        'placement',
      ].includes(key) &&
      !isNamespacedStyleKey(key)
    ) {
      throw new ValidationError(`${context}.grid.${key} is not a known grid field.`);
    }
  }

  const fail = (field: string): never => {
    throw new ValidationError(`${context}.grid.${field} is invalid.`);
  };
  const origin = grid.origin;

  if (typeof grid.type !== 'string' || !GRID_TYPES.includes(grid.type as GridType)) {
    fail('type');
  }

  if (!finiteIn(grid.size, 1, 100_000)) {
    fail('size');
  }

  if (
    origin === null ||
    typeof origin !== 'object' ||
    !finiteIn(Reflect.get(origin, 'x'), -1e9, 1e9) ||
    !finiteIn(Reflect.get(origin, 'y'), -1e9, 1e9)
  ) {
    fail('origin');
  }

  if (!finiteIn(grid.rotation, -1e6, 1e6)) {
    fail('rotation');
  }

  if (typeof grid.visible !== 'boolean') {
    fail('visible');
  }

  if (!isColor(grid.color)) {
    fail('color');
  }

  if (!finiteIn(grid.opacity, 0, 1)) {
    fail('opacity');
  }

  if (!finiteIn(grid.lineWidth, 0.5, 8)) {
    fail('lineWidth');
  }

  if (
    grid.majorEvery !== undefined &&
    (!Number.isInteger(grid.majorEvery) || !finiteIn(grid.majorEvery, 1, 100))
  ) {
    fail('majorEvery');
  }

  if (grid.majorColor !== undefined && !isColor(grid.majorColor)) {
    fail('majorColor');
  }

  if (grid.placement !== undefined && !isGridPlacement(grid.placement)) {
    fail('placement');
  }

  return grid as unknown as GridConfig;
}

function isGridPlacement(value: unknown): value is GridPlacement {
  if (value === 'background' || value === 'overlay') {
    return true;
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  return (
    Object.keys(value).length === 1 &&
    'aboveLayer' in value &&
    typeof value.aboveLayer === 'string' &&
    value.aboveLayer !== ''
  );
}

/** Validates the singleton settings record body (fields other than kind and id). */
export function validateSettingsFields(record: JsonObject, context: string): void {
  for (const key of Object.keys(record)) {
    if (!['kind', 'id', 'grid', 'background', 'data'].includes(key)) {
      throw new ValidationError(`${context}.${key} is not a known settings field.`);
    }
  }

  if (record.id !== SETTINGS_ID) {
    throw new ValidationError(`${context}.id must be "${SETTINGS_ID}".`);
  }

  if (record.grid !== undefined) {
    validateGrid(record.grid, context);
  }

  if (record.background !== undefined && !isColor(record.background)) {
    throw new ValidationError(`${context}.background must be a color.`);
  }

  const data = record.data;

  if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) {
    throw new ValidationError(`${context}.data must be an object.`);
  }

  if (data !== undefined) {
    for (const key of Object.keys(data)) {
      if (!isNamespacedStyleKey(key)) {
        throw new ValidationError(`${context}.data.${key} must be a namespaced key.`);
      }
    }
  }
}
