import type {
  ScenarioReport,
  ScenarioStats,
  SuiteSummary,
  ToolMap,
  TrialResult,
} from "./types.ts";

/**
 * Unbiased estimator of pass@k (Chen et al., 2021):
 * Probability that at least 1 out of k sampled trials passes,
 * given `c` passing trials out of `n` total trials.
 *
 * Formula: 1 - C(n - c, k) / C(n, k)
 */
export function passAtK(n: number, c: number, k: number): number {
  if (n <= 0 || k <= 0) return 0;
  const clampedC = Math.max(0, Math.min(n, Math.floor(c)));
  const clampedK = Math.max(1, Math.min(n, Math.floor(k)));
  if (n - clampedC < clampedK) return 1;
  if (clampedC === 0) return 0;

  let probAllFail = 1;
  for (let i = 0; i < clampedK; i++) {
    probAllFail *= (n - clampedC - i) / (n - i);
  }
  return clamp01(1 - probAllFail);
}

/**
 * Unbiased estimator of pass^k (Yao et al. / tau-bench, 2024):
 * Probability that ALL k consecutive trials pass,
 * given `c` passing trials out of `n` total trials.
 *
 * Formula (for k <= n): C(c, k) / C(n, k)
 * Fallback (for k > n): (c / n)^k
 */
export function passPowK(n: number, c: number, k: number): number {
  if (n <= 0 || k <= 0) return 0;
  const clampedC = Math.max(0, Math.min(n, Math.floor(c)));
  if (clampedC === 0) return 0;
  if (clampedC === n) return 1;

  const floorK = Math.floor(k);
  if (floorK > n) {
    return clamp01((clampedC / n) ** floorK);
  }
  if (clampedC < floorK) return 0;

  let probAllPass = 1;
  for (let i = 0; i < floorK; i++) {
    probAllPass *= (clampedC - i) / (n - i);
  }
  return clamp01(probAllPass);
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const clampedP = Math.max(0, Math.min(100, p));
  if (sorted.length === 1) return sorted[0]!;
  const rank = (clampedP / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const weight = rank - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function stdDev(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const avg = mean(values);
  let varianceSum = 0;
  for (const v of values) {
    const diff = v - avg;
    varianceSum += diff * diff;
  }
  return Math.sqrt(varianceSum / values.length);
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function computeScenarioStats<TOutput, TTools extends ToolMap>(
  trials: readonly TrialResult<TOutput, TTools>[],
): ScenarioStats {
  const n = trials.length;
  if (n === 0) {
    return {
      trials: 0,
      passed: 0,
      failed: 0,
      passRate: 0,
      passAtK: 0,
      passPowK: 0,
      flaky: false,
      meanScore: 0,
      minScore: 0,
      maxScore: 0,
      stdDevScore: 0,
      meanDurationMs: 0,
      p50DurationMs: 0,
      p95DurationMs: 0,
      totalTokens: 0,
      meanTokens: 0,
      totalCostUsd: 0,
      meanCostUsd: 0,
    };
  }

  const passed = trials.filter((t) => t.pass).length;
  const failed = n - passed;
  const scores = trials.map((t) => t.score);
  const durations = trials.map((t) => t.trace.durationMs);
  const totalTokens = trials.reduce((acc, t) => acc + t.trace.usage.totalTokens, 0);
  const totalCostUsd = trials.reduce((acc, t) => acc + (t.trace.usage.costUsd ?? 0), 0);

  return {
    trials: n,
    passed,
    failed,
    passRate: passed / n,
    passAtK: passAtK(n, passed, n),
    passPowK: passPowK(n, passed, n),
    flaky: passed > 0 && passed < n,
    meanScore: mean(scores),
    minScore: Math.min(...scores),
    maxScore: Math.max(...scores),
    stdDevScore: stdDev(scores),
    meanDurationMs: mean(durations),
    p50DurationMs: percentile(durations, 50),
    p95DurationMs: percentile(durations, 95),
    totalTokens,
    meanTokens: totalTokens / n,
    totalCostUsd,
    meanCostUsd: totalCostUsd / n,
  };
}

export function computeSuiteSummary<TOutput, TTools extends ToolMap>(
  scenarios: readonly ScenarioReport<TOutput, TTools>[],
  totalDurationMs: number,
): SuiteSummary {
  const active = scenarios.filter((s) => !s.skipped);
  const skippedScenarios = scenarios.length - active.length;
  const passedScenarios = active.filter((s) => s.pass).length;
  const failedScenarios = active.length - passedScenarios;
  const flakyScenarios = active.filter((s) => s.stats.flaky).length;

  const totalTrials = active.reduce((acc, s) => acc + s.stats.trials, 0);
  const passedTrials = active.reduce((acc, s) => acc + s.stats.passed, 0);
  const failedTrials = totalTrials - passedTrials;

  const totalTokens = active.reduce((acc, s) => acc + s.stats.totalTokens, 0);
  const totalCostUsd = active.reduce((acc, s) => acc + s.stats.totalCostUsd, 0);

  return {
    totalScenarios: scenarios.length,
    passedScenarios,
    failedScenarios,
    skippedScenarios,
    flakyScenarios,
    totalTrials,
    passedTrials,
    failedTrials,
    overallPassRate: totalTrials > 0 ? passedTrials / totalTrials : 0,
    meanScore: mean(active.map((s) => s.stats.meanScore)),
    meanPassAtK: mean(active.map((s) => s.stats.passAtK)),
    meanPassPowK: mean(active.map((s) => s.stats.passPowK)),
    totalDurationMs,
    totalTokens,
    totalCostUsd,
  };
}
