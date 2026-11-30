import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { TransactionOptions } from '../editor.js';
import type { Point } from '../geometry/types.js';
import {
  DEFAULT_GRID,
  NO_GRID,
  SETTINGS_ID,
  validateGrid,
  type GridConfig,
} from '../model/settings.js';
import type { JsonObject } from '../model/types.js';
import type { ChangeSet } from '../tx/change-set.js';
import {
  cellAt,
  cellCenter,
  cellVertices,
  neighbors,
  snapPoint,
  type Cell,
  type GridGeometry,
  type GridSnapMode,
} from './math.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  document: 'get';
  events: 'on';
  transact: true;
}>;

export interface GridChangeEvent {
  readonly config: GridConfig;
  readonly previous: GridConfig;
}

export type GridPatch = {
  readonly [Key in keyof GridConfig]?: GridConfig[Key] | undefined;
};

export interface GridApi {
  /** Effective grid; `type: 'none'` when the document has no grid. */
  get(): GridConfig;
  set(patch: GridPatch, options?: TransactionOptions): void;
  clear(options?: TransactionOptions): void;
  /** Logical geometry, or `undefined` without a grid. */
  geometry(): GridGeometry | undefined;
  /** Whether the grid is drawn: the document has a grid and it is visible. */
  visible(): boolean;
  subscribe(listener: (event: GridChangeEvent) => void): () => void;
  cellAt(point: Point): Cell | undefined;
  cellCenter(cell: Cell): Point | undefined;
  cellVertices(cell: Cell): Point[];
  neighbors(cell: Cell, options?: { readonly diagonal?: boolean }): Cell[];
  snapPoint(point: Point, mode?: GridSnapMode): Point;
}

function sameGrid(left: GridConfig, right: GridConfig): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export class GridController {
  readonly api: GridApi;
  #current: GridConfig = NO_GRID;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.api = {
      get: () => this.#read(),
      set: (patch, options) => this.#set(patch, options),
      clear: (options) => this.#write(undefined, options ?? {}),
      geometry: () => this.#geometry(),
      visible: () => {
        const grid = this.#read();
        return grid.type !== 'none' && grid.visible;
      },
      subscribe: (listener) => this.#host.editor.events.on('grid.change', listener),
      cellAt: (point) => {
        const geometry = this.#geometry();
        return geometry === undefined ? undefined : cellAt(geometry, point);
      },
      cellCenter: (cell) => {
        const geometry = this.#geometry();
        return geometry === undefined ? undefined : cellCenter(geometry, cell);
      },
      cellVertices: (cell) => {
        const geometry = this.#geometry();
        return geometry === undefined ? [] : cellVertices(geometry, cell);
      },
      neighbors: (cell, options) => {
        const geometry = this.#geometry();
        return geometry === undefined ? [] : neighbors(geometry, cell, options);
      },
      snapPoint: (point, mode = 'nearest') => {
        const geometry = this.#geometry();
        return geometry === undefined ? point : snapPoint(geometry, point, mode);
      },
    };
    this.#current = this.#read();
  }

  #read(): GridConfig {
    const record = this.#host.editor.document.get('settings', SETTINGS_ID);
    const grid = record?.kind === 'settings' ? record.grid : undefined;
    return grid === undefined ? NO_GRID : (grid as unknown as GridConfig);
  }

  #geometry(): GridGeometry | undefined {
    const grid = this.#read();
    return grid.type === 'none'
      ? undefined
      : {
          type: grid.type,
          size: grid.size,
          origin: grid.origin,
          rotation: grid.rotation,
        };
  }

  #set(patch: GridPatch, options: TransactionOptions = {}): void {
    const current = this.#read();
    const base = current.type === 'none' ? DEFAULT_GRID : current;
    const next: Record<string, unknown> = { ...base };

    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) {
        delete next[key];
      } else {
        next[key] = value;
      }
    }

    this.#write(validateGrid(next, 'grid'), options);
  }

  #write(grid: GridConfig | undefined, options: TransactionOptions): void {
    this.#host.editor.transact(
      (transaction) =>
        transaction.settings.update({
          grid: grid === undefined ? undefined : (grid as unknown as JsonObject),
        }),
      { label: grid === undefined ? 'Remove grid' : 'Change grid', ...options },
    );
  }

  /** Emits `grid.change` when a committed change touched the settings record. */
  handleDocumentChange(changeSet: ChangeSet): void {
    const touched = changeSet.ops.some(
      (operation) =>
        (operation.op === 'put' ? operation.record.kind : operation.kind) === 'settings',
    );

    if (touched) {
      this.refresh();
    }
  }

  refresh(): void {
    const next = this.#read();

    if (!sameGrid(next, this.#current)) {
      const previous = this.#current;
      this.#current = next;
      this.#host.emit('grid.change', { config: next, previous });
    }
  }
}
