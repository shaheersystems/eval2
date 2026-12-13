import { runSingleGrader } from "../graders/combinators.ts";
import { clamp01, computeScenarioStats, computeSuiteSummary } from "./stats.ts";
import { TraceBuilder } from "./trace.ts";
import type {
  AgentRunResult,
  DefaultToolMap,
  GradeContext,
  GradeResult,
  RunOptions,
  Scenario,
  ScenarioEnv,
  ScenarioReport,
  Suite,
  SuiteReport,
  ToolMap,
  Trace,
  TrialResult,
} from "./types.ts";

class TimeoutError extends Error {
  readonly code = "EVAL2_TIMEOUT";
  constructor(ms: number) {
    super(`Trial timed out after ${ms}ms`);
    this.name = "TimeoutError";
  }
}

const AGENT_RESULT_KEYS = new Set(["output", "usage", "metadata"]);

function isAgentRunResult<TOutput>(value: unknown): value is AgentRunResult<TOutput> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (!("output" in value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((k) => AGENT_RESULT_KEYS.has(k));
}

function matchesFilter(name: string, filter?: string | RegExp): boolean {
  if (!filter) return true;
  if (typeof filter === "string") {
    return name.toLowerCase().includes(filter.toLowerCase());
  }
  filter.lastIndex = 0;
  return filter.test(name);
}

function matchesTags(scenarioTags: readonly string[] | undefined, filterTags?: readonly string[]): boolean {
  if (!filterTags || filterTags.length === 0) return true;
  if (!scenarioTags || scenarioTags.length === 0) return false;
  const tagSet = new Set(scenarioTags.map((t) => t.toLowerCase()));
  return filterTags.some((t) => tagSet.has(t.toLowerCase()));
}

async function runWithConcurrency<T>(
  tasks: readonly (() => Promise<T>)[],
  concurrency: number,
): Promise<T[]> {
  const limit = Math.max(1, Math.min(concurrency, tasks.length || 1));
  const results = new Array<T>(tasks.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (true) {
      const current = nextIndex++;
      if (current >= tasks.length) return;
      results[current] = await tasks[current]!();
    }
  }

  const workers = Array.from({ length: limit }, () => worker());
  await Promise.all(workers);
  return results;
}

function linkAbortSignals(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): {
  controller: AbortController;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new Error("Aborted"));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason ?? new Error("Aborted"));
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new TimeoutError(timeoutMs));
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  };

  return {
    controller,
    didTimeout: () => timedOut,
    cleanup,
  };
}

async function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error("Aborted");
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function executeTrial<
  TInput,
  TOutput,
  TTools extends ToolMap,
  TEnv,
>(params: {
  suite: Suite<TInput, TOutput, TTools, TEnv>;
  scenario: Scenario<TInput, TOutput, TTools, any, any>;
  trial: number;
  timeoutMs: number;
  retries: number;
  signal?: AbortSignal;
}): Promise<TrialResult<TOutput, TTools>> {
  const { suite, scenario, trial, timeoutMs, retries, signal } = params;
  const activeEnv: ScenarioEnv<any> | undefined = scenario.env ?? suite.env;

  let attempts = 0;
  let finalTrace: Trace<TOutput, TTools> | undefined;
  let envValue: unknown = undefined;
  let envReady = false;
  let setupError: unknown = undefined;

  const maxAttempts = 1 + retries;

  try {
    // Execute agent with retry loop for transient runtime/timeout failures
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      attempts = attempt;
      const builder = new TraceBuilder<TOutput, TTools>(scenario.input);
      const { controller, didTimeout, cleanup } = linkAbortSignals(signal, timeoutMs);

      envValue = undefined;
      envReady = false;
      setupError = undefined;

      try {
        if (activeEnv) {
          envValue = await raceWithAbort(
            Promise.resolve(
              activeEnv.setup({
                scenarioName: scenario.name,
                trial,
                signal: controller.signal,
              }),
            ),
            controller.signal,
          );
          envReady = true;
        }

        const rawResult = await raceWithAbort(
          Promise.resolve(
            suite.agent.run({
              input: scenario.input,
              env: envValue as TEnv,
              trial,
              scenarioName: scenario.name,
              signal: controller.signal,
              emit: builder.getEmitter(),
            }),
          ),
          controller.signal,
        );

        let output: TOutput;
        if (isAgentRunResult<TOutput>(rawResult)) {
          output = rawResult.output;
          builder.addUsage(rawResult.usage);
          builder.mergeMetadata(rawResult.metadata);
        } else {
          output = rawResult as TOutput;
        }

        finalTrace = builder.finalize({ status: "ok", output });
        cleanup();
        break;
      } catch (err) {
        cleanup();
        if (!envReady && activeEnv) {
          setupError = err;
        }
        const status = didTimeout()
          ? "timeout"
          : signal?.aborted
            ? "aborted"
            : "error";

        finalTrace = builder.finalize({ status, error: err });

        // Tear down failed attempt's env before retrying
        if (envReady && activeEnv?.teardown) {
          try {
            await activeEnv.teardown(envValue, {
              scenarioName: scenario.name,
              trial,
              signal: new AbortController().signal,
            });
          } catch {
            // Best-effort cleanup on retry
          }
          envReady = false;
        }

        // Only retry on runtime errors or timeouts when not externally aborted
        const canRetry =
          attempt < maxAttempts &&
          !signal?.aborted &&
          (status === "error" || status === "timeout");

        if (!canRetry) break;
      }
    }

    const trace = finalTrace!;

    // If the agent failed/timed out/aborted, mark grades accordingly without running graders against broken state
    if (trace.status !== "ok") {
      const failureReason =
        setupError !== undefined
          ? `Environment setup failed: ${trace.error?.message ?? "Unknown error"}`
          : `Agent execution ${trace.status}: ${trace.error?.message ?? "Unknown error"}`;

      const skippedGrades: GradeResult[] = scenario.grades.map((g) => ({
        name: g.name,
        score: 0,
        pass: false,
        skipped: true,
        reason: failureReason,
        durationMs: 0,
      }));

      return {
        scenarioName: scenario.name,
        trial,
        attempts,
        trace,
        grades: skippedGrades,
        score: 0,
        pass: false,
        gatedOut: false,
      };
    }

    // Staged grading: run gate graders first, then score graders
    const gradeCtx: GradeContext<TOutput, TTools, any, any> = {
      trace,
      output: trace.output,
      input: scenario.input,
      expected: scenario.expected,
      env: envValue,
      scenarioName: scenario.name,
      trial,
      signal: signal ?? new AbortController().signal,
    };

    const gateGraders = scenario.grades.filter((g) => g.stage === "gate");
    const scoreGraders = scenario.grades.filter((g) => g.stage !== "gate");

    const gateResults = await Promise.all(
      gateGraders.map((g) => runSingleGrader(g, gradeCtx)),
    );
    const gateFailed = gateResults.some((r) => !r.pass);

    let scoreResults: GradeResult[];
    if (gateFailed) {
      scoreResults = scoreGraders.map((g) => ({
        name: g.name,
        score: 0,
        pass: false,
        skipped: true,
        reason: "Skipped because a gate grader failed.",
        durationMs: 0,
      }));
    } else {
      scoreResults = await Promise.all(
        scoreGraders.map((g) => runSingleGrader(g, gradeCtx)),
      );
    }

    // Preserve original grader declaration order in report
    const resultsByGrader = new Map<unknown, GradeResult>();
    gateGraders.forEach((g, idx) => resultsByGrader.set(g, gateResults[idx]!));
    scoreGraders.forEach((g, idx) => resultsByGrader.set(g, scoreResults[idx]!));
    const orderedGrades = scenario.grades.map((g) => resultsByGrader.get(g)!);

    // Weighted average score across graders
    let totalWeight = 0;
    let weightedSum = 0;
    for (let i = 0; i < scenario.grades.length; i++) {
      const weight = Math.max(0, scenario.grades[i]!.weight);
      totalWeight += weight;
      weightedSum += orderedGrades[i]!.score * weight;
    }

    const trialScore =
      scenario.grades.length === 0
        ? 1
        : totalWeight > 0
          ? clamp01(weightedSum / totalWeight)
          : 0;

    const trialPass = orderedGrades.every((g) => g.pass);

    return {
      scenarioName: scenario.name,
      trial,
      attempts,
      trace,
      grades: orderedGrades,
      score: trialScore,
      pass: trialPass,
      gatedOut: gateFailed,
    };
  } finally {
    if (envReady && activeEnv?.teardown) {
      try {
        await activeEnv.teardown(envValue, {
          scenarioName: scenario.name,
          trial,
          signal: new AbortController().signal,
        });
      } catch {
        // Never mask trial results with teardown noise
      }
    }
  }
}

/**
 * Execute an evaluation suite across all active scenarios and trials,
 * returning a strongly-typed `SuiteReport` with traces, grades, and statistics.
 */
export async function runSuite<
  TInput,
  TOutput,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
>(
  targetSuite: Suite<TInput, TOutput, TTools, TEnv>,
  options: RunOptions = {},
): Promise<SuiteReport<TOutput, TTools>> {
  const runId = crypto.randomUUID();
  const startedAt = Date.now();

  const concurrency = Math.max(1, Math.floor(options.concurrency ?? targetSuite.concurrency));
  const failFast = options.failFast ?? targetSuite.failFast;
  const hasOnly = targetSuite.scenarios.some((s) => s.only === true);

  // Determine which scenarios are active vs skipped
  const scenarioPlan = targetSuite.scenarios.map((sc) => {
    const skipped =
      Boolean(sc.skip) ||
      (hasOnly && !sc.only) ||
      !matchesFilter(sc.name, options.filter) ||
      !matchesTags(sc.tags, options.tags);
    const trialCount = Math.max(1, Math.floor(options.trials ?? sc.trials ?? targetSuite.trials));
    const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? sc.timeoutMs ?? targetSuite.timeoutMs));
    const retries = Math.max(0, Math.floor(options.retries ?? sc.retries ?? targetSuite.retries));
    return { scenario: sc, skipped, trialCount, timeoutMs, retries };
  });

  // Collect trial results per scenario index
  const resultsByScenario = new Map<number, TrialResult<TOutput, TTools>[]>();
  const remainingByScenario = new Map<number, number>();
  let stopScheduling = false;

  interface ScheduledTrial {
    scenarioIndex: number;
    trial: number;
    totalTrials: number;
    scenario: Scenario<TInput, TOutput, TTools, any, any>;
    timeoutMs: number;
    retries: number;
  }

  const queue: ScheduledTrial[] = [];

  for (let i = 0; i < scenarioPlan.length; i++) {
    const plan = scenarioPlan[i]!;
    resultsByScenario.set(i, []);
    if (plan.skipped) continue;
    remainingByScenario.set(i, plan.trialCount);

    for (let trial = 1; trial <= plan.trialCount; trial++) {
      queue.push({
        scenarioIndex: i,
        trial,
        totalTrials: plan.trialCount,
        scenario: plan.scenario,
        timeoutMs: plan.timeoutMs,
        retries: plan.retries,
      });
    }
  }

  const tasks = queue.map((item) => async (): Promise<void> => {
    if (stopScheduling || options.signal?.aborted) return;

    options.onTrialStart?.({
      scenarioName: item.scenario.name,
      trial: item.trial,
      totalTrials: item.totalTrials,
    });

    const result = await executeTrial({
      suite: targetSuite,
      scenario: item.scenario,
      trial: item.trial,
      timeoutMs: item.timeoutMs,
      retries: item.retries,
      signal: options.signal,
    });

    const list = resultsByScenario.get(item.scenarioIndex)!;
    list.push(result);
    options.onTrialEnd?.(result);

    if (failFast && !result.pass) {
      stopScheduling = true;
    }

    const left = (remainingByScenario.get(item.scenarioIndex) ?? 1) - 1;
    remainingByScenario.set(item.scenarioIndex, left);
    if (left === 0) {
      const sorted = [...list].sort((a, b) => a.trial - b.trial);
      const stats = computeScenarioStats(sorted);
      const report: ScenarioReport<TOutput, TTools> = {
        name: item.scenario.name,
        ...(item.scenario.description !== undefined ? { description: item.scenario.description } : {}),
        tags: item.scenario.tags ?? [],
        skipped: false,
        trials: sorted,
        stats,
        pass: stats.trials > 0 && stats.passRate >= targetSuite.passThreshold,
      };
      options.onScenarioEnd?.(report);
    }
  });

  await runWithConcurrency(tasks, concurrency);

  const endedAt = Date.now();
  const durationMs = Math.max(0, endedAt - startedAt);

  const scenarioReports: ScenarioReport<TOutput, TTools>[] = scenarioPlan.map((plan, idx) => {
    if (plan.skipped) {
      return {
        name: plan.scenario.name,
        ...(plan.scenario.description !== undefined ? { description: plan.scenario.description } : {}),
        tags: plan.scenario.tags ?? [],
        skipped: true,
        trials: [],
        stats: computeScenarioStats([]),
        pass: true,
      };
    }

    const sortedTrials = [...(resultsByScenario.get(idx) ?? [])].sort((a, b) => a.trial - b.trial);
    const stats = computeScenarioStats(sortedTrials);
    const pass = stats.trials > 0 && stats.passRate >= targetSuite.passThreshold;

    return {
      name: plan.scenario.name,
      ...(plan.scenario.description !== undefined ? { description: plan.scenario.description } : {}),
      tags: plan.scenario.tags ?? [],
      skipped: false,
      trials: sortedTrials,
      stats,
      pass,
    };
  });

  const summary = computeSuiteSummary(scenarioReports, durationMs);

  let budgetExceeded: string | undefined;
  if (targetSuite.budget?.maxCostUsd !== undefined && summary.totalCostUsd > targetSuite.budget.maxCostUsd) {
    budgetExceeded = `Suite cost $${summary.totalCostUsd.toFixed(4)} exceeded budget $${targetSuite.budget.maxCostUsd.toFixed(4)}`;
  } else if (
    targetSuite.budget?.maxDurationMs !== undefined &&
    durationMs > targetSuite.budget.maxDurationMs
  ) {
    budgetExceeded = `Suite duration ${durationMs}ms exceeded budget ${targetSuite.budget.maxDurationMs}ms`;
  }

  const allScenariosPassed = scenarioReports.every((s) => s.skipped || s.pass);

  return {
    runId,
    suiteName: targetSuite.name,
    agentName: targetSuite.agent.name,
    startedAt,
    endedAt,
    durationMs,
    pass: allScenariosPassed && budgetExceeded === undefined,
    ...(budgetExceeded !== undefined ? { budgetExceeded } : {}),
    scenarios: scenarioReports,
    summary,
  };
}
