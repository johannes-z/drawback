import { option } from './checkouts.js';

/** Measurement name (with unit) to value; lower is better. */
export type Metrics = Record<string, number>;

export interface Comparison {
  readonly scenario: string;
  readonly metric: string;
  /** Median per checkout, in the order given. */
  readonly medians: readonly number[];
  /** Last checkout against the first: 0.1 is 10% slower. */
  readonly change: number;
  /** One-sided chance that the last checkout looks this much worse by noise alone. */
  readonly p: number;
  readonly regressed: boolean;
}

/** Smallest change worth reporting, in percent. */
const threshold = Number(option('threshold') ?? 10) / 100;
const ALPHA = 0.05;

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

const arrangements = new Map<string, number>();

/** Orderings of `n` candidate and `m` base samples in which candidates beat base pairs `u` times. */
function countArrangements(n: number, m: number, u: number): number {
  if (u < 0) {
    return 0;
  }

  if (n === 0 || m === 0) {
    return u === 0 ? 1 : 0;
  }

  const key = `${n},${m},${u}`;
  let count = arrangements.get(key);

  if (count === undefined) {
    // The largest sample is either a candidate, beating all `m` base samples, or a base sample.
    count = countArrangements(n - 1, m, u - m) + countArrangements(n, m - 1, u);
    arrangements.set(key, count);
  }

  return count;
}

/**
 * Exact one-sided Mann-Whitney U test that `candidate` is slower than `base`. Makes no assumption
 * about the distribution, which matters for timings with occasional long outliers.
 */
export function pSlower(base: readonly number[], candidate: readonly number[]): number {
  const spread = (values: readonly number[]): boolean =>
    values.some((value) => value !== values[0]);

  // Sizes and counts repeat exactly; any difference is real.
  if (!spread(base) && !spread(candidate)) {
    return (candidate[0] ?? 0) > (base[0] ?? 0) ? 0 : 1;
  }

  let u = 0;

  for (const c of candidate) {
    for (const b of base) {
      u += c > b ? 1 : c === b ? 0.5 : 0;
    }
  }

  const n = candidate.length;
  const m = base.length;
  let tail = 0;
  let total = 0;

  for (let value = 0; value <= n * m; value += 1) {
    const count = countArrangements(n, m, value);
    total += count;
    // Rounding a tied half down keeps the test conservative.
    tail += value >= Math.floor(u) ? count : 0;
  }

  return tail / total;
}

/** Compares every metric of a scenario across checkouts and prints one line per metric. */
export function compareScenario(
  scenario: string,
  samples: readonly (readonly Metrics[])[],
): Comparison[] {
  const metrics = Object.keys(samples[0]?.[0] ?? {});

  return metrics.map((metric) => {
    const values = samples.map((runs) => runs.map((run) => run[metric] ?? 0));
    const medians = values.map(median);
    const base = values[0] ?? [];
    const candidate = values.at(-1) ?? [];
    const first = medians[0] ?? 0;
    const change = first > 0 ? (medians.at(-1) ?? 0) / first - 1 : 0;
    const p = values.length > 1 ? pSlower(base, candidate) : 1;
    const regressed = change > threshold && p < ALPHA;
    const spread = values
      .map((list) => {
        const deviation = median(list.map((value) => Math.abs(value - median(list))));
        return `${median(list).toFixed(1).padStart(8)} ±${deviation.toFixed(1).padEnd(5)}`;
      })
      .join(' ');
    console.log(
      scenario.padEnd(38),
      metric.padEnd(17),
      spread,
      values.length > 1
        ? `${(change * 100).toFixed(1).padStart(6)}% p=${p.toFixed(3)}${regressed ? '  REGRESSION' : ''}`
        : '',
    );
    return { scenario, metric, medians, change, p, regressed };
  });
}

/** Lists regressions and fails the process if anything regressed. */
export function reportRegressions(comparisons: readonly Comparison[]): void {
  const regressions = comparisons.filter((comparison) => comparison.regressed);

  if (regressions.length > 0) {
    console.error(
      `\n${regressions.length} regression(s) over ${(threshold * 100).toFixed(0)}%:\n` +
        regressions
          .map(
            (comparison) =>
              `  ${comparison.scenario}, ${comparison.metric}: +${(comparison.change * 100).toFixed(1)}% (p=${comparison.p.toFixed(3)})`,
          )
          .join('\n'),
    );
    process.exitCode = 1;
  }
}
