import type { AnyEditor } from '../editor.js';
import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import { closestPointOnOutline } from '../geometry/curves.js';
import { applyMatrix, elementMatrix, invertMatrix } from '../geometry/matrix.js';
import type { Box, Point } from '../geometry/types.js';
import { isHexGrid, snapPoint as gridSnapPoint, type GridGeometry } from '../grid/math.js';
import type { Modifiers } from '../input/types.js';
import type { ElementDefinition } from '../model/elements.js';
import type { ElementId } from '../model/ids.js';
import type { ElementRecord, JsonObject } from '../model/types.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{
  bindings: true;
  elements: 'bounds' | 'intersecting' | 'isLocked';
  frames: true;
  overlays: true;
  selection: 'isSelectable';
  viewport: 'get' | 'visibleBounds';
}>;
/** Handed to extensions: custom snap strategies receive the full editor. */
type ExtensionEditor = AnyEditor;

export type SnapKind =
  | 'connection'
  | 'corner'
  | 'center'
  | 'midpoint'
  | 'grid-intersection'
  | 'grid-center'
  | 'edge'
  | 'alignment'
  | (string & {});

export type SnapPurpose = 'create' | 'resize' | 'point' | 'move';
export type SnapModifier = 'mod' | 'alt' | 'shift' | 'none';

export interface SnapSettings {
  readonly enabled: boolean;
  /** `auto` follows the grid: on while the grid is shown here (`grid.visible()`). */
  readonly grid: 'auto' | boolean;
  /** `auto`: intersections for square/dot grids, cell centers for hex grids. */
  readonly gridTarget: 'auto' | 'intersection' | 'center';
  /** Element edges, centers, corners, midpoints and alignment guides. */
  readonly objects: boolean;
  /** Anchors and custom `snapTargets`. */
  readonly connectionPoints: boolean;
  /** Degrees; used with Shift for rotation. */
  readonly angleStep: number;
  /** Screen pixels. */
  readonly tolerance: number;
  readonly disableModifier: SnapModifier;
  readonly guides: boolean;
}

/** A point another element offers for snapping (custom element hook or provider). */
export interface SnapTarget {
  readonly point: Point;
  readonly kind: SnapKind;
  readonly elementId?: ElementId;
  readonly label?: string;
}

export interface SnapCandidate extends SnapTarget {
  /** Lower wins ties; built-ins use the order connection, corner, center, midpoint, grid, edge, alignment. */
  readonly priority: number;
  /** Render order of the source element (higher is on top); breaks remaining ties. */
  readonly order?: number;
}

export interface SnapMatch {
  readonly kind: SnapKind;
  readonly point: Point;
  readonly axis: 'x' | 'y' | 'both';
  readonly elementId?: ElementId;
  /** Distance in screen pixels before snapping. */
  readonly distance: number;
}

export type SnapGuide =
  | { readonly type: 'line'; readonly from: Point; readonly to: Point }
  | { readonly type: 'point'; readonly point: Point };

export interface SnapResult {
  readonly snapped: boolean;
  /** Snapped point (point queries) or the input point. */
  readonly point: Point;
  /** Offset applied (box queries move by this). */
  readonly delta: Point;
  readonly matches: readonly SnapMatch[];
  readonly guides: readonly SnapGuide[];
}

export interface SnapQueryOptions {
  readonly exclude?: readonly ElementId[];
  readonly modifiers?: Partial<Modifiers>;
  readonly purpose?: SnapPurpose;
  /** Restrict to these kinds (e.g. only grid kinds for rotated resize). */
  readonly kinds?: readonly SnapKind[];
}

export interface SnapContext {
  readonly editor: EditingHost['editor'];
  readonly zoom: number;
  /** Tolerance in world units. */
  readonly tolerance: number;
  readonly settings: SnapSettings;
  readonly grid: GridGeometry | undefined;
  readonly purpose: SnapPurpose;
  readonly exclude: ReadonlySet<ElementId>;
}

export interface SnapStrategy {
  readonly id: string;
  readonly priority: number;
  /** Candidate points near `point` (point queries). */
  points?(point: Point, context: SnapContext): readonly SnapCandidate[];
}

export type SnapTargetProvider = (context: SnapContext, near: Box) => readonly SnapTarget[];

export interface SnappingApi {
  configure(settings: Partial<SnapSettings>): SnapSettings;
  settings(): SnapSettings;
  /** Whether snapping applies for these modifiers (enabled and the disable modifier is not held). */
  active(modifiers?: Partial<Modifiers>): boolean;
  /** Whether grid snapping is currently on. */
  gridActive(): boolean;
  snapPoint(point: Point, options?: SnapQueryOptions): SnapResult;
  snapBox(box: Box, options?: SnapQueryOptions): SnapResult;
  registerStrategy(strategy: SnapStrategy): () => void;
  registerTargetProvider(provider: SnapTargetProvider): () => void;
  /** Publishes guides as the `core.snap-guide` overlay; an empty list clears it. */
  showGuides(guides: readonly SnapGuide[]): void;
  clearGuides(): void;
}

export interface SnappingChangeEvent {
  readonly settings: SnapSettings;
}

export const SNAP_GUIDE_OVERLAY = 'core.snap-guide';

const BUILT_IN_PRIORITIES = {
  connection: 10,
  corner: 20,
  center: 30,
  midpoint: 40,
  'grid-intersection': 50,
  'grid-center': 60,
  edge: 70,
  alignment: 80,
} as const;

export const SNAP_PRIORITIES: Readonly<Record<string, number>> = Object.freeze(BUILT_IN_PRIORITIES);

const DEFAULT_SETTINGS: SnapSettings = Object.freeze({
  enabled: true,
  grid: 'auto',
  gridTarget: 'auto',
  // Off by default like Excalidraw: only grid and anchors snap until "Snap to objects".
  objects: false,
  connectionPoints: true,
  angleStep: 15,
  tolerance: 8,
  disableModifier: 'mod',
  guides: true,
});

const EPSILON = 1e-9;
const MAX_TARGET_ELEMENTS = 2_000;

/** Whether a configurable modifier is held. */
export function modifierActive(
  modifier: SnapModifier,
  modifiers: Partial<Modifiers> | undefined,
): boolean {
  switch (modifier) {
    case 'mod':
      return modifiers?.mod === true;
    case 'alt':
      return modifiers?.alt === true;
    case 'shift':
      return modifiers?.shift === true;
    case 'none':
      return false;
  }
}

interface SnappingDependencies {
  readonly grid: () => GridGeometry | undefined;
  readonly gridVisible: () => boolean;
  readonly definitionOf: (type: string) => ElementDefinition | undefined;
  readonly revision: () => number;
}

interface ElementTargets {
  readonly element: ElementRecord;
  readonly order: number;
  readonly points: readonly SnapCandidate[];
  readonly box: Box;
}

interface CandidateRank {
  readonly distance: number;
  readonly priority: number;
  readonly order: number;
  readonly id: string;
}

function rankOf(candidate: SnapCandidate, distance: number): CandidateRank {
  return {
    distance,
    priority: candidate.priority,
    order: candidate.order ?? -1,
    id: candidate.elementId ?? '',
  };
}

function unsnapped(point: Point): SnapResult {
  return { snapped: false, point, delta: { x: 0, y: 0 }, matches: [], guides: [] };
}

function guideData(guide: SnapGuide): JsonObject {
  return guide.type === 'line'
    ? { type: 'line', from: { ...guide.from }, to: { ...guide.to } }
    : { type: 'point', point: { ...guide.point } };
}

function compareCandidates(left: CandidateRank, right: CandidateRank): number {
  if (Math.abs(left.distance - right.distance) > EPSILON) {
    return left.distance - right.distance;
  }

  if (left.priority !== right.priority) {
    return left.priority - right.priority;
  }

  if (left.order !== right.order) {
    return right.order - left.order;
  }

  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export class SnappingController {
  readonly api: SnappingApi;
  #settingsValue: SnapSettings = DEFAULT_SETTINGS;
  readonly #strategies = new Map<string, SnapStrategy>();
  readonly #providers = new Set<SnapTargetProvider>();
  #cache: { key: string; targets: readonly ElementTargets[] } | undefined;

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;
  readonly #dependencies: SnappingDependencies;

  constructor(host: EditingHost<HostEditor, ExtensionEditor>, dependencies: SnappingDependencies) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.api = {
      configure: (settings) => this.#configure(settings),
      settings: () => this.#settingsValue,
      active: (modifiers) =>
        this.#settingsValue.enabled &&
        !modifierActive(this.#settingsValue.disableModifier, modifiers),
      gridActive: () => this.#gridActive(),
      snapPoint: (point, options) => this.#snapPoint(point, options),
      snapBox: (box, options) => this.#snapBox(box, options),
      registerStrategy: (strategy) => {
        if (strategy.id.length === 0) {
          throw new ValidationError('Snap strategies need an id.');
        }

        const previous = this.#strategies.get(strategy.id);
        this.#strategies.set(strategy.id, strategy);
        return () => {
          if (this.#strategies.get(strategy.id) === strategy) {
            if (previous === undefined) {
              this.#strategies.delete(strategy.id);
            } else {
              this.#strategies.set(strategy.id, previous);
            }
          }
        };
      },
      registerTargetProvider: (provider) => {
        this.#providers.add(provider);
        this.#cache = undefined;
        return () => {
          this.#providers.delete(provider);
          this.#cache = undefined;
        };
      },
      showGuides: (guides) => this.#showGuides(guides),
      clearGuides: () => this.#showGuides([]),
    };
  }

  #configure(settings: Partial<SnapSettings>): SnapSettings {
    const current = this.#settingsValue;
    // Keeps only known keys, and `null` from imported files reaches validation.
    const pick = <Key extends keyof SnapSettings>(key: Key): SnapSettings[Key] => {
      const value = settings[key];
      return value === undefined ? current[key] : value;
    };
    const next: SnapSettings = {
      enabled: pick('enabled'),
      grid: pick('grid'),
      gridTarget: pick('gridTarget'),
      objects: pick('objects'),
      connectionPoints: pick('connectionPoints'),
      angleStep: pick('angleStep'),
      tolerance: pick('tolerance'),
      disableModifier: pick('disableModifier'),
      guides: pick('guides'),
    };

    for (const key of ['enabled', 'objects', 'connectionPoints', 'guides'] as const) {
      if (typeof next[key] !== 'boolean') {
        throw new ValidationError(`${key} must be a boolean.`);
      }
    }

    if (!['auto', 'intersection', 'center'].includes(next.gridTarget)) {
      throw new ValidationError('gridTarget must be "auto", "intersection" or "center".');
    }

    if (!Number.isFinite(next.tolerance) || next.tolerance < 0 || next.tolerance > 100) {
      throw new ValidationError('Snap tolerance must be between 0 and 100 screen pixels.');
    }

    if (!Number.isFinite(next.angleStep) || next.angleStep <= 0 || next.angleStep > 180) {
      throw new ValidationError('angleStep must be between 0 and 180 degrees.');
    }

    if (!['mod', 'alt', 'shift', 'none'].includes(next.disableModifier)) {
      throw new ValidationError('disableModifier must be "mod", "alt", "shift" or "none".');
    }

    if (next.grid !== 'auto' && typeof next.grid !== 'boolean') {
      throw new ValidationError('grid must be "auto" or a boolean.');
    }

    this.#settingsValue = Object.freeze(next);
    this.#host.emit('snapping.change', { settings: this.#settingsValue });
    return this.#settingsValue;
  }

  #gridActive(): boolean {
    const grid = this.#dependencies.grid();
    const setting = this.#settingsValue.grid;
    return (
      this.#settingsValue.enabled &&
      grid !== undefined &&
      (setting === 'auto' ? this.#dependencies.gridVisible() : setting)
    );
  }

  #context(options: SnapQueryOptions): SnapContext {
    const zoom = this.#host.editor.viewport.get().zoom;
    return {
      editor: this.#host.extensionEditor,
      zoom,
      tolerance: this.#settingsValue.tolerance / zoom,
      settings: this.#settingsValue,
      grid: this.#gridActive() ? this.#dependencies.grid() : undefined,
      purpose: options.purpose ?? 'point',
      exclude: this.#exclusions(options.exclude ?? []),
    };
  }

  #exclusions(ids: readonly ElementId[]): Set<ElementId> {
    const result = new Set<ElementId>(ids);
    const bindings = this.#host.editor.bindings;

    const frames = this.#host.editor.frames;

    for (const id of ids) {
      for (const connector of bindings.connectorsOf(id)) {
        result.add(connector);
      }

      // A moving frame carries its children along; they must not attract it.
      for (const child of frames.children(id)) {
        result.add(child);

        for (const connector of bindings.connectorsOf(child)) {
          result.add(connector);
        }
      }
    }

    return result;
  }

  #gridTarget(grid: GridGeometry): 'intersection' | 'center' {
    const setting = this.#settingsValue.gridTarget;
    return setting === 'auto' ? (isHexGrid(grid) ? 'center' : 'intersection') : setting;
  }

  /** Visible, viewable, unlocked elements with their snap points, cached per document revision and view. */
  #elementTargets(): readonly ElementTargets[] {
    const editor = this.#host.editor;
    const visible = editor.viewport.visibleBounds();
    const key = `${this.#dependencies.revision()}|${visible.minX}|${visible.minY}|${visible.maxX}|${visible.maxY}`;

    if (this.#cache?.key === key) {
      return this.#cache.targets;
    }

    const elements = editor.elements.intersecting(visible, {
      order: 'render',
      test: 'bounds',
    });
    const targets: ElementTargets[] = [];

    for (const [order, element] of elements.slice(-MAX_TARGET_ELEMENTS).entries()) {
      if (editor.elements.isLocked(element.id) || !editor.selection.isSelectable(element.id)) {
        continue;
      }

      const box = editor.elements.bounds(element.id, 'geometric');

      if (box === undefined) {
        continue;
      }

      const matrix = elementMatrix(element);
      const local = (x: number, y: number) => applyMatrix(matrix, { x, y });
      const { w, h } = element;
      const base = { elementId: element.id, order };
      const points: SnapCandidate[] = [
        ...[local(0, 0), local(w, 0), local(w, h), local(0, h)].map((point) => ({
          ...base,
          point,
          kind: 'corner' as const,
          priority: BUILT_IN_PRIORITIES.corner,
        })),
        {
          ...base,
          point: local(w / 2, h / 2),
          kind: 'center',
          priority: BUILT_IN_PRIORITIES.center,
        },
        ...[local(w / 2, 0), local(w, h / 2), local(w / 2, h), local(0, h / 2)].map((point) => ({
          ...base,
          point,
          kind: 'midpoint' as const,
          priority: BUILT_IN_PRIORITIES.midpoint,
        })),
      ];
      const definition = this.#dependencies.definitionOf(element.type);

      try {
        for (const anchor of definition?.geometry?.anchors?.(element) ?? []) {
          if (anchor.snap === false) {
            continue;
          }

          points.push({
            ...base,
            point: local(anchor.x, anchor.y),
            kind: 'connection',
            label: anchor.id,
            priority: BUILT_IN_PRIORITIES.connection,
          });
        }

        for (const target of definition?.snapTargets?.(element) ?? []) {
          points.push({
            ...base,
            point: local(target.point.x, target.point.y),
            kind: target.kind,
            ...(target.label === undefined ? {} : { label: target.label }),
            priority: SNAP_PRIORITIES[target.kind] ?? BUILT_IN_PRIORITIES.connection,
          });
        }
      } catch (error) {
        this.#host.report(error, `snapTargets:${element.type}`);
      }

      targets.push({ element, order, points, box });
    }

    this.#cache = { key, targets };
    return targets;
  }

  #allowed(kind: SnapKind, options: SnapQueryOptions): boolean {
    if (options.kinds !== undefined && !options.kinds.includes(kind)) {
      return false;
    }

    if (kind === 'connection') {
      return this.#settingsValue.connectionPoints;
    }

    if (kind === 'grid-intersection' || kind === 'grid-center') {
      return true;
    }

    return this.#settingsValue.objects || !SNAP_PRIORITIES[kind];
  }

  #pointCandidates(point: Point, context: SnapContext, options: SnapQueryOptions): SnapCandidate[] {
    const candidates: SnapCandidate[] = [];
    const radius = context.tolerance;
    const near: Box = {
      minX: point.x - radius,
      minY: point.y - radius,
      maxX: point.x + radius,
      maxY: point.y + radius,
    };

    if (this.#settingsValue.objects || this.#settingsValue.connectionPoints) {
      for (const target of this.#elementTargets()) {
        if (context.exclude.has(target.element.id)) {
          continue;
        }

        for (const candidate of target.points) {
          if (this.#allowed(candidate.kind, options)) {
            candidates.push(candidate);
          }
        }

        if (
          this.#settingsValue.objects &&
          this.#allowed('edge', options) &&
          target.box.minX <= near.maxX &&
          target.box.maxX >= near.minX &&
          target.box.minY <= near.maxY &&
          target.box.maxY >= near.minY
        ) {
          const geometry = context.editor.elements.geometryFor(target.element);

          if (geometry !== undefined) {
            const local = applyMatrix(invertMatrix(geometry.matrix), point);
            const closest = closestPointOnOutline(geometry.shape, local);

            if (closest !== undefined) {
              candidates.push({
                point: applyMatrix(geometry.matrix, closest.point),
                kind: 'edge',
                elementId: target.element.id,
                order: target.order,
                priority: BUILT_IN_PRIORITIES.edge,
              });
            }
          }
        }
      }
    }

    for (const provider of this.#providers) {
      try {
        for (const target of provider(context, near)) {
          if (
            (target.elementId === undefined || !context.exclude.has(target.elementId)) &&
            this.#allowed(target.kind, options)
          ) {
            candidates.push({
              ...target,
              priority: SNAP_PRIORITIES[target.kind] ?? 15,
            });
          }
        }
      } catch (error) {
        this.#host.report(error, 'snap target provider');
      }
    }

    for (const strategy of this.#strategies.values()) {
      try {
        for (const candidate of strategy.points?.(point, context) ?? []) {
          if (this.#allowed(candidate.kind, options)) {
            candidates.push(candidate);
          }
        }
      } catch (error) {
        this.#host.report(error, `snap strategy:${strategy.id}`);
      }
    }

    return candidates;
  }

  #best(
    point: Point,
    candidates: readonly SnapCandidate[],
    limit: number,
  ): { candidate: SnapCandidate; distance: number } | undefined {
    let best: { candidate: SnapCandidate; distance: number } | undefined;

    for (const candidate of candidates) {
      const distance = Math.hypot(candidate.point.x - point.x, candidate.point.y - point.y);

      if (distance > limit + EPSILON) {
        continue;
      }

      const entry = { candidate, distance };

      if (
        best === undefined ||
        compareCandidates(rankOf(candidate, distance), rankOf(best.candidate, best.distance)) < 0
      ) {
        best = entry;
      }
    }

    return best;
  }

  #gridCandidate(
    point: Point,
    context: SnapContext,
    options: SnapQueryOptions,
  ): SnapCandidate | undefined {
    const grid = context.grid;

    if (grid === undefined) {
      return undefined;
    }

    const target = this.#gridTarget(grid);
    const kind = target === 'center' ? 'grid-center' : 'grid-intersection';

    if (!this.#allowed(kind, options)) {
      return undefined;
    }

    return {
      point: gridSnapPoint(grid, point, target),
      kind,
      priority: BUILT_IN_PRIORITIES[kind],
    };
  }

  #snapPoint(point: Point, options: SnapQueryOptions = {}): SnapResult {
    if (!this.api.active(options.modifiers)) {
      return unsnapped(point);
    }

    const context = this.#context(options);
    const candidates = this.#pointCandidates(point, context, options);
    const object =
      this.#best(
        point,
        candidates.filter((candidate) => candidate.kind !== 'edge'),
        context.tolerance,
      ) ??
      this.#best(
        point,
        candidates.filter((candidate) => candidate.kind === 'edge'),
        context.tolerance,
      );
    const grid = this.#gridCandidate(point, context, options);
    const gridDistance =
      grid === undefined
        ? Number.POSITIVE_INFINITY
        : Math.hypot(grid.point.x - point.x, grid.point.y - point.y);
    const chosen =
      object !== undefined &&
      (grid === undefined ||
        compareCandidates(
          {
            distance: object.distance,
            priority: object.candidate.priority,
            order: 0,
            id: '',
          },
          { distance: gridDistance, priority: grid.priority, order: 0, id: '' },
        ) <= 0)
        ? object
        : grid === undefined
          ? undefined
          : { candidate: grid, distance: gridDistance };

    if (chosen !== undefined) {
      const target = chosen.candidate.point;
      return {
        snapped: true,
        point: target,
        delta: { x: target.x - point.x, y: target.y - point.y },
        matches: [
          {
            kind: chosen.candidate.kind,
            point: target,
            axis: 'both',
            distance: chosen.distance * context.zoom,
            ...(chosen.candidate.elementId === undefined
              ? {}
              : { elementId: chosen.candidate.elementId }),
          },
        ],
        guides: [{ type: 'point', point: target }],
      };
    }

    if (!this.#settingsValue.objects || !this.#allowed('alignment', options)) {
      return unsnapped(point);
    }

    return this.#alignPoint(point, candidates, context);
  }

  /** Axis alignment of a point with other elements' points when no point target is in range. */
  #alignPoint(
    point: Point,
    candidates: readonly SnapCandidate[],
    context: SnapContext,
  ): SnapResult {
    const axis = (key: 'x' | 'y') => {
      let best: SnapCandidate | undefined;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const candidate of candidates) {
        if (candidate.kind === 'edge') {
          continue;
        }

        const distance = Math.abs(candidate.point[key] - point[key]);

        if (
          distance <= context.tolerance + EPSILON &&
          (best === undefined ||
            compareCandidates(rankOf(candidate, distance), rankOf(best, bestDistance)) < 0)
        ) {
          best = candidate;
          bestDistance = distance;
        }
      }

      return best === undefined ? undefined : { candidate: best, distance: bestDistance };
    };
    const x = axis('x');
    const y = axis('y');

    if (x === undefined && y === undefined) {
      return unsnapped(point);
    }

    const result = {
      x: x?.candidate.point.x ?? point.x,
      y: y?.candidate.point.y ?? point.y,
    };
    const matches: SnapMatch[] = [];
    const guides: SnapGuide[] = [];

    for (const [key, entry] of [
      ['x', x],
      ['y', y],
    ] as const) {
      if (entry === undefined) {
        continue;
      }

      matches.push({
        kind: 'alignment',
        point: entry.candidate.point,
        axis: key,
        distance: entry.distance * context.zoom,
        ...(entry.candidate.elementId === undefined
          ? {}
          : { elementId: entry.candidate.elementId }),
      });
      guides.push({ type: 'line', from: entry.candidate.point, to: result });
    }

    return {
      snapped: true,
      point: result,
      delta: { x: result.x - point.x, y: result.y - point.y },
      matches,
      guides,
    };
  }

  #snapBox(box: Box, options: SnapQueryOptions = {}): SnapResult {
    const center = {
      x: (box.minX + box.maxX) / 2,
      y: (box.minY + box.maxY) / 2,
    };

    if (!this.api.active(options.modifiers)) {
      return unsnapped(center);
    }

    const context = this.#context({
      ...options,
      purpose: options.purpose ?? 'move',
    });

    if (context.grid !== undefined) {
      const grid = context.grid;
      const target = this.#gridTarget(grid);
      const reference = target === 'center' ? center : { x: box.minX, y: box.minY };
      const snapped = gridSnapPoint(grid, reference, target);
      const delta = { x: snapped.x - reference.x, y: snapped.y - reference.y };
      return {
        snapped: true,
        point: { x: center.x + delta.x, y: center.y + delta.y },
        delta,
        matches: [
          {
            kind: target === 'center' ? 'grid-center' : 'grid-intersection',
            point: snapped,
            axis: 'both',
            distance: Math.hypot(delta.x, delta.y) * context.zoom,
          },
        ],
        guides: [{ type: 'point', point: snapped }],
      };
    }

    if (!this.#settingsValue.objects) {
      return unsnapped(center);
    }

    return this.#alignBox(box, context);
  }

  /** Aligns the box's left/center/right and top/middle/bottom with other elements' boxes. */
  #alignBox(box: Box, context: SnapContext): SnapResult {
    const center = {
      x: (box.minX + box.maxX) / 2,
      y: (box.minY + box.maxY) / 2,
    };
    const targets = this.#elementTargets().filter(
      (target) => !context.exclude.has(target.element.id),
    );
    const solve = (axis: 'x' | 'y') => {
      const own = axis === 'x' ? [box.minX, center.x, box.maxX] : [box.minY, center.y, box.maxY];
      let best:
        | {
            delta: number;
            target: ElementTargets;
            value: number;
            priority: number;
          }
        | undefined;

      for (const target of targets) {
        const other =
          axis === 'x'
            ? [target.box.minX, (target.box.minX + target.box.maxX) / 2, target.box.maxX]
            : [target.box.minY, (target.box.minY + target.box.maxY) / 2, target.box.maxY];

        for (const [ownIndex, value] of own.entries()) {
          for (const [otherIndex, candidate] of other.entries()) {
            const delta = candidate - value;
            const priority = ownIndex === 1 && otherIndex === 1 ? 0 : 1;

            if (Math.abs(delta) > context.tolerance + EPSILON) {
              continue;
            }

            if (
              best === undefined ||
              compareCandidates(
                {
                  distance: Math.abs(delta),
                  priority,
                  order: target.order,
                  id: target.element.id,
                },
                {
                  distance: Math.abs(best.delta),
                  priority: best.priority,
                  order: best.target.order,
                  id: best.target.element.id,
                },
              ) < 0
            ) {
              best = { delta, target, value: candidate, priority };
            }
          }
        }
      }

      return best;
    };
    const x = solve('x');
    const y = solve('y');

    if (x === undefined && y === undefined) {
      return unsnapped(center);
    }

    const delta = { x: x?.delta ?? 0, y: y?.delta ?? 0 };
    const moved: Box = {
      minX: box.minX + delta.x,
      minY: box.minY + delta.y,
      maxX: box.maxX + delta.x,
      maxY: box.maxY + delta.y,
    };
    const matches: SnapMatch[] = [];
    const guides: SnapGuide[] = [];

    if (x !== undefined) {
      const minY = Math.min(moved.minY, x.target.box.minY);
      const maxY = Math.max(moved.maxY, x.target.box.maxY);
      matches.push({
        kind: 'alignment',
        point: { x: x.value, y: (minY + maxY) / 2 },
        axis: 'x',
        elementId: x.target.element.id,
        distance: Math.abs(x.delta) * context.zoom,
      });
      guides.push({
        type: 'line',
        from: { x: x.value, y: minY },
        to: { x: x.value, y: maxY },
      });
    }

    if (y !== undefined) {
      const minX = Math.min(moved.minX, y.target.box.minX);
      const maxX = Math.max(moved.maxX, y.target.box.maxX);
      matches.push({
        kind: 'alignment',
        point: { x: (minX + maxX) / 2, y: y.value },
        axis: 'y',
        elementId: y.target.element.id,
        distance: Math.abs(y.delta) * context.zoom,
      });
      guides.push({
        type: 'line',
        from: { x: minX, y: y.value },
        to: { x: maxX, y: y.value },
      });
    }

    return {
      snapped: true,
      point: { x: center.x + delta.x, y: center.y + delta.y },
      delta,
      matches,
      guides,
    };
  }

  #showGuides(guides: readonly SnapGuide[]): void {
    const overlays = this.#host.editor.overlays;
    const existing = overlays.get(SNAP_GUIDE_OVERLAY);

    if (guides.length === 0 || !this.#settingsValue.guides) {
      if (existing !== undefined) {
        overlays.remove(SNAP_GUIDE_OVERLAY);
      }

      return;
    }

    const data = { guides: guides.map(guideData) };

    if (existing === undefined) {
      overlays.add({
        id: SNAP_GUIDE_OVERLAY,
        kind: SNAP_GUIDE_OVERLAY,
        band: 'above',
        owner: 'core.snapping',
        data,
      });
    } else {
      overlays.update(SNAP_GUIDE_OVERLAY, { data });
    }
  }
}
