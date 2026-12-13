import type {
  DefaultToolMap,
  Scenario,
  ScenarioConfig,
  ToolMap,
} from "./types.ts";

/**
 * Define a single evaluation scenario with an input, optional environment lifecycle,
 * and one or more graders.
 */
export function scenario<
  TInput = unknown,
  TOutput = any,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = any,
  TExpected = unknown,
>(
  name: string,
  config: ScenarioConfig<TInput, TOutput, TTools, TEnv, TExpected>,
): Scenario<TInput, TOutput, TTools, TEnv, TExpected> {
  if (!name.trim()) {
    throw new Error("scenario: `name` must be a non-empty string.");
  }

  return Object.freeze({
    ...config,
    _brand: "eval2.Scenario" as const,
    name,
  });
}

export function isScenario(value: unknown): value is Scenario<any, any, any, any, any> {
  return (
    typeof value === "object" &&
    value !== null &&
    "_brand" in value &&
    (value as { _brand?: unknown })._brand === "eval2.Scenario"
  );
}
