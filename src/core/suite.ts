import { createGradeFactory } from "../graders/index.ts";
import { scenario as createScenario } from "./scenario.ts";
import type {
  DefaultToolMap,
  Scenario,
  ScenarioConfig,
  Suite,
  SuiteBuilderHelpers,
  SuiteConfig,
  ToolMap,
} from "./types.ts";

export const DEFAULT_TRIALS = 1;
export const DEFAULT_CONCURRENCY = 4;
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_RETRIES = 0;
export const DEFAULT_PASS_THRESHOLD = 1;

/**
 * Define an evaluation suite pairing an agent with scenarios and execution settings.
 *
 * `scenarios` can be either:
 * - an array of `scenario(...)` calls, or
 * - a callback `({ scenario, grade }) => [...]` pre-bound to the agent's exact
 *   `Input`, `Output`, and `Tools` types for full autocomplete.
 */
export function suite<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
>(
  name: string,
  config: SuiteConfig<TInput, TOutput, TTools, TEnv>,
): Suite<TInput, TOutput, TTools, TEnv> {
  if (!name.trim()) {
    throw new Error("suite: `name` must be a non-empty string.");
  }

  const helpers: SuiteBuilderHelpers<TInput, TOutput, TTools, TEnv> = {
    scenario: <TScenarioEnv = TEnv, TExpected = unknown>(
      scenarioName: string,
      scenarioConfig: ScenarioConfig<TInput, TOutput, TTools, TScenarioEnv, TExpected>,
    ) => createScenario<TInput, TOutput, TTools, TScenarioEnv, TExpected>(scenarioName, scenarioConfig),
    grade: createGradeFactory<TOutput, TTools>(),
  };

  const resolvedScenarios: readonly Scenario<TInput, TOutput, TTools, any, any>[] =
    typeof config.scenarios === "function" ? config.scenarios(helpers) : config.scenarios;

  return Object.freeze({
    _brand: "eval2.Suite" as const,
    name,
    ...(config.description !== undefined ? { description: config.description } : {}),
    agent: config.agent,
    trials: Math.max(1, Math.floor(config.trials ?? DEFAULT_TRIALS)),
    concurrency: Math.max(1, Math.floor(config.concurrency ?? DEFAULT_CONCURRENCY)),
    timeoutMs: Math.max(1, Math.floor(config.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
    retries: Math.max(0, Math.floor(config.retries ?? DEFAULT_RETRIES)),
    failFast: config.failFast ?? false,
    passThreshold: config.passThreshold ?? DEFAULT_PASS_THRESHOLD,
    ...(config.budget !== undefined ? { budget: config.budget } : {}),
    ...(config.env !== undefined ? { env: config.env } : {}),
    ...(config.metadata !== undefined ? { metadata: config.metadata } : {}),
    scenarios: Object.freeze([...resolvedScenarios]),
  });
}

export function isSuite(value: unknown): value is Suite<any, any, any, any> {
  return (
    typeof value === "object" &&
    value !== null &&
    "_brand" in value &&
    (value as { _brand?: unknown })._brand === "eval2.Suite"
  );
}
