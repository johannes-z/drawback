import { expandBox } from '../geometry/boxes.js';
import type { Box, Point } from '../geometry/types.js';

export type ElbowHeading = 'up' | 'down' | 'left' | 'right';

/** One end of an elbow route. `heading` points away from the end, out of its target. */
export interface ElbowEnd {
  readonly point: Point;
  readonly heading: ElbowHeading;
  /** World bounds of the bound target; the route keeps clear of it. */
  readonly box?: Box;
}

/** A segment the user pinned; the route passes through it from `start` to `end`. */
export interface ElbowSegment {
  readonly start: Point;
  readonly end: Point;
}

export interface ElbowRouteOptions {
  readonly fixed?: readonly ElbowSegment[];
  /** Clearance around bound targets (default 24). */
  readonly margin?: number;
}

export const DEFAULT_ELBOW_MARGIN = 24;

const VECTORS: Readonly<Record<ElbowHeading, Point>> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const DIRECTIONS: readonly ElbowHeading[] = ['right', 'down', 'left', 'up'];
const EPSILON = 1e-6;
const END_TURN = 1;

export function headingVector(heading: ElbowHeading): Point {
  return VECTORS[heading];
}

function opposite(heading: ElbowHeading): ElbowHeading {
  return heading === 'up'
    ? 'down'
    : heading === 'down'
      ? 'up'
      : heading === 'left'
        ? 'right'
        : 'left';
}

function headingBetween(from: Point, to: Point): ElbowHeading | undefined {
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  if (Math.abs(dx) < EPSILON && Math.abs(dy) < EPSILON) {
    return undefined;
  }

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left';
  }

  return dy >= 0 ? 'down' : 'up';
}

/** Heading of a point on (or just outside) a box: the outward normal of the nearest side. */
export function headingFromBox(point: Point, box: Box): ElbowHeading {
  const distances: [ElbowHeading, number][] = [
    ['left', Math.abs(point.x - box.minX)],
    ['right', Math.abs(point.x - box.maxX)],
    ['up', Math.abs(point.y - box.minY)],
    ['down', Math.abs(point.y - box.maxY)],
  ];
  distances.sort((left, right) => left[1] - right[1]);
  return (distances[0] as [ElbowHeading, number])[0];
}

/** Heading for a free end: along the dominant axis toward `other`. */
export function headingToward(point: Point, other: Point): ElbowHeading {
  return headingBetween(point, other) ?? 'right';
}

function insideOpen(box: Box, point: Point): boolean {
  return (
    point.x > box.minX + EPSILON &&
    point.x < box.maxX - EPSILON &&
    point.y > box.minY + EPSILON &&
    point.y < box.maxY - EPSILON
  );
}

function crosses(box: Box, a: Point, b: Point): boolean {
  if (Math.abs(a.y - b.y) < EPSILON) {
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    return (
      a.y > box.minY + EPSILON &&
      a.y < box.maxY - EPSILON &&
      maxX > box.minX + EPSILON &&
      minX < box.maxX - EPSILON
    );
  }

  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return (
    a.x > box.minX + EPSILON &&
    a.x < box.maxX - EPSILON &&
    maxY > box.minY + EPSILON &&
    minY < box.maxY - EPSILON
  );
}

function exitPoint(end: ElbowEnd, margin: number): Point {
  if (end.box === undefined) {
    return end.point;
  }

  const padded = expandBox(end.box, margin);
  const vector = headingVector(end.heading);
  const distance =
    end.heading === 'right'
      ? padded.maxX - end.point.x
      : end.heading === 'left'
        ? end.point.x - padded.minX
        : end.heading === 'down'
          ? padded.maxY - end.point.y
          : end.point.y - padded.minY;
  const length = Math.max(margin / 2, distance);
  return { x: end.point.x + vector.x * length, y: end.point.y + vector.y * length };
}

function uniqueSorted(values: readonly number[]): number[] {
  const sorted = [...values].sort((left, right) => left - right);
  const result: number[] = [];

  for (const value of sorted) {
    if (result.length === 0 || Math.abs(value - (result.at(-1) as number)) > EPSILON) {
      result.push(value);
    }
  }

  return result;
}

function axisLines(from: number, to: number, boxes: readonly Box[], axis: 'x' | 'y'): number[] {
  const values = [from, to, (from + to) / 2];
  const ranges = boxes.map((box) =>
    axis === 'x' ? [box.minX, box.maxX] : [box.minY, box.maxY],
  ) as [number, number][];

  for (const [min, max] of ranges) {
    values.push(min, max);
  }

  for (const [, maxA] of ranges) {
    for (const [minB] of ranges) {
      if (minB > maxA) {
        values.push((maxA + minB) / 2);
      }
    }
  }

  return uniqueSorted(values);
}

interface Node {
  readonly x: number;
  readonly y: number;
}

/**
 * Orthogonal leg from `from` (leaving along `leave`) to `to` (arriving along `arrive`) that keeps
 * out of `boxes`. Cost is length plus a penalty per bend; ties resolve deterministically.
 */
function leg(
  from: Point,
  leave: ElbowHeading,
  to: Point,
  arrive: ElbowHeading,
  boxes: readonly Box[],
): Point[] | undefined {
  const xs = axisLines(from.x, to.x, boxes, 'x');
  const ys = axisLines(from.y, to.y, boxes, 'y');
  const nodes: Node[] = [];
  const index = new Map<string, number>();
  const key = (x: number, y: number) => `${x}|${y}`;

  for (const y of ys) {
    for (const x of xs) {
      const point = { x, y };

      if (!boxes.some((box) => insideOpen(box, point))) {
        index.set(key(x, y), nodes.length);
        nodes.push(point);
      }
    }
  }

  const start = index.get(
    key(
      xs.find((x) => Math.abs(x - from.x) < EPSILON) ?? from.x,
      ys.find((y) => Math.abs(y - from.y) < EPSILON) ?? from.y,
    ),
  );
  const goal = index.get(
    key(
      xs.find((x) => Math.abs(x - to.x) < EPSILON) ?? to.x,
      ys.find((y) => Math.abs(y - to.y) < EPSILON) ?? to.y,
    ),
  );

  if (start === undefined || goal === undefined) {
    return undefined;
  }

  const span = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  const bend = Math.max(8, span * 0.05) + 1;
  const neighbor = (node: Node, heading: ElbowHeading): number | undefined => {
    if (heading === 'left' || heading === 'right') {
      const position = xs.findIndex((x) => Math.abs(x - node.x) < EPSILON);
      const next = xs[position + (heading === 'right' ? 1 : -1)];
      return next === undefined ? undefined : index.get(key(next, node.y));
    }

    const position = ys.findIndex((y) => Math.abs(y - node.y) < EPSILON);
    const next = ys[position + (heading === 'down' ? 1 : -1)];
    return next === undefined ? undefined : index.get(key(node.x, next));
  };
  const states = nodes.length * 4;
  const cost = new Float64Array(states).fill(Number.POSITIVE_INFINITY);
  const previous = new Int32Array(states).fill(-1);
  const done = new Uint8Array(states);
  const state = (node: number, heading: ElbowHeading) => node * 4 + DIRECTIONS.indexOf(heading);
  const first = state(start, leave);
  cost[first] = 0;

  for (;;) {
    let current = -1;
    let best = Number.POSITIVE_INFINITY;

    for (let candidate = 0; candidate < states; candidate += 1) {
      if (done[candidate] === 0 && (cost[candidate] as number) < best) {
        best = cost[candidate] as number;
        current = candidate;
      }
    }

    if (current < 0) {
      return undefined;
    }

    done[current] = 1;
    const nodeIndex = Math.floor(current / 4);
    const heading = DIRECTIONS[current % 4] as ElbowHeading;

    if (nodeIndex === goal && heading === arrive) {
      const path: Point[] = [];

      for (let cursor = current; cursor >= 0; cursor = previous[cursor] as number) {
        const point = nodes[Math.floor(cursor / 4)] as Node;
        const last = path.at(-1);

        if (last === undefined || last.x !== point.x || last.y !== point.y) {
          path.push({ x: point.x, y: point.y });
        }
      }

      return path.reverse();
    }

    const node = nodes[nodeIndex] as Node;

    for (const next of DIRECTIONS) {
      if (next === opposite(heading)) {
        continue;
      }

      const turn =
        next === heading ? 0 : bend + (nodeIndex === start || nodeIndex === goal ? END_TURN : 0);

      if (turn > 0) {
        const target = state(nodeIndex, next);
        const total = best + turn;

        if (total < (cost[target] as number)) {
          cost[target] = total;
          previous[target] = current;
        }

        continue;
      }

      const following = neighbor(node, next);

      if (following === undefined) {
        continue;
      }

      const target = nodes[following] as Node;

      if (boxes.some((box) => crosses(box, node, target))) {
        continue;
      }

      const targetState = state(following, next);
      const total = best + Math.abs(target.x - node.x) + Math.abs(target.y - node.y);

      if (total < (cost[targetState] as number)) {
        cost[targetState] = total;
        previous[targetState] = current;
      }
    }
  }
}

function fallbackLeg(from: Point, leave: ElbowHeading, to: Point): Point[] {
  if (leave === 'left' || leave === 'right') {
    const middle = (from.x + to.x) / 2;
    return [from, { x: middle, y: from.y }, { x: middle, y: to.y }, to];
  }

  const middle = (from.y + to.y) / 2;
  return [from, { x: from.x, y: middle }, { x: to.x, y: middle }, to];
}

/** Drops repeated and collinear points. */
export function simplifyOrthogonal(points: readonly Point[]): Point[] {
  const result: Point[] = [];

  for (const point of points) {
    const last = result.at(-1);

    if (
      last !== undefined &&
      Math.abs(last.x - point.x) < EPSILON &&
      Math.abs(last.y - point.y) < EPSILON
    ) {
      continue;
    }

    const before = result.at(-2);

    if (
      before !== undefined &&
      last !== undefined &&
      ((Math.abs(before.x - last.x) < EPSILON && Math.abs(last.x - point.x) < EPSILON) ||
        (Math.abs(before.y - last.y) < EPSILON && Math.abs(last.y - point.y) < EPSILON))
    ) {
      result[result.length - 1] = point;
      continue;
    }

    result.push(point);
  }

  return result;
}

/**
 * Orthogonal route between two ends. Bound ends leave their target along `heading`, the route
 * avoids the padded targets and passes through pinned segments in order. Deterministic.
 */
export function routeElbow(
  start: ElbowEnd,
  end: ElbowEnd,
  options: ElbowRouteOptions = {},
): Point[] {
  const margin = options.margin ?? DEFAULT_ELBOW_MARGIN;
  const boxes = [start.box, end.box]
    .filter((box): box is Box => box !== undefined)
    .map((box) => expandBox(box, margin));
  const exitStart = exitPoint(start, margin);
  const exitEnd = exitPoint(end, margin);
  const waypoints: { point: Point; leave: ElbowHeading; arrive: ElbowHeading }[] = [];

  for (const segment of options.fixed ?? []) {
    const heading = headingBetween(segment.start, segment.end);

    if (heading !== undefined) {
      waypoints.push({ point: segment.start, leave: heading, arrive: heading });
      waypoints.push({ point: segment.end, leave: heading, arrive: heading });
    }
  }

  const route: Point[] = [start.point, exitStart];
  let cursor = exitStart;
  let leaving = start.heading;
  const targets = [
    ...waypoints,
    { point: exitEnd, leave: opposite(end.heading), arrive: opposite(end.heading) },
  ];

  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index] as (typeof targets)[number];
    const pinned = index % 2 === 1 && index < waypoints.length;

    if (pinned) {
      route.push(target.point);
    } else {
      const free = boxes.filter(
        (box) => !insideOpen(box, cursor) && !insideOpen(box, target.point),
      );
      const path =
        leg(cursor, leaving, target.point, target.arrive, free) ??
        fallbackLeg(cursor, leaving, target.point);
      route.push(...path.slice(1));
    }

    cursor = target.point;
    leaving = target.leave;
  }

  route.push(end.point);
  return simplifyOrthogonal(route);
}
